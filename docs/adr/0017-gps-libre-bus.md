# 0017 — GPS libre « Aller à une adresse », calculé pour un bus

- **Date :** 2026-12-20
- **Statut :** acceptée (demande de Thierry du 20/12 : utiliser Copibus aussi comme un GPS normal, façon Waze)
- **Vérification de phase 0 :** hors phase 0

## Question

Comment guider le chauffeur vers n'importe quelle adresse (garage, gare d'un service spécial, détour), avec un itinéraire praticable par un bus, sans frais, sur iPhone et Android ?

## Ce qui a été vérifié

- Valhalla du FOSSGIS (`valhalla1.openstreetmap.de`, celui du site openstreetmap.org) accepte le profil `bus` avec nos dimensions (`costing_options.bus`) et répond en français (`fr-FR`) : essai réel le 20/12, dépôt de Banneux → Louveigné.
- Règles d'usage publiées (routing.openstreetmap.de/about.html) : User-Agent identifiable, une requête par seconde au plus, pas d'usage intensif, crédit OpenStreetMap affiché. Gratuit, sans clé.
- Photon (komoot, `photon.komoot.io`) : recherche d'adresses gratuite « pour des recherches occasionnelles », sans clé. Essai réel le 20/12 (« rue haftay la reid »).
- Écartés : Nominatim (interdit l'autocomplétion côté client), OSRM public (pas de profil bus), openrouteservice (clé et compte à créer), Google/Mapbox/HERE (payants au-delà d'un quota, conditions plus lourdes).

## Décision

- Fonction Vercel `/api/nav` (code dans `packages/eve/src/nav.ts`) entre le téléphone et ces deux services : User-Agent Copibus, une porte d'une requête par seconde par service, cache des recherches (24 h, en mémoire), 20 requêtes par minute et par téléphone, validation stricte des paramètres (zone Belgique et alentours, 9 étapes max, véhicule connu). Demandes envoyées en POST : ni adresse ni position dans une URL, donc pas dans les journaux de l'hébergeur, et notre code n'en écrit aucune. Pour un itinéraire, Valhalla reçoit le point de départ et les étapes, sans l'adresse IP du téléphone ; la position envoyée pour orienter la recherche est arrondie à ~1 km.
- Itinéraire à plusieurs étapes (service spécial SNCB, gares en chaîne) ; trajets enregistrés sur le téléphone, et depuis le 26/12 dans la sauvegarde chiffrée du compte (ADR 0018) ; partage aux collègues avec le futur backend.
- Le véhicule est un réglage (`packages/core/src/vehicle.ts`) : bus 12 m par défaut ; le car s'ajoutera par ses dimensions, sans toucher au reste.
- Le guidage réutilise le moteur du mode conduite : appariement GPS `matchFix`, annonces `turnCall`, voix d'Ève, carte OpenFreeMap. Nouvel itinéraire après 8 s à plus de 60 m de la route (au plus un toutes les 20 s).

## Risques résiduels

- Serveurs publics sans garantie de disponibilité : en panne, le GPS libre ne marche pas (le guidage des services, précalculé, n'est pas touché). Si l'usage grandit (collègues), héberger notre propre Valhalla/Photon.
- OpenStreetMap peut ignorer un chantier ou une limite récente : l'écran rappelle de suivre la signalisation.
- La recherche et le calcul demandent du réseau.
