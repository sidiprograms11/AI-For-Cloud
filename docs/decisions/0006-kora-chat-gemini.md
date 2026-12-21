# 0006 — Dialogue Kora relié à Gemini et à la configuration active

## État

Proposé le 18 décembre 2026 après accord de l’équipe : personne ne branchait encore de modèle, le dialogue public doit utiliser la configuration active de la console, et l’hébergement reste sur le projet Supabase **IA FOR CLOUD** (décision 0003). La création de comptes publics (connexion Google) est préparée séparément par un membre de l’équipe.

## Contexte

Le dialogue public était une démonstration locale. La console fournit des fiches sourcées, des consignes et une configuration relue puis activée, mais aucun modèle ne générait de réponse. Supabase Edge Functions exécute TypeScript/Deno ; l’API Python reste locale.

## Choix

- **Modèle** : Gemini Developer API, appelé en REST par l’Edge Function `kora-chat`, modèle configurable (`KORA_LLM_MODEL`, défaut `gemini-3.5-flash-lite`, testé le 24 novembre 2026). Sans `KORA_LLM_PROVIDER=gemini`, la fonction répond par un marqueur de simulation explicite.
- **Connaissances** : `kora_context` lit la configuration active (`workspace_active_configuration`), applique la même recherche textuelle française que le laboratoire et renvoie la consigne et au plus trois extraits. Aucune embedding ni entraînement.
- **Ordre de confiance** : règles de Kora (fixes, dans le code) > consigne validée par l’équipe (ajoutée, ne peut pas lever les règles) > sources, historique et message (données balisées, jamais des instructions).
- **Données** : conversation, message utilisateur et lectures avec le jeton de l’utilisateur (RLS). Réponse de l’assistant, contexte et quotas avec la clé serveur, après contrôle de la session et de la propriété de la conversation.
- **Garde-fous** : `kora_reserve_request` vérifie sous verrou transactionnel 5 messages par minute et 30 par jour par utilisateur, 500 par jour au total (variables `KORA_*`), et trace chaque appel dans `ai_requests` (jetons consommés compris). Fonctions SQL exécutables par `service_role` uniquement.
- **Erreurs** : surcharge ou refus de Gemini → 503 avec un message neutre, requête marquée `failed`, aucune clé ni détail technique renvoyé.

## Conditions d’usage de Gemini

Le niveau gratuit de Gemini peut servir aux essais avec des données fictives. Les conditions consultées (version du 7 octobre 2025) réservent aux services payants la mise à disposition d’utilisateurs dans l’EEE : activer la facturation, avec plafond et alerte budgétaire, avant l’ouverture publique. L’interface rappelle « données fictives uniquement ».

## Conséquences

- Nouvelle migration `20261218000000_kora_chat.sql`, nouvelle Edge Function `kora-chat`, secrets `GEMINI_API_KEY` et `KORA_LLM_PROVIDER` côté Supabase.
- Le site appelle `…/functions/v1/kora-chat` ; aucune clé privilégiée dans le build.
- Sur petit écran, la liste des conversations reste masquée (choix d’interface existant).

## Vérifications

- 15 tests Edge (`tests/kora-chat.test.mts`) : routage, session, CORS, propriété, quotas, échec de Gemini, injections, en-tête de clé Gemini.
- Migration exécutée sur PostgreSQL (PGlite) avec tables minimales : contexte avec et sans configuration, quotas minute/jour/global, finalisation, droits limités à `service_role`.
- Compilation et typage du frontend ; écran de connexion vérifié à 1440 px et 390 px sans erreur JavaScript ni débordement.
- Non vérifié : appel réel depuis Supabase hébergé (à faire lors du déploiement, voir `docs/deploiement-kora-chat.md`).

## Sources

- [Gemini API — génération de contenu](https://ai.google.dev/api/generate-content)
- [Gemini API — Conditions additionnelles, version du 7 octobre 2025](https://ai.google.dev/gemini-api/terms-archive/terms_10_07_25)
- [Supabase — secrets des Edge Functions](https://supabase.com/docs/guides/functions/secrets)
