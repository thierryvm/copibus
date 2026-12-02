# 0010 — Notifications et Raccourcis sur l'iPhone 14

- **Date :** 2026-11-30
- **Statut :** acceptée
- **Mise à jour :** 2026-12-02, second essai (modes Conduite et Travail, action « Ouvrir les URL ») ; voix améliorée (ADR 0009).
- **Vérification de phase 0 :** 11 (notifications et Raccourcis, voir `docs/PRD-v2.md` §9), **testée sur l'iPhone** ; il reste l'app Android (voir « Reste à tester »). Complète l'ADR 0009.

## Question

L'app web installée sur l'iPhone peut-elle prévenir le chauffeur quand elle est fermée (rappel avant une reprise de service) ? Passe-t-elle les modes Concentration ? Un Raccourci iOS peut-il l'ouvrir tout seul (en arrivant au dépôt, en branchant CarPlay, le Bluetooth ou le chargeur) ?

## Ce qui a été testé

- Le banc `spikes/iphone-bench/` (test 6 « Notifications », PR #13), installé sur l'écran d'accueil de l'iPhone 14 (iOS 18.7).
- L'abonnement push est créé sur l'iPhone puis transmis au PC par fichier. Il n'est jamais versionné (`*abonnement*.json` est ignoré par git).
- Envoi **depuis le PC** avec `spikes/push-sender/send.mjs` (bibliothèque `web-push`, clés VAPID dans le coffre DevContext), à une heure programmée, le 30/11/2026. Ce n'est **pas** le chemin prévu en production (pg_cron + Edge Function) : ce test mesure la chaîne Apple → iPhone, pas l'envoi par le serveur.
- L'horloge du PC avançait de 29,9 s (mesuré avec `w32tm /stripchart` contre `time.windows.com`). Les délais ci-dessous sont corrigés de ce décalage.
- Premier essai (30/11) : mode Concentration « Ne pas déranger », action Raccourcis « Ouvrir l'app ».
- Second essai (02/12/2026) : rappels envoyés par le banc serveur `spikes/push-server/` (pg_cron + Edge Function sur Supabase local, ADR 0012), modes « Conduite » et « Travail » avec leurs réglages par défaut, et action Raccourcis « Ouvrir les URL ».

## Résultats

### Vérifié sur l'iPhone

| Test | Résultat | Détail |
|---|---|---|
| Push, app fermée, écran verrouillé, sans Concentration | **marche** | envoyé à 18:00:00 (heure PC), Apple répond 201, affiché sur l'écran verrouillé. Délai réel : environ 2 s |
| Push avec « Ne pas déranger » actif | **reçu mais muet** | envoyé à 18:15:00 (heure PC), Apple répond 201, reçu par l'app (le service worker l'a noté) environ 1 s plus tard. Ni son ni affichage : la notification attend dans le centre de notifications |
| Autoriser l'app dans « Ne pas déranger » | **impossible** | l'app web n'apparaît pas dans Réglages → Concentration → Ne pas déranger → Apps → Ajouter |
| Raccourcis : action « Ouvrir l'app » | **impossible** | l'app web n'apparaît pas dans la liste de l'action. Une automatisation (chargeur branché, exécution immédiate) ne peut donc pas l'ouvrir par cette action |
| Push avec « Conduite » actif (02/12) | **reçu mais muet** | rappel prévu à 11:02:00, Apple répond 201 environ 4,5 s après l'heure prévue (attente de pg_cron comprise). Ni son ni affichage : visible seulement dans le centre de notifications, comme avec « Ne pas déranger » |
| Push avec « Travail » actif, réglages par défaut (02/12) | **marche, sans vibration** | rappel prévu à 11:08:00, Apple répond 201 environ 4,9 s après l'heure prévue (attente de pg_cron comprise). Affiché à l'écran avec le son, mais l'iPhone n'a pas vibré |
| Raccourcis : « Ouvrir les URL » vers l'adresse de l'app installée (02/12) | **ouvre Safari, pas l'app** | ouverture immédiate, sans confirmation. La page s'ouvre dans Safari (barre d'adresse visible, le banc affiche « Mode : Safari ») et non dans l'app installée. Testé aussi vers la racine du site : même résultat |
| Voix | **marche, mais peu agréable** | l'iPhone n'a qu'une voix fr-FR (Thomas, voix d'homme) ; le banc la choisit avant Amélie (fr-CA). Le testeur la trouve hachée |

