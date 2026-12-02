# 0011 — Lecture du planning par OCR et lien avec le GTFS TEC

- **Date :** 2026-12-01
- **Statut :** acceptée
- **Vérification de phase 0 :** 8 (OCR, voir `docs/PRD-v2.md` §9), **testée en partie** : trois journées lues (trois services), un seul téléphone. Voir « Reste à tester ».

## Question

L'app peut-elle lire le planning d'un chauffeur à partir de captures d'écran, sans service payant, et retrouver chaque course dans les données TEC (GTFS) ? Quelle méthode retenir : Tesseract.js sur l'appareil, un service OCR gratuit, ou une IA vision ?

## Ce qui a été testé

- **Source :** 8 captures d'écran de l'écran « Mon planning » de l'app Keolis, pour un service d'un mercredi de décembre 2026, prises sur un iPhone en faisant défiler la journée. Ce sont des **captures d'écran**, pas des photos d'une feuille papier : le texte est net et droit.
- Les captures, le texte reconnu et le planning extrait sont des données personnelles. Ils restent hors de git (`docs/cadrage/exemples/` et `data/raw/` sont ignorés) et ne sont jamais affichés par les scripts.
- **OCR :** `spikes/planning-ocr/ocr.mjs`, Tesseract.js 7.0.0 en local (WASM), langue `fra`, mode de découpe **PSM 11** (texte épars).
- **Lecture :** `spikes/planning-ocr/parse.mjs` transforme le texte de chaque capture en tâches, puis fusionne les captures qui se chevauchent.
- **Lien GTFS :** `spikes/planning-ocr/link_gtfs.py` (Python, bibliothèque standard) retrouve chaque course dans le GTFS TEC du même jour.
- **Tests :** 7 tests Node (`npm test`) et 5 tests Python (`python -I -m unittest discover -s spikes/planning-ocr/test`), sur des données **inventées** (service, lieux, véhicule et courses fictifs) qui reproduisent le bruit réel de l'OCR.

## Résultats

### Le format Keolis « Mon planning »

Chaque entrée de la journée est une heure de début, un lieu, puis une carte :

| Champ | Exemple (inventé) | Remarque |
|---|---|---|
| Heure et lieu | `05:15 Villeneuve.Place` | le lieu peut tenir sur deux lignes |
| Type | `COM` ou `HLP` | `HLP` = haut-le-pied (trajet à vide) |
| Ligne | `T900Z` | code interne du dépôt, pas le numéro de ligne TEC |
| Durée | `00:30` | |
| Véhicule | `900001` | absent sur certaines tâches |
| Numéro de course | `12-3` | **ligne TEC - numéro de course** |
| Obs | `99\|12*45**` | numéro, puis masque de validité des jours (voir plus bas) ; l'OCR lit souvent `\|` comme `/` |
| Coupure | `7 mn`, `6h 51 mn` | une pause à la place d'une carte |

La dernière entrée (heure et lieu sans carte) est la fin de service.

### OCR

| Mesure | Résultat |
|---|---|
| Temps par capture (PC) | environ 300 ms |
| Confiance moyenne Tesseract | 79 à 86 selon la capture |
| Entrées retrouvées | **15 sur 15** (12 tâches, 2 coupures, la fin de service) |
| Champs justes après fusion | **tous** (heures, lieux, types, durées, véhicule, courses, Obs) |
| Contrôle de cohérence | **0 écart** |
| Coût | 0 € : rien ne quitte la machine, sauf le téléchargement initial du modèle `fra` |

Points appris :

- Le mode par défaut (PSM 3) et le mode « bloc » (PSM 6) perdent parfois la case « Obs », posée à l'écart. **PSM 11** la lit sur les 8 captures.
- Les icônes devant le lieu sont lues comme du bruit (`©`, `O0`, `QD`, `}`) et « Dépôt » devient parfois « DBépôt ». Le lecteur les nettoie.
- Le premier écran n'a pas toujours de barre d'état ; les suivants commencent par un morceau de la carte précédente, que le lecteur ignore.
- **Contrôle de cohérence :** chaque heure de début plus sa durée doit donner l'heure de l'entrée suivante. Ce contrôle repère une durée mal lue (`00:16` au lieu de `00:10`) et une capture manquante. Il ne coûte rien et vaut une relecture.
- Les captures se chevauchent : chaque champ est voté entre les captures qui le montrent, ce qui corrige les erreurs isolées.

### Lien avec le GTFS TEC

