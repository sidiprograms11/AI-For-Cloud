# Conservation et vérification des connaissances

## Vérifier depuis la console

1. Dans **Cloud & besoins → Bibliothèque CLOUD → Ajouter une fiche cloud**, saisir titre, provenance et contenu. Joindre éventuellement un original `.txt/.md` UTF-8 (100 Kio) ou `.pdf` (5 Mio). Pour un PDF, saisir explicitement ses passages utiles ; le fichier intégral est conservé sans extraction automatique.
2. Cliquer **Enregistrer le brouillon**. Attendre la confirmation **Sauvegarde vérifiée** avant de quitter. Choisir un fichier seul ne l’envoie pas encore.
3. Recharger la page, rouvrir **Lire / modifier**, puis cliquer **Vérifier la sauvegarde**. Le contrôle relit la révision actuelle et son historique. Si un original est lié, le serveur le télécharge depuis Storage et compare sa taille et son SHA-256 attendus. La date affichée correspond à ce contrôle effectif.
4. **Télécharger l’original** permet de récupérer les octets conservés, après un nouveau contrôle d’intégrité. Le téléchargement nécessite une session autorisée.

La confirmation concerne la conservation, pas la véracité des informations cloud ni l’entraînement d’un modèle. Les changements non enregistrés du formulaire ne sont pas inclus dans le contrôle de la dernière révision. Aucun LLM ni extracteur PDF n’est appelé.

## Où sont les informations ?

| Information | Emplacement Supabase |
| --- | --- |
| Texte, titre, cloud, URL, provenance, métadonnées, état | PostgreSQL, `public.workspace_items` |
| Révisions successives de ces champs | `public.workspace_item_history` |
| Nom, type, taille en octets, SHA-256, chemin et état du fichier | `public.workspace_files` |
| Lien entre un original et chaque révision de fiche | `public.workspace_item_files` |
| Octets du fichier original | **Storage → knowledge-sources → workspace/{uuid}/original.ext**, bucket privé |
| Autres contributions : consignes, critères, exemples, retours, contrôles | `workspace_items` et son historique |
| Configurations, expériences, évaluations et événements | `workspace_releases`, `workspace_experiments`, `workspace_evaluations`, `workspace_events` |

Les tables `sources` et `chunks` du socle ne sont pas alimentées par cet import de préparation. Un export Markdown téléchargé reste sur l’ordinateur ; il n’est pas automatiquement téléversé. Le chat public de démonstration n’enregistre aucune conversation.

Le fichier conserve ses fins de ligne et ses octets d’origine. Le texte utile peut être édité séparément, sans changer l’original. Une nouvelle pièce jointe crée un autre original ; celui des anciennes révisions reste conservé. La fonction de vérification porte sur la révision actuelle ; un administrateur peut consulter les anciens liens dans `workspace_item_files`.

## Contrôle dans le tableau de bord

Ouvrir uniquement le projet **IA FOR CLOUD** (`qxgingqrkzzqccsluntb`). Dans le SQL Editor administrateur, la requête suivante est en lecture seule :

```sql
select title, revision, text_characters, storage_mode,
       filename, byte_size, file_state, object_present, verified_at,
       text_sha256, file_sha256, bucket, path
from public.knowledge_storage_audit
order by title;
```

`original_lie` indique un original associé à la révision ; `texte_saisi_sans_original` est normal pour du texte saisi. `ancien_import_original_absent` exige de joindre à nouveau le document si sa conservation intégrale est souhaitée. `object_present` contrôle l’entrée Storage ; il ne recalcule pas l’empreinte des octets. Utiliser **Vérifier la sauvegarde** pour un contrôle actuel du fichier lui-même. `verified_at` seul représente le dernier contrôle, pas une surveillance continue.

Repérer les fichiers dont la réservation ou le rattachement n’est pas terminé :

```sql
select f.id, f.filename, f.state, f.created_at, f.verified_at,
       exists(select 1 from public.workspace_item_files l where l.file_id = f.id) as rattache
from public.workspace_files f
where f.state <> 'stored'
   or not exists(select 1 from public.workspace_item_files l where l.file_id = f.id)
order by f.created_at;
```

## Échec et reprise

- Une erreur conserve le formulaire et n’annonce pas une sauvegarde complète. Si le texte a été enregistré avant une interruption de vérification, rouvrir la fiche ou relancer le contrôle avant de modifier à nouveau.
- Un conflit de révision refuse l’écrasement. Recharger la fiche et reporter les modifications ; un original déjà envoyé reste identifiable dans `workspace_files`. Il n’est pas automatiquement supprimé.
- Un fichier `pending` n’a pas passé le contrôle initial ; `missing` désigne un original introuvable ; `corrupted` une différence de taille ou d’empreinte. Une nouvelle vérification peut confirmer une remise en état. Ne pas supprimer les anciens liens pour masquer une anomalie.
- Les imports antérieurs à cette version conservaient uniquement le texte. Aucun octet d’original absent n’est reconstitué automatiquement : réimporter le vrai fichier.
- Ce lot limite à 1 000 reçus de fichiers au total et à 25 fichiers non rattachés par auteur. Aucun nettoyage automatique n’est ajouté ; un administrateur doit examiner les interruptions avant toute suppression autorisée.

## Protection et sauvegardes

Les originaux sont privés et passent par l’API : rôle interne, chemin généré côté serveur, taille bornée et téléchargement en pièce jointe. Les comptes de la console ne disposent d’aucun CRUD direct sur les tables de fichiers ni sur les objets sources. La clé privilégiée reste sur le serveur et n’est pas incluse dans le site.

Le texte, ses métadonnées et son lien de révision sont enregistrés dans une transaction PostgreSQL. Storage et PostgreSQL ne forment pas une transaction distribuée : un envoi interrompu peut laisser un reçu ou un objet non rattaché. Le cycle de relecture et la liste ci-dessus rendent cet état observable.

**Une vérification d’intégrité ne remplace pas une sauvegarde indépendante.** Ce lot ne configure ni sauvegarde externe ni restauration automatique. Prévoir et tester séparément la restauration de PostgreSQL **et** des objets Storage avant de considérer les connaissances protégées contre une suppression administrative ou une perte du projet.
