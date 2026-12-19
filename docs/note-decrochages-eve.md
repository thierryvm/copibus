# Ève : décrochages et erreurs d'annonce en service réel

Note à l'attention de Claude Code, à partir des débriefs de Thierry après deux services réels.

## Constat terrain

- Service 205, mercredi 16 décembre 2026 : Ève a bien guidé dans l'ensemble, mais par moments elle décrochait de la route pour prendre une autre direction, puis revenait sur sa position. Thierry soupçonne un décalage GPS. Les endroits exacts n'ont pas été notés.
- Service 203, jeudi 17 décembre 2026 : même schéma. Sur la carte, Ève suit bien la route, mais ce qu'elle annonce ne correspond pas toujours à la réalité. Parfois de mauvais noms d'arrêts, elle se rattrape après. Des phases incertaines, surtout quand elle se trompe de chemin.

## Exigence

Ève doit rester fiable à 100 %. Si l'application est un jour passée à des collègues qui ne connaissent pas du tout la région, une annonce fausse est dangereuse : dire « à droite » alors que c'est à gauche, ou annoncer « place du village » alors que le bus est déjà route de Pepinster, peut faire rater un arrêt ou prendre un mauvais sens, par exemple à Banneux Bas selon le sens d'arrivée.

## Demande d'analyse

1. Réanalyser un service complet pour retrouver où Ève décroche et pourquoi : décalage GPS, appariement au tracé, ou annonces déclenchées trop tôt ou trop tard.
2. Vérifier la cohérence entre position affichée sur la carte et annonces vocales : la carte semble juste quand la voix ne l'est pas.
3. Vérifier les noms annoncés : quelques noms imparfaits, rien de bien méchant selon Thierry, à voir avec lui ; le problème principal reste les décrochages et les erreurs d'annonce.
4. Proposer un garde-fou : quand la position ou le sens est incertain, Ève devrait le dire plutôt qu'annoncer avec assurance une direction ou un lieu faux.

## Points piégeux identifiés le 17 décembre

- Banneux Bas : le geste diffère selon le sens d'arrivée, place du village puis route à droite, ou remontée depuis l'arrêt du Tilleul.
- Louveigné Tilleul : deux 362 à la même heure, destinations différentes.
- Guillemins : dépose quai C, chargement quai D.