- **Découverte :** le « Numéro de course » `L-N` de Keolis correspond au `route_short_name` L et au `trip_short_name` N du GTFS TEC. C'est un lien exact, sans deviner.
- Un même couple existe dans plusieurs calendriers (périodes scolaires, horaires de l'an prochain) et parfois plusieurs régions (un même numéro de ligne existe dans plusieurs régions TEC). Le script garde la course dont le calendrier roule ce jour-là (`calendar.txt` et `calendar_dates.txt`), qui part à l'heure de la tâche, et préfère la région L (Liège-Verviers).
- **Résultat :** **4 courses sur 4** reliées à une seule course GTFS chacune, sur 2 lignes. Pour chacune, l'heure d'arrivée GTFS au terminus est exactement l'heure de début plus la durée du planning.
- Temps : environ 11 s sur le PC, en lisant `stop_times.txt` (631 Mo) une fois. Dans l'app, ce lien se fera côté serveur sur une base indexée, pas sur le téléphone.

### Deuxième essai : deux autres services (2 décembre 2026)

Captures de deux autres services du même dépôt, pour une semaine de décembre 2026 (un service du matin, d'une seule traite, et un service coupé matin / après-midi). Le service du matin couvre le cas « jour sans coupure longue » : ses « coupures » sont de courtes attentes entre deux courses.

| Mesure | Service coupé | Service du matin |
|---|---|---|
| Captures | 10 | 5 |
| Entrées retrouvées | 25 (16 tâches, 9 coupures) | 12 (7 tâches, 4 coupures, la fin de service) |
| Contrôle de cohérence | 0 écart | 0 écart |
| Courses reliées au GTFS | 6 sur 6 | 4 sur 4 |

Points appris :

- **L'ordre des captures compte.** Le lecteur suppose que les captures arrivent dans l'ordre du défilement (haut de la journée d'abord) : la première entrée fixe le début de la journée et toute heure plus tôt passe au lendemain. Dans le désordre, on obtient des heures fausses (`31:36`) et aucune course reliée. L'app devra trier les captures (date de prise ou ordre de sélection) et, en cas de doute, les remettre dans l'ordre des heures avant de fusionner.
- **Capture manquante en haut de journée :** sur le service du matin, le haut de la journée n'était pas capturé. Le contrôle de cohérence ne peut pas le voir (il n'y a pas d'entrée précédente). L'app doit vérifier que la journée commence par une prise de service.
- **Champ « Obs » :** il a la forme `<numéro>|<masque>`. Le masque lit les jours 1 (lundi) à 7 (dimanche) et un `*` remplace un jour où ce service ne roule pas : `12*45**` = lundi, mardi, jeudi, vendredi ; `**3****` = mercredi seul. Expliqué par Thierry le 02/12/2026 et cohérent avec le GTFS.
- **Un même numéro de service a plusieurs versions dans la semaine.** Le GTFS TEC le confirme : le mercredi roule sur un autre calendrier, avec d'autres blocs (enchaînements de courses). Le lundi, le jeudi et le vendredi donnent les mêmes courses aux mêmes heures.
- **Hypothèse, non vérifiée :** le numéro avant `|` serait le code de girouette (film) de la première course. À comparer avec la liste des films du dépôt.

### Supposé, non vérifié

- Les samedis, dimanches et jours fériés n'ont pas été lus.
- Une autre taille d'écran (autre iPhone, Android) change la coupe des captures ; le lecteur ne dépend pas des positions, seulement de l'ordre du texte, donc il devrait tenir.
- Les **photos d'une feuille papier** (planning imprimé, pris de biais, mal éclairé) n'ont pas été testées. Tesseract y sera nettement moins bon.
- Un changement de mise en page de l'app Keolis casserait le lecteur.
- Les tâches `HLP` et `COM` sans numéro de course (sortie du dépôt, préparation) n'ont pas de course GTFS. Le trajet à vide pourra passer par le routage Valhalla (ADR 0007).

## Décision

1. **Méthode retenue pour le MVP : Tesseract.js sur l'appareil**, en mode PSM 11, sur des **captures d'écran** de l'app Keolis. Gratuit, rien ne part sur un serveur, précision mesurée de 15/15 sur un jour réel. L'IA vision (clé de l'utilisateur) et les services OCR en ligne ne sont pas retenus : ils coûtent ou envoient des données personnelles, pour un gain inutile ici.
2. **Le contrôle de cohérence est obligatoire.** Toute entrée qui ne colle pas à la suivante, ou sans durée, est montrée au chauffeur pour correction avant d'enregistrer (écran « import du planning » des maquettes). Le chauffeur valide toujours la journée.
3. **Lien avec les données TEC :** une course se retrouve par `route_short_name` + `trip_short_name`, filtrée par le calendrier du jour et l'heure de départ, puis enregistrée par son `route_id` et son `trip_id` (jamais par le seul numéro de ligne). Si zéro ou plusieurs courses correspondent, l'app le signale et ne devine pas.
4. **Modèle de données :** un service s'enregistre avec son numéro **et** son masque de jours (champ « Obs »), jamais par son seul numéro : le même numéro peut désigner deux journées différentes selon le jour de la semaine.
5. **Données :** seules les tâches du chauffeur sont gardées. Les captures ne sont pas conservées après la lecture. Le modèle `fra` de Tesseract sera servi par l'app elle-même (version figée), pas chargé depuis un CDN tiers.
6. **Photos papier :** hors MVP. Si le besoin vient, un nouvel essai mesurera Tesseract sur des photos avant de choisir.

## Reste à tester

- Un samedi ou un dimanche, et un jour férié.
- La lecture du mercredi (version distincte d'un service) à partir de ses propres captures.
- Des captures d'un autre téléphone (Android, autre taille d'iPhone).
- La lecture dans le navigateur de l'iPhone (Tesseract.js en WASM) : temps et mémoire.
- Vérifier qu'aucune clause de l'employeur n'interdit l'usage des captures de planning (PRD §12).

## Conséquences

- L'écran « import du planning » des maquettes est confirmé : choisir les captures, lire, montrer les champs douteux, valider.
- Le PRD (§9, vérification 8) passe à « faite en partie ».
