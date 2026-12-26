# Limitations de vitesse le long des courses

Produit `apps/app/public/data/speeds.json` : pour chaque parcours de ligne et chaque trajet à vide, les endroits où la limitation change (en mètres le long du tracé que suit l'appli). Décision : `docs/adr/0020-limitations-de-vitesse.md`.

À refaire quand les tracés changent (`maneuvers.json`, `deadheads.json`, lignes) ou pour prendre des données plus fraîches. Les données téléchargées vont dans `data/raw/` (ignoré par git) ; il faut `pyarrow` et `shapely`.

| Étape | Commande |
|---|---|
| Réseau routier (une fois) | `python3 -I tools/guidage/fetch_overture.py` |
| Rattacher les tracés aux routes | `python3 -I tools/vitesses/build.py` |
| Lire les détails d'OpenStreetMap (20 à 30 min, seulement les routes empruntées) | `python3 -I tools/vitesses/fetch_ways.py AAMMJJ` |
| Refaire avec ces détails | `python3 -I tools/vitesses/build.py` |

Le script affiche la part de kilomètres couverte et les rues sans limitation. Une limitation absente reste inconnue : elle n'est jamais devinée.
