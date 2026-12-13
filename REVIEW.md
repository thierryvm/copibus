# Règles de revue Copibus

Ces règles s'appliquent à toute PR, qu'elle vienne d'un humain, de Claude ou d'un autre outil. Un relecteur (humain, Sourcery ou agent) bloque la PR si l'une d'elles est enfreinte.

## 1. Le GTFS TEC fait foi

Horaires, arrêts, quais et tracés viennent du GTFS TEC officiel. Une feuille de service papier qui contredit le GTFS se signale ; elle ne corrige pas le GTFS en silence. Une ligne s'identifie par son `route_id`, jamais par son seul numéro (il existe plusieurs « 65 » et « 10 » en Wallonie).

## 2. Une version = une fiche

Un même numéro de service change selon le jour (semaine scolaire, mercredi, dimanche, vacances, férié). Chaque version a son propre identifiant, son masque de jours et son code de jour. On ne fusionne jamais deux versions, et on ne prend jamais la version la plus proche quand celle du jour manque : l'app dit « version manquante ».

## 3. Jamais d'horaire inventé

Ni le code ni l'IA (Ève) ne produisent un horaire, un arrêt ou un quai qui ne vient pas d'une source : GTFS ou feuille de service saisie. En cas de doute, l'app affiche « inconnu » plutôt qu'une valeur plausible.

## 4. Rien de personnel ni de daté dans le dépôt public

Le dépôt est public. `apps/app/public/data/duties.json` ne contient que des versions génériques (pas de champ `date`, `validFrom` ni `validTo`) : un planning daté révèle le planning personnel d'un chauffeur. Aucun nom de collègue, aucune donnée de santé, aucun secret, aucun identifiant d'infrastructure. Les captures de planning (`docs/cadrage/exemples/`) ne sont jamais versionnées.

## 5. Le 201 du dimanche n'est jamais cassé

Le service 201 du dimanche (version `201-NT7`) sert de témoin : c'est la journée réelle de référence, vérifiée contre la feuille papier. Toute PR qui touche les données de service, la sélection de version ou le guidage doit le laisser intact : prise à 08:24, coupure à 15:33, reprise à 17:47, à vide avec le bus 505040 à 17:57, course 65-16 à 18:12, fin à 20:20. La feuille (masque `******78`) le fait aussi rouler les jours fériés : la version `201-NT7-FE` doit rester identique à `201-NT7`. Les versions `-SPR` (feuille imprimée pour le dépôt de Sprimont : prise 08:07, fin 20:45) ne servent qu'au chauffeur qui choisit Sprimont dans Moi ; par défaut, c'est Banneux.

## Garde-fous automatiques

`apps/app/src/shippedDuties.test.ts` vérifie les règles 4 et 5 sur le fichier réellement publié, à chaque `pnpm check` et en CI. Si ce test échoue, on corrige la donnée, jamais l'attendu du test, sauf si une nouvelle feuille papier prouve que l'attendu a changé (et la PR le dit).
