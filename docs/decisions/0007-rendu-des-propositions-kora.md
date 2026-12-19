# 0007 — Rendu des propositions de Kora

## Statut

Proposée, à valider par l’équipe.

## Contexte

Le premier test en ligne du 19/12/2026 (scénario fictif « Les Saveurs d’Antan ») a montré deux limites :

- les réponses de Gemini sont écrites en Markdown, mais le site les affichait en texte brut (`**`, `###` et `*` visibles) ;
- Kora restait général (« AWS, Azure et Google Cloud proposent tous… ») et ne produisait pas de proposition d’architecture structurée, alors que c’est le livrable attendu du prototype.

## Décision proposée

1. **Consignes (`kora-chat-v2`)**. Kora travaille en deux phases : il comprend d’abord le besoin (au plus trois questions), puis rédige une proposition selon un modèle fixe en 8 parties : synthèse du besoin, architecture et schéma, services équivalents AWS / Azure / Google Cloud, sécurité, coûts sans prix inventé, sobriété numérique, hypothèses, prochaines étapes. La proposition reste indicative et doit être validée. La limite de sortie passe de 1 200 à 4 096 jetons, et le délai de l’appel à Gemini de 30 à 60 secondes.
2. **Rendu Markdown sans dépendance**. Un analyseur interne (`frontend/src/lib/markdown.ts`) reconnaît les titres, les listes, les tableaux, les citations, le gras, l’italique, le code et les liens. Aucun HTML n’est interprété : le contenu est rendu sous forme de texte React. Seuls les liens `http` et `https` sont actifs.
3. **Schéma d’architecture**. Kora décrit le schéma dans un bloc ```` ```architecture ````, avec une relation par ligne (`Composant -> Composant : libellé`) et des lignes facultatives `titre:` et `zone:`. Le site le dessine en SVG, de haut en bas, avec une couleur par catégorie et une légende (`frontend/src/lib/architecture.ts`). La syntaxe est tolérante aux variations du modèle et bornée à 16 composants et 30 liens. Si le bloc ne contient pas au moins 2 composants, il est affiché comme du code.
4. **Export PDF**. Une proposition affiche le bouton « Exporter en PDF ». Il ouvre la fenêtre d’impression du navigateur, qui n’imprime que cette réponse.

Aucune dépendance npm n’a été ajoutée. Une bibliothèque comme Mermaid ou react-markdown aurait alourdi le site et exigé une décision de l’équipe.

## Conséquences

- Il faut redéployer `kora-chat` pour appliquer les nouvelles consignes, puis republier le site pour le nouveau rendu.
- Une proposition consomme davantage de jetons Gemini ; les quotas existants restent la protection.
- Les services cités par Gemini ne sont pas vérifiés automatiquement. Les consignes lui demandent de n’utiliser que des services réels et d’écrire « à vérifier » en cas de doute. Les fiches de la console restent le moyen de fiabiliser ces recommandations.

## Vérifications effectuées

- 40 tests Node réussis : 12 nouveaux (`tests/kora-rendu.test.mts`) et les 28 existants.
- Typecheck et build du frontend réussis.
- Rendu contrôlé sur une proposition d’exemple à 1440 px et 390 px, sans erreur JavaScript ni débordement de page. Sur mobile, le schéma défile horizontalement.
- Non vérifié : le comportement réel de Gemini avec les nouvelles consignes. Il sera testé après le redéploiement.
