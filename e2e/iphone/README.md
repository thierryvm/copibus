# Copibus sur un iPhone simulé

Des parcours complets, joués dans le **vrai Safari** d'un iPhone simulé par Xcode, sur une machine macOS de GitHub Actions. Aucune dépendance ajoutée : `safaridriver` et `simctl`, tous deux d'Apple, pilotés par Node.

| Parcours | Ce qui est vérifié |
|---|---|
| `accueil` | première ouverture : dépôt, service du jour, journée « Vérifié TEC » |
| `ecrans` | chaque écran s'ouvre, sans erreur, et tient dans la largeur |
| `simulation` | visionner un service : carte, vitesse, « Suivant », pause, arrêt |
| `sans-reseau` | rouvrir l'app quand le serveur ne répond plus |
| `conduite` | la course 362-1142 en entier (9,8 km) au GPS du téléphone, avec un passage dans une autre app et une relance en route |

## Lancer

- Sur GitHub : onglet **Actions › iPhone › Run workflow**. Le résumé donne le résultat de chaque parcours, et les captures sont dans l'artefact `iphone`.
- Sur un Mac avec Xcode : `pnpm build`, `sudo safaridriver --enable`, puis `node e2e/iphone/run.mjs` (ou `node e2e/iphone/run.mjs conduite` pour un seul parcours).

## Règles

- **Le dépôt est public, donc les journaux et les captures le sont aussi.** Données de démonstration seulement : jamais de vrai planning, de compte, de clé ni de nom. `/api/*` répond 503 pendant les tests.
- L'horloge de la page est décalée pour partir à l'heure de la course ; tout le reste de l'app est le build de production.

## Ce que l'iPhone simulé ne dit pas

La voix réellement entendue (volume, haut-parleur, Bluetooth), l'écran verrouillé, un vrai appel, la batterie, un GPS qui saute entre deux immeubles, et l'app installée sur l'écran d'accueil : cela reste à essayer sur un vrai téléphone.
