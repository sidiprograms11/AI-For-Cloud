# 0005 — Originaux des connaissances et vérification de sauvegarde

## Demande et choix

Le 11 décembre 2026, le propriétaire demande de conserver les fichiers, leur texte et toutes les informations saisies, et de pouvoir vérifier leur sauvegarde. Les originaux sont enregistrés dans le bucket privé existant `knowledge-sources`. PostgreSQL conserve leur nom, type, taille, empreinte SHA-256, état de contrôle et liens avec les révisions des fiches. Le texte et les métadonnées restent dans `workspace_items` et son historique. Aucun fichier original n'est inventé à partir du texte des anciennes fiches.

## Cycle

L'API vérifie identité/rôle et taille/type, réserve un identifiant, envoie le fichier sans écrasement, le relit et compare octets et SHA-256 avant de confirmer l'original. L'enregistrement de la fiche et du lien de révision est transactionnel via `knowledge_api`, qui appelle les règles existantes. Une relecture de la fiche, de son historique et de l'original produit le contrôle affiché à l'utilisateur. Un échec ne devient pas une confirmation de sauvegarde complète ; les fichiers non encore rattachés restent identifiables pour reprise.

La clé privilégiée Storage reste dans l'environnement serveur ; le navigateur transmet uniquement sa session. Aucun droit direct supplémentaire sur Storage ou les tables internes n'est accordé. Les contrôles sont accessibles aux membres de l'équipe ; un original non rattaché reste réservé à son auteur. Les téléchargements passent par l'API et sont contrôlés, sans lien public permanent.

## Formats et limites

Texte UTF-8 `.txt/.md` : 100 Kio, 60 000 caractères dans la fiche. PDF : original de 5 Mio maximum et passages textuels à saisir explicitement ; ce lot n'ajoute pas d'extracteur PDF ni de modèle IA. Le fichier intégral est préservé même si les passages saisis sont partiels. Les fichiers sont immuables ; une nouvelle sélection crée un nouvel original, sans remplacer celui des anciennes révisions.

## Déploiement autorisé et contrôles

Nouvelle migration locale, tests d'accès/CRUD, cas d'upload, relecture après rechargement, téléchargement exact, absence/corruption et conflit de révision avant application sur **IA FOR CLOUD** (`qxgingqrkzzqccsluntb`). Inspecter l'historique et le plan à blanc ; appliquer uniquement la migration ajoutée et déployer `console-api`. Vérifier le déploiement avec une unique fixture temporaire clairement nommée, créée via le compte autorisé, relue et téléchargée puis supprimée par ses seuls identifiants ; ne toucher à aucune contribution existante. Publier ensuite le frontend via Sites en conservant son audience. Aucun reset distant, changement de plan ou accès IA payant. Une vérification d'intégrité ne remplace pas une sauvegarde externe de la base et des objets Storage.
