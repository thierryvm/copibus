# Copibus

Copilote pour les chauffeurs de bus du réseau TEC en Wallonie. L'assistante, EVE par défaut (renommable), guide le chauffeur sur le vrai tracé de la ligne, l'aide à préparer son service et le prévient de ce qu'il doit savoir.

Application indépendante, non affiliée au TEC, à la SNCB ni à Keolis.

**Tous droits réservés.** Le dépôt est public pour la consultation et la revue de code seulement : aucune réutilisation n'est autorisée sans accord écrit (voir [LICENSE](LICENSE)).

## État (décembre 2026)

L'application est en ligne sur [copibus.vercel.app](https://copibus.vercel.app) et s'installe sur l'écran d'accueil (iPhone et Android). Elle est en essai sur la route avec un premier chauffeur.

Ce qu'elle fait aujourd'hui :

- **Planning** : semaine lue sur une capture d'écran, sur le téléphone, ou saisie à la main ; choix automatique de la bonne version de chaque service, et alerte quand elle manque.
- **Guidage** : course après course, trajets à vide compris, avec carte, virages, correspondances, déviations TEC, pause au terminus, et la voix d'Ève.
- **Imprévus** : rouler une autre course, GPS pour bus vers une adresse, simulation de n'importe quel service.
- **Autour du service** : heures prestées, historique des plannings, export vers l'agenda, compte et sauvegarde chiffrée facultatifs.

Le mode d'emploi pour les chauffeurs est dans l'application, onglet **Moi**, « Guide de Copibus ». Son texte vit dans [apps/app/src/guideContent.ts](apps/app/src/guideContent.ts) et se met à jour dans la même PR que la fonction qu'il décrit.

La phase 0 (vérifications techniques) est suivie dans [docs/phase-0/PLAN.md](docs/phase-0/PLAN.md) ; ses prototypes restent dans [spikes/](spikes/).

| Dossier | Contenu |
|---|---|
| [apps/app](apps/app/) | l'application web (React, Vite) |
| [packages/core](packages/core/) | les règles métier : services, horaires, guidage |
| [packages/eve](packages/eve/) | les fonctions côté serveur : voix, temps réel, itinéraire |

## Décisions prises (ADR)

| ADR | Décision |
|---|---|
| [0001](docs/adr/0001-supabase-local.md) | Supabase en local pour tout le développement |
| [0002](docs/adr/0002-conditions-belgian-mobility.md) | Conditions de Belgian Mobility : licence, quotas, clé |
| [0003](docs/adr/0003-paquet-de-ligne.md) | Paquet de ligne : calendrier, tracés, quais |
| [0004](docs/adr/0004-lignes-meme-numero.md) | Lignes qui portent le même numéro |
| [0005](docs/adr/0005-temps-reel-arrets.md) | Temps réel aux arrêts |
| [0006](docs/adr/0006-tuiles-hors-ligne.md) | Tuiles de carte hors ligne |
| [0007](docs/adr/0007-routage-valhalla-bus.md) | Routage Valhalla en mode bus, et où l'héberger |
| [0008](docs/adr/0008-navettes-sncb.md) | Navettes de remplacement SNCB |
| [0009](docs/adr/0009-banc-iphone.md) | L'app web sur iPhone : ce qui marche, ce qui ne marche pas |
| [0010](docs/adr/0010-notifications-iphone.md) | Notifications et Raccourcis sur iPhone |
| [0011](docs/adr/0011-lecture-planning.md) | Lecture du planning par OCR et lien avec les horaires TEC |
| [0012](docs/adr/0012-envoi-push-serveur.md) | Envoi des rappels par le serveur |
| [0013](docs/adr/0013-ia-de-l-utilisateur.md) | Ève et l'IA de l'utilisateur |
| [0014](docs/adr/0014-comptes-coffre-vie-privee.md) | Comptes, coffre chiffré et page Vie privée |
| [0015](docs/adr/0015-deviations-travaux-tec.md) | Déviations et travaux TEC dans le guidage |
| [0016](docs/adr/0016-voix-piper-sur-le-telephone.md) | Voix d'Ève calculée sur le téléphone |
| [0017](docs/adr/0017-gps-libre-bus.md) | GPS libre vers une adresse, calculé pour un bus |
| [0018](docs/adr/0018-sauvegarde-chiffree-du-compte.md) | Sauvegarde chiffrée des réglages dans le compte |

## Prototypes (spikes)

| Dossier | Ce qu'il vérifie |
|---|---|
| [spikes/tec-line-package](spikes/tec-line-package/) | extraire une ligne complète des horaires TEC |
| [spikes/tec-same-number](spikes/tec-same-number/) | distinguer les lignes de même numéro |
| [spikes/tec-realtime](spikes/tec-realtime/) | temps réel TEC aux arrêts |
| [spikes/map-tiles](spikes/map-tiles/) | carte hors ligne du couloir de la ligne |
| [spikes/valhalla](spikes/valhalla/) | calcul d'itinéraire adapté au bus |
| [spikes/sncb-replacement](spikes/sncb-replacement/) | navettes de remplacement SNCB |
| [spikes/iphone-bench](spikes/iphone-bench/) | capacités de l'app web sur iPhone |
| [spikes/push-sender](spikes/push-sender/) | notifications Web Push |
| [spikes/push-server](spikes/push-server/) | rappels envoyés par le serveur |
| [spikes/planning-ocr](spikes/planning-ocr/) | lecture des captures d'écran du planning et lien avec les horaires TEC |

## Documents

| Document | Contenu |
|---|---|
| [docs/PRD-v2.md](docs/PRD-v2.md) | besoin, principes, modules, architecture, phase 0 |
| [docs/cadrage/verifications-2026-11-24.md](docs/cadrage/verifications-2026-11-24.md) | faits vérifiés sur les données TEC |
| [docs/recherche/benchmark-2026-11-25.md](docs/recherche/benchmark-2026-11-25.md) | ce que font les autres applis, faisabilité, navettes SNCB |

## Données

Données ouvertes TEC et SNCB (Belgian Mobility, transportdata.be), fonds de carte OpenStreetMap. Les horaires, arrêts et quais viennent toujours de ces sources : l'IA ne les invente jamais. Aucune donnée de santé n'est collectée, et aucune donnée personnelle n'est versionnée dans ce dépôt.
