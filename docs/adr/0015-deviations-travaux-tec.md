# 0015 — Déviations et travaux TEC dans le guidage

- **Date :** 2026-12-19
- **Statut :** proposée (acceptée après l'essai route de Thierry)
- **Vérification de phase 0 :** hors phase 0 (suite du guidage, voir ADR 0005)

## Question

Ève connaît le parcours normal mais pas les déviations, travaux et arrêts déplacés. Peut-on les récupérer automatiquement, gratuitement, depuis une source officielle, et en tenir compte dans le guidage sans guider faux ?

## Ce qui a été testé

- Relevé du 19/12/2026 vers 15 h 25 (heure belge), depuis l'environnement cloud :
  - GTFS-RT `alert` du TEC sur la passerelle Belgian Mobility (`/api/gtfs/feed/tec/rt/alert`), en JSON ;
  - SIRI Situation Exchange sur l'ancienne passerelle anonyme ;
  - la page d'accueil de `letec.be`.
- Rapprochement des avis avec les paquets de ligne embarqués (`apps/app/public/data/lines/`) : mêmes identifiants de ligne, d'arrêt et de course que le GTFS statique.
- Code : `packages/core/src/alerts.ts` (lecture, rattachement à une course, zones de déviation), `packages/eve/src/alerts.ts` (fonction serveur `/api/alerts`), tests associés.

## Résultats

Vérifié :

- Le flux `alert` répond **200 sans clé** (et avec la clé BMC, déjà sur Vercel). 1 229 avis, 2 Mo. Gratuit, licence CC BY 4.0 (ADR 0002).
- Chaque avis donne : période, lignes (`gr:tec:L0065-24185`), arrêts (`gs:tec:LSphote1`), parfois une course précise (`gt:tec:…`, annulations), un effet (déviation, arrêt déplacé, service supprimé…), une cause, un titre (« Sprimont | Travaux | Lignes 65 - 727 »), un texte et le lien de l'avis sur letec.be.
- Les identifiants correspondent **exactement** à ceux des paquets de ligne : rattachement sans deviner.
- Avis actifs ce jour-là sur les lignes du dépôt : 65 Sprimont rue de l'Hôtel de Ville (déviation dans les deux sens, arrêt « Rue de l'Hôtel de Ville »), 362 Spa avenue Reine Astrid (déviation vers Spa jusqu'au 24/01), 389 Fraipont (école d'Havegnée), 389 Trooz (déviation vers Trooz, sans arrêt nommé), 389 Péry (modification d'itinéraire depuis 2023, sans arrêt).
- SIRI Situation Exchange contient les mêmes avis (mêmes numéros) : pas de valeur ajoutée.
- `letec.be` renvoie une page de blocage (403) aux robots : on ne la lit pas, on donne seulement le lien au chauffeur.
- **Aucun avis ne contient le tracé de la déviation** : seulement du texte libre (« les autobus sont déviés dans les deux sens »).

Supposé, à vérifier sur route :

- Que les arrêts nommés par l'avis encadrent bien la zone réellement déviée (marge prise : 700 m avant le premier, 400 m après le dernier).
- Qu'un vieil avis de ligne sans arrêt (Péry, 2023) est déjà intégré au tracé officiel.

## Décision

- Source unique : le GTFS-RT `alert` du TEC, lu par notre serveur (`/api/alerts?routes=…`), une lecture partagée toutes les 5 minutes, filtrée sur les lignes demandées. La clé reste côté serveur.
- Écran du service : chaque course touchée porte un drapeau (« Déviation / travaux TEC », « Course annoncée supprimée ») et le texte de l'avis avec le lien TEC.
- Conduite :
  - au début d'une course touchée, Ève lit l'avis (un avis de ligne sans arrêt n'est lu que s'il a moins de 90 jours) ;
  - autour des arrêts nommés, elle annonce « Déviation annoncée, suis les panneaux », **se tait** sur les virages, les arrêts et le « hors itinéraire », puis dit « Fin de la zone de déviation » quand le bus retrouve le tracé ;
  - elle n'invente jamais un itinéraire de déviation.
- Le dernier relevé est gardé 12 h sur le téléphone (zone sans réseau).

## Conséquences

- Les changements de guidage restent en PR brouillon jusqu'à l'essai route de Thierry.
- Piste suivante, si Thierry le veut : enregistrer la déviation réellement roulée (« mode apprentissage ») pour la proposer comme tracé validé aux passages suivants.
- Si le TEC publie un jour le tracé des déviations (GTFS « shapes » modifiés), on pourra guider dessus.
- `docs/donnees/sources.md` : ligne GTFS-RT alert mise à jour (sans clé, 2 Mo).
