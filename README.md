# Copibus (nom provisoire)

Copilote pour les chauffeurs de bus du réseau TEC en Wallonie. L'assistante, EVE par défaut (renommable), guide le chauffeur sur le vrai tracé de la ligne, l'aide à préparer son service et le prévient de ce qu'il doit savoir.

Application indépendante, non affiliée au TEC, à la SNCB ni à Keolis.

**Tous droits réservés.** Le dépôt est public pour la consultation et la revue de code seulement : aucune réutilisation n'est autorisée sans accord écrit (voir [LICENSE](LICENSE)).

## État (décembre 2026)

- **Cadrage et design terminés** (novembre 2026) : voir [docs/PRD-v2.md](docs/PRD-v2.md) et le canevas de design (privé).
- **Phase 0 presque terminée** : chaque vérification technique se conclut par une décision écrite (ADR) dans [docs/adr/](docs/adr/). Plan et suivi : [docs/phase-0/PLAN.md](docs/phase-0/PLAN.md). Il reste : un second essai sur l'iPhone (modes de concentration, Raccourcis, écran masqué, mode avion), la lecture du planning sur d'autres jours, la vérification des e-mails (en attente du nom de l'app) et la validation de l'ADR 0004.
- **Étape suivante** : une première version web minimale, telle que définie dans le PRD (socle, réseau, service du jour, guidage).

Aucun code applicatif pour l'instant. Les prototypes de vérification vivent dans [spikes/](spikes/).

## Décisions prises (ADR)

| ADR | Décision |
|---|---|
| [0001](docs/adr/0001-supabase-local.md) | Supabase en local pour tout le développement |
| [0002](docs/adr/0002-conditions-belgian-mobility.md) | Conditions de Belgian Mobility : licence, quotas, clé |
| [0003](docs/adr/0003-paquet-de-ligne.md) | Paquet de ligne : calendrier, tracés, quais |
| [0004](docs/adr/0004-lignes-meme-numero.md) | Lignes qui portent le même numéro (proposée) |
| [0005](docs/adr/0005-temps-reel-arrets.md) | Temps réel aux arrêts |
| [0006](docs/adr/0006-tuiles-hors-ligne.md) | Tuiles de carte hors ligne |
| [0007](docs/adr/0007-routage-valhalla-bus.md) | Routage Valhalla en mode bus, et où l'héberger |
| [0008](docs/adr/0008-navettes-sncb.md) | Navettes de remplacement SNCB |
| [0009](docs/adr/0009-banc-iphone.md) | L'app web sur iPhone : ce qui marche, ce qui ne marche pas (points à tester) |
| [0010](docs/adr/0010-notifications-iphone.md) | Notifications et Raccourcis sur iPhone |
| [0011](docs/adr/0011-lecture-planning.md) | Lecture du planning par OCR et lien avec les horaires TEC |
| [0012](docs/adr/0012-envoi-push-serveur.md) | Envoi des rappels par le serveur |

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
