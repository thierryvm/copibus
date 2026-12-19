# Vérification du guidage d'Ève

Outils de la vérification du 19/12/2026 : chaque service du catalogue est
« roulé » étape par étape, et chaque annonce d'Ève (virage, côté, rond-point,
sortie) est recoupée avec un réseau routier **indépendant** de celui qui a
produit les annonces (Overture Maps, données OpenStreetMap).

Les données téléchargées vont dans `data/raw/` (ignoré par git). Python se
lance avec `-I`.

| Étape | Commande |
|---|---|
| Réseau routier (une fois) | `python3 -I tools/guidage/fetch_overture.py` |
| Journées telles que l'appli les construit, avec les annonces d'Ève | `node tools/guidage/dump-days.ts > data/raw/guidage/days.json` |
| Audit : côté des virages, sorties de rond-point, annonces manquantes, noms | `python3 -I tools/guidage/audit.py data/raw/guidage/days.json data/raw/overture data/raw/guidage/out` |
| Voir un point sur la carte | `python3 -I tools/guidage/plot.py data/raw/guidage/days.json data/raw/overture "<course ou clé>" <mètres> out.png` |
| Nettoyer les annonces livrées (sans Valhalla) | `node tools/guidage/clean-data.ts` |

Le nettoyage (`packages/core/src/maneuverClean.ts`) est aussi appliqué par
`scripts/maneuvers/build.ts` et `scripts/deadheads/generate.ts`.

## Valhalla sans le PC

Quand l'extrait OpenStreetMap (Geofabrik) n'est pas joignable, on peut
construire des tuiles Valhalla depuis Overture :

```
pip install pyvalhalla osmium pyarrow shapely
python3 -I tools/guidage/overture_to_osm.py data/raw/overture data/raw/osm/overture-roads.osm.pbf
python3 /usr/local/lib/python3.13/site-packages/valhalla/valhalla_build_config.py --mjolnir-tile-dir $PWD/data/raw/valhalla/tiles > data/raw/valhalla/valhalla.json
valhalla_build_tiles -c data/raw/valhalla/valhalla.json data/raw/osm/overture-roads.osm.pbf
valhalla_service data/raw/valhalla/valhalla.json 1
```

Limites : pas d'interdictions de tourner, ronds-points retrouvés par leur
forme. Les tracés calculés ainsi restent « à confirmer sur place ».
