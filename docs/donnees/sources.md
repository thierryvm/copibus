# Sources de données

Liste des sources utilisées en phase 0. **Aucune clé ni aucun identifiant de compte ici** : le dépôt est public. Les clés sont dans le coffre DevContext et les identifiants dans `.claude/infra.local.md` (non versionné).

Dernière vérification : 25/11/2026.

## 1. Belgian Mobility (clé requise)

- Adresse : `https://api-management-opendata-production.azure-api.net`
- Authentification : en-tête `bmc-partner-key` (clé du compte Standard, chargée en mémoire seulement). L'autre adresse, `api.belgianmobility.io`, répond 401 avec cette clé.
- Toujours appeler en **GET** : une requête HEAD répond 404 sur les flux temps réel, même quand le flux existe.
- Mise à jour du temps réel : environ toutes les 30 s. Quota : voir ADR 0002.
- Attribution obligatoire dans l'app (licence CC BY 4.0, texte complet dans ADR 0002) : opérateur TEC, portail Belgian Mobility Company avec son lien, licence CC BY 4.0, date du jeu de données et mention de modification par Copibus.

| Flux | Chemin | Taille relevée |
|---|---|---|
| TEC, GTFS statique | `/api/gtfs/feed/tec/static` | 92,7 Mo |
| TEC, GTFS-RT trip-update | `/api/gtfs/feed/tec/rt/trip-update` | 0,9 à 4 Mo |
| TEC, GTFS-RT alert | `/api/gtfs/feed/tec/rt/alert` (répond aussi sans clé, 19/12/2026 ; déviations et travaux, ADR 0015) | 2 à 3,2 Mo |
| TEC, GTFS-RT vehicle-position | `/api/gtfs/feed/tec/rt/vehicle-position` (au singulier ; le pluriel répond 404) | 0,1 Mo |
| TEC, SIRI Vehicle Monitoring | `/api/siri/feed/tec/vehicle-monitoring?format=json` | 0,1 Mo |
| TEC, SIRI Situation Exchange | `/api/siri/feed/tec/situation-exchange?format=json` | 2,3 Mo |
| TEC, SIRI Estimated Timetable | `/api/siri/feed/tec/estimated-timetable?format=json` | 8,7 à 13 Mo |
| SNCB, GTFS statique | `/api/gtfs/feed/nmbssncb/static` | 7,2 Mo |
| SNCB, GTFS-RT trip-update | `/api/gtfs/feed/nmbssncb/rt/trip-update` | 0,2 Mo |
| SNCB, GTFS-RT alert | `/api/gtfs/feed/nmbssncb/rt/alert` | 0,1 Mo |

Les flux GTFS-RT sont servis en **JSON**, pas en protobuf (ADR 0005).

## 2. Sources sans clé (exploration seulement)

- **Ancienne passerelle anonyme TEC (SIRI)** : `https://api-management-discovery-production.azure-api.net/api/siri/feed/tec/{vehicle-monitoring|situation-exchange|estimated-timetable}?format=json`. Utile pour explorer ; pas de garantie de durée, on ne bâtit rien dessus.
- **GTFS SNCB anonyme** : `https://sncb-opendata.hafas.de/gtfs/static/c21ac6758dd25af84cca5b707f3cb3de`. Contient environ 75 lignes de **bus de remplacement** (`route_type` 700), publiées environ 5 semaines à l'avance. Le numéro de course d'un bus est celui du train remplacé. Les arrêts sont des gares ; pas de tracés (ADR 0008).
- **Infrabel, travaux** : jeu `langetermijnplanning-tcr-spoornetwerk` sur `https://opendata.infrabel.be` (API Explore v2.1). Plan à long terme des travaux sur le réseau ferré, sans information sur les bus. Sur les lignes 42 et 43, il commence en 2027 et ne contient pas les travaux à court terme : inutile comme alerte (ADR 0008).

## 3. Carte et routage (sans clé)

- **Protomaps (tuiles de carte)** : archives PMTiles mondiales quotidiennes, `https://build.protomaps.com/AAAAMMJJ.pmtiles` (testé : `20261124`). Lecture par requêtes HTTP partielles. Données OpenStreetMap. Attribution : « © OpenStreetMap » et Protomaps (ADR 0006).
- **Geofabrik (OpenStreetMap Belgique)** : `https://download.geofabrik.de/europe/belgium/belgium-latest.osm.pbf` (environ 700 Mo, mis à jour chaque jour, fichier `.md5` à côté). Licence ODbL (ADR 0007).
- **Valhalla (routage)** : image Docker `ghcr.io/valhalla/valhalla`, licence MIT. Tourne en local, aucun service externe (ADR 0007).

## 4. Faits vérifiés dans ces données

- Une ligne TEC s'identifie par son `route_id`, jamais par son seul numéro (ADR 0004). Lignes pilotes : 64 = `gr:tec:L0064-24183`, 65 = `gr:tec:L0065-24185`, 727 = `gr:tec:L0727-23616`. Plusieurs « 65 » existent en Wallonie, confirmé par Thierry sur le terrain.
- Les quais sont dans `stops.platform_code` (254 arrêts sur 46 571). À Guillemins, les 64 et 65 partent du quai D et déposent au quai C.
- La course 64-3 (07 h 47 Guillemins quai D, 08 h 58 Aywaille Gare SNCB) correspond exactement à une course du GTFS. La 64 fait une boucle dans Banneux.
- SNCB : 14 lignes `BUS` touchent notre région en novembre-décembre 2026 (par exemple 666 Liège–Trois-Ponts, 671 Liège–Bomal, 678 Verviers–Spa). Leurs arrêts sont les coordonnées des gares, pas l'arrêt réel du bus (ADR 0008).

## Règles d'usage

- Fichiers téléchargés dans `data/raw/` (ignoré par git), lus par des scripts Python lancés avec `-I`.
- Les horaires, arrêts et quais viennent uniquement de ces sources : l'IA ne les invente jamais.
- La clé reste côté serveur : le téléphone n'appelle jamais Belgian Mobility directement (ADR 0002, 0005).
