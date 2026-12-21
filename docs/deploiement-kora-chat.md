# Mise en service du dialogue Kora (Gemini)

Cible : **IA FOR CLOUD** (`qxgingqrkzzqccsluntb`) uniquement. Ne pas réinitialiser la base distante, ne pas modifier les migrations déjà appliquées. Décision : [0006](decisions/0006-kora-chat-gemini.md).

## 1. Vérifier en local

```powershell
node --experimental-strip-types --test tests/kora-chat.test.mts tests/kora-rendu.test.mts tests/console-edge.test.mts tests/knowledge-edge.test.mts
npm.cmd --prefix frontend run build
```

Optionnel, avec la pile Supabase locale : appliquer la migration (`supabase migration up`), créer `supabase/functions/.env` (ignoré par Git) contenant `KORA_LLM_PROVIDER=gemini`, `GEMINI_API_KEY=...` et `KORA_LLM_MODEL=gemini-3.5-flash-lite`, puis :

```powershell
npx.cmd --yes supabase@3.2.0 functions serve kora-chat --env-file supabase/functions/.env
npm.cmd --prefix frontend run dev
```

Ouvrir `http://127.0.0.1:5173`, se connecter avec un compte local et envoyer un message fictif.

## 2. Appliquer la migration

Avec la CLI (si le compte a les droits) : `migration list` puis `db push --dry-run` doivent annoncer **uniquement** `20261218000000_kora_chat.sql`, puis `db push`.

Sans la CLI : dans le Dashboard, **SQL Editor**, coller le contenu de `supabase/migrations/20261218000000_kora_chat.sql` et l’exécuter, puis enregistrer la version :

```sql
insert into supabase_migrations.schema_migrations(version, name)
values ('20261218000000', 'kora_chat') on conflict do nothing;
```

Contrôle (doit renvoyer `false` pour `authenticated` et `true` pour `service_role`) :

```sql
select p.proname,
  has_function_privilege('authenticated', p.oid, 'execute') as navigateur,
  has_function_privilege('service_role', p.oid, 'execute') as serveur
from pg_proc p where p.proname like 'kora_%';
```

## 3. Secrets de la fonction

Dashboard → **Edge Functions → Secrets** (ou `supabase secrets set`) :

| Nom | Valeur |
| --- | --- |
| `KORA_LLM_PROVIDER` | `gemini` |
| `GEMINI_API_KEY` | clé de production créée dans Google AI Studio (facturation activée, plafond défini) |
| `KORA_LLM_MODEL` | `gemini-3.5-flash-lite` (ou autre modèle Flash disponible) |
| `KORA_PER_MINUTE_LIMIT`, `KORA_DAILY_LIMIT_PER_USER`, `KORA_DAILY_LIMIT_GLOBAL` | facultatifs (5, 30, 500 par défaut) |

Ne jamais coller la clé Gemini dans une conversation, un ticket ou un fichier versionné.

## 4. Déployer la fonction

```powershell
npx.cmd --yes supabase@3.2.0 functions deploy kora-chat --project-ref qxgingqrkzzqccsluntb
```

Ou Dashboard → **Edge Functions → Deploy a new function** nommée `kora-chat`, avec les fichiers `index.ts`, `handler.ts`, `llm.ts` et `prompt.ts`, vérification JWT activée.

Contrôle sans session (doit répondre 401) : `Invoke-WebRequest https://qxgingqrkzzqccsluntb.supabase.co/functions/v1/kora-chat/conversations` ; et la prérequête depuis `https://ai-kora.cloud` doit répondre 204.

## 5. Publier le site

Republier le frontend avec Sites, comme pour la console. Le build ajoute automatiquement l’adresse `…/functions/v1/kora-chat` à partir de `infra/console.public.json`.

## 6. Tester en ligne

Se connecter sur `https://ai-kora.cloud`, envoyer un message fictif, vérifier la réponse et, si une configuration est active, les sources affichées. Dans le Dashboard, `ai_requests` doit montrer une ligne `kora_chat` au statut `completed`. Retour arrière : supprimer la fonction `kora-chat` (le site revient à un message d’indisponibilité) ; les tables restent intactes.
