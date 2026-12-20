# Note — GTFS STIB « perturbations planifiées » (18 janvier 2027) : aucun impact direct, vérifications préventives pour Copibus

Date : 16 décembre 2026
Source : e-mail de la Belgian Mobility Company reçu le 16 décembre 2026 (« GTFS STIB : perturbations planifiées intégrées le 18 janvier 2027 »), captures partagées par Thierry.

## Ce qui change

Le 18 janvier 2027, le GTFS statique de la STIB sur le portail Open Data de la Belgian Mobility Company passe à une nouvelle version : les perturbations planifiées sont intégrées dans les horaires théoriques.

- Travaux, déviations, arrêts provisoires et arrêts non desservis se retrouvent directement dans le `stop_times.txt` du jour concerné, avec positions réelles des arrêts provisoires et tracés réels des déviations.
- Les perturbations ponctuelles sont incluses aussi (événement d'un week-end, travaux de nuit, adaptation d'un seul jour).
- Chaque voyage est daté : la date est ajoutée en suffixe (AAAAMMJJ) au `trip_id` et au `service_id`. Même course, identifiant différent chaque jour.
- Il n'y a plus de `calendar.txt` : chaque service est activé jour par jour via `calendar_dates.txt` (`exception_type = 1`). Conforme à la spécification GTFS, mais un parseur qui exige `calendar.txt` casse.
- Horizon glissant de 14 jours, flux régénéré quotidiennement (`feed_info.feed_version` du type `3_AAAAMMJJ_HHMMSS`), téléchargement conseillé au moins une fois par jour.
- Arrêts provisoires : nouveaux quais temporaires, souvent suffixés Z (ex. `1040Z`), qui apparaissent et disparaissent au fil des chantiers, toujours rattachés à la bonne station.
- Ne pas se fier aux `route_id` ni aux identifiants de station : générés à chaque export, ils peuvent changer d'une version à l'autre (déjà le cas aujourd'hui côté STIB).
- Fichier plus lourd : archive d'environ 17 Mo à environ 38 Mo, `stop_times.txt` d'environ 2 à environ 4,7 millions de lignes.
- Inchangés : mêmes colonnes dans chaque fichier (agency, routes, stops, trips, stop_times, shapes, calendar_dates, translations, feed_info), mêmes identifiants pour les arrêts physiques, même nombre de services par jour.

Contact indiqué dans le mail : opendata@belgianmobilitycompany.be.

## Impact pour Copibus

Aucun impact direct : Copibus consomme les données du TEC (Wallonie), pas celles de la STIB (Bruxelles). Rien ne casse le 18 janvier 2027 côté Copibus.

En revanche, c'est un signal de tendance sur le même portail. Si le TEC suit le même chemin, les points de fragilité seraient exactement ceux listés ci-dessus. Vérifications préventives à faire dans le code, sans urgence :

1. Parseur GTFS : exige-t-il la présence de `calendar.txt`, ou sait-il vivre avec `calendar_dates.txt` seul ?
2. Identifiants : les corrections locales (girouette, quai, notes), le lexique de prononciation et l'historique sont-ils accrochés à des identifiants stables, ou à des `trip_id` / `route_id` / identifiants de station susceptibles de changer à chaque export ou chaque jour ?
3. Horizon : « Préparer ma journée » et la découverte de services supposent-ils un horizon long, ou tiendraient-ils avec un horizon glissant de 14 jours téléchargé chaque jour ?
4. Volume : la taille des paquets de lignes gardés sur le téléphone tiendrait-elle un doublement du fichier source ?
5. Arrêts provisoires : l'interface et Ève sauraient-elles annoncer un arrêt provisoire ou une déviation planifiée si le TEC les publiait dans le statique ?

## Opportunité

Le jour où le TEC intègre les déviations planifiées dans le GTFS statique, Ève pourra annoncer déviation et arrêt provisoire dès la préparation de la journée, avec le tracé réel, au lieu de les découvrir en roulant. C'est cohérent avec l'objectif de Copibus : filet de sécurité du chauffeur.

## Décision

Pas d'action immédiate. Note conservée pour référence ; vérifications préventives à planifier quand le quota Claude Code le permet. Surveiller un éventuel mail équivalent concernant le GTFS du TEC.