Preuves côté PC (sorties de commande ; le fichier d'abonnement et les clés ne sont jamais affichés) :

```text
> node send.mjs <abonnement.json> 18:00 "concentration off"
sending to <hôte Apple> in <N> s
sent at 18:00:00, push service answered 201

> node send.mjs <abonnement.json> 18:15 "test push concentration"
sending to <hôte Apple> in <N> s
sent at 18:15:00, push service answered 201

> w32tm /stripchart /computer:time.windows.com /dataonly
(écart mesuré : le PC avance d'environ 29,9 s)
```

`send.mjs` refuse tout abonnement dont l'hôte n'est pas le service push d'Apple.

Côté iPhone, les heures de réception viennent de l'écran « Dernière reçue » du banc (heure notée par le service worker) et de l'écran verrouillé. Ces captures ne sont pas versionnées (elles montrent l'écran personnel du testeur).

### Supposé, non vérifié

- Les modes personnalisés, et « Travail » avec d'autres réglages, n'ont pas été testés. Le résultat dépend sans doute des apps autorisées dans chaque mode ; l'app web ne pouvant pas y être ajoutée (voir « Ne pas déranger »), on suppose qu'un mode qui filtre les apps la rend muette.
- Le résultat « Travail » ne vient que d'un essai : un autre iPhone peut avoir d'autres réglages par défaut.
- Dans Safari, la page n'aurait sans doute ni l'abonnement push, ni le stockage, ni l'écran plein de l'app installée (sur iOS, l'app installée a son propre stockage). Non vérifié.
- Une app native (Capacitor côté iOS) pourrait sans doute être ouverte par Raccourcis ; ce n'est pas prévu au MVP.
- Un lien `webapp://` ou un autre schéma n'a pas été essayé : rien de documenté chez Apple ne permet d'ouvrir une app web installée depuis Raccourcis.
- ~~Une voix « améliorée » téléchargée dans Réglages serait proposée à l'app.~~ Faux : vérifié le 02/12/2026, l'app web ne voit que Thomas et Amélie (ADR 0009).

## Décision

1. **Web Push est retenu** pour les rappels avant une reprise de service dans l'app web **sur l'iPhone**. Il arrive en 1 à 2 s, app fermée et écran verrouillé (envoi direct depuis le PC) ; par le serveur, Apple répond moins de 5 s après l'heure prévue (ADR 0012 et second essai). Les rappels de l'app Android (Capacitor) restent à définir et à tester : ce test iPhone ne les valide pas.
2. **Concentration :** l'app ne peut pas être ajoutée aux apps autorisées de « Ne pas déranger » (et sans doute pas des autres modes, voir « Supposé »). Avec « Ne pas déranger » et « Conduite », le rappel arrive mais reste muet ; avec « Travail » (réglages par défaut), il s'affiche et sonne, sans vibrer. Au premier réglage des rappels, elle explique au chauffeur qu'avec un mode Concentration actif, surtout « Conduite », le rappel peut arriver muet. Elle ne lui demande **pas** de désactiver ses modes Concentration en conduite : ces réglages protègent sa sécurité et restent son choix. Le rappel ne doit donc jamais être le seul filet : l'heure de reprise reste affichée dans l'app, et le chauffeur la voit en ouvrant l'app avant son service.
3. **Raccourcis :** ni « Ouvrir l'app » (l'app web n'est pas dans la liste) ni « Ouvrir les URL » (ouvre Safari, pas l'app installée) ne permettent d'ouvrir l'app web. Le MVP ne compte donc sur **aucune ouverture automatique** (ni CarPlay, ni Bluetooth, ni chargeur, ni arrivée au dépôt) : le chauffeur ouvre l'app lui-même, et toucher la notification de rappel l'ouvre. Ouvrir Safari sur l'adresse n'est pas une solution : ce n'est pas l'app installée (voir « Supposé » pour ce qui en découle).
4. **Voix :** l'app laisse le chauffeur choisir sa voix parmi les voix françaises de l'appareil, et retient son choix. Par défaut : fr-BE, sinon fr-FR, sinon la première voix française (règle de l'ADR 0009). Les voix améliorées téléchargées dans Réglages ne sont **pas** proposées à l'app web (ADR 0009, 02/12/2026) : l'aide n'en parle donc pas. Une voix plus agréable demandera une app native ou une voix produite en ligne, à décider au plan de la première version.
5. **Heure du serveur :** le serveur qui enverra les rappels doit avoir une horloge synchronisée (NTP). Un décalage de 30 s comme celui du PC de test est inacceptable pour un rappel de reprise.

## Conséquences

- Plus simple : sur l'iPhone, un seul mécanisme de rappel (Web Push), sans app native.
- Plus difficile : un chauffeur en « Ne pas déranger » ou en « Conduite » ne sera pas alerté par le rappel. C'est un risque réel : le mode Conduite peut s'activer tout seul en voiture, et beaucoup de chauffeurs coupent les notifications en conduite. L'écran de réglage des rappels doit le dire clairement, sans pousser à couper les protections de conduite.
- Pas d'ouverture automatique sur l'iPhone : le PRD ne doit pas promettre que l'app s'ouvre en arrivant au dépôt ou en branchant le téléphone.
- Risque restant : sur l'iPhone, l'app web n'a que des voix de base, jugées hachées. Comportement de la voix avec l'interrupteur silencieux et le Bluetooth du bus toujours pas testé (ADR 0009).

### Reste à tester (vérification 11)

- ~~L'envoi par le chemin prévu : pg_cron + Edge Function sur Supabase local.~~ Fait le 01/12/2026 : voir ADR 0012.
- ~~Les autres modes Concentration (Conduite, Travail).~~ Fait le 02/12/2026 : voir les résultats.
- ~~L'action Raccourcis « Ouvrir les URL » vers l'app.~~ Fait le 02/12/2026 : ouvre Safari.
- Les rappels dans l'app Android (Capacitor), le moment venu.
- ~~Le second essai du banc (ADR 0009). Ensuite, désactiver GitHub Pages.~~ Fait le 02/12/2026.

## Annexe : d'où viennent les chiffres

Heures d'envoi et réponses d'Apple : sortie de `send.mjs` sur le PC (ci-dessus). Décalage d'horloge : sortie de `w32tm` (ci-dessus). Heures de réception : écran « Dernière reçue » du banc et capture de l'écran verrouillé, le 30/11/2026, non versionnées. Les réponses aux tests Concentration et Raccourcis viennent du testeur, le même soir.

Second essai (02/12/2026) : heures prévues, réponses d'Apple et délais tirés de `run.ps1 report` (banc `spikes/push-server/`, rappels 4 et 5). Ce qu'affichait l'iPhone vient du testeur et de ses captures d'écran (Raccourcis, Safari ouvert sur le banc), non versionnées.
