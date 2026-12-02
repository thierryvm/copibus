# 0010 — Notifications et Raccourcis sur l'iPhone 14

- **Date :** 2026-11-30
- **Statut :** acceptée
- **Vérification de phase 0 :** 11 (notifications et Raccourcis, voir `docs/PRD-v2.md` §9), **testée en partie** : voir « Reste à tester ». Complète l'ADR 0009.

## Question

L'app web installée sur l'iPhone peut-elle prévenir le chauffeur quand elle est fermée (rappel avant une reprise de service) ? Passe-t-elle les modes Concentration ? Un Raccourci iOS peut-il l'ouvrir tout seul (en arrivant au dépôt, en branchant CarPlay, le Bluetooth ou le chargeur) ?

## Ce qui a été testé

- Le banc `spikes/iphone-bench/` (test 6 « Notifications », PR #13), installé sur l'écran d'accueil de l'iPhone 14 (iOS 18.7).
- L'abonnement push est créé sur l'iPhone puis transmis au PC par fichier. Il n'est jamais versionné (`*abonnement*.json` est ignoré par git).
- Envoi **depuis le PC** avec `spikes/push-sender/send.mjs` (bibliothèque `web-push`, clés VAPID dans le coffre DevContext), à une heure programmée, le 30/11/2026. Ce n'est **pas** le chemin prévu en production (pg_cron + Edge Function) : ce test mesure la chaîne Apple → iPhone, pas l'envoi par le serveur.
- L'horloge du PC avançait de 29,9 s (mesuré avec `w32tm /stripchart` contre `time.windows.com`). Les délais ci-dessous sont corrigés de ce décalage.
- Un seul mode Concentration testé : « Ne pas déranger ». Une seule action Raccourcis testée : « Ouvrir l'app ».

## Résultats

### Vérifié sur l'iPhone

| Test | Résultat | Détail |
|---|---|---|
| Push, app fermée, écran verrouillé, sans Concentration | **marche** | envoyé à 18:00:00 (heure PC), Apple répond 201, affiché sur l'écran verrouillé. Délai réel : environ 2 s |
| Push avec « Ne pas déranger » actif | **reçu mais muet** | envoyé à 18:15:00 (heure PC), Apple répond 201, reçu par l'app (le service worker l'a noté) environ 1 s plus tard. Ni son ni affichage : la notification attend dans le centre de notifications |
| Autoriser l'app dans « Ne pas déranger » | **impossible** | l'app web n'apparaît pas dans Réglages → Concentration → Ne pas déranger → Apps → Ajouter |
| Raccourcis : action « Ouvrir l'app » | **impossible** | l'app web n'apparaît pas dans la liste de l'action. Une automatisation (chargeur branché, exécution immédiate) ne peut donc pas l'ouvrir par cette action |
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

- Les autres modes Concentration (Conduite, Travail, modes personnalisés) n'ont pas été testés. Ils peuvent se comporter comme « Ne pas déranger », ou laisser passer les notifications selon leur réglage.
- L'action Raccourcis « Ouvrir les URL » vers l'adresse de l'app (ou un lien `webapp://`) n'a pas été testée : on ne sait pas si elle ouvre l'app installée ou Safari, ni si elle demande une confirmation.
- Une voix française « améliorée » téléchargée dans Réglages (Audrey, Marie) serait plus fluide. Il reste à vérifier que Safari la propose à l'app.

## Décision

1. **Web Push est retenu** pour les rappels avant une reprise de service dans l'app web **sur l'iPhone**. Il arrive en 1 à 2 s, app fermée et écran verrouillé. Les rappels de l'app Android (Capacitor) restent à définir et à tester : ce test iPhone ne les valide pas.
2. **Concentration :** l'app ne peut pas être ajoutée aux apps autorisées de « Ne pas déranger ». Au premier réglage des rappels, elle explique au chauffeur qu'avec ce mode le rappel arrive mais reste muet. Elle ne lui demande **pas** de désactiver ses modes Concentration en conduite : ces réglages protègent sa sécurité et restent son choix. Le rappel ne doit donc jamais être le seul filet : l'heure de reprise reste affichée dans l'app, et le chauffeur la voit en ouvrant l'app avant son service.
3. **Raccourcis :** l'action « Ouvrir l'app » ne permet pas d'ouvrir l'app web. Tant que « Ouvrir les URL » n'est pas testée, le MVP ne compte sur aucune ouverture automatique (ni CarPlay, ni Bluetooth, ni chargeur, ni arrivée au dépôt) : le chauffeur ouvre l'app lui-même, et toucher la notification de rappel l'ouvre. Si « Ouvrir les URL » ouvre bien l'app installée, un ADR suivant pourra le proposer en option.
4. **Voix :** l'app laisse le chauffeur choisir sa voix parmi les voix françaises de l'appareil, et retient son choix. Par défaut : fr-BE, sinon fr-FR, sinon la première voix française (règle de l'ADR 0009). L'aide explique comment télécharger une voix améliorée.
5. **Heure du serveur :** le serveur qui enverra les rappels doit avoir une horloge synchronisée (NTP). Un décalage de 30 s comme celui du PC de test est inacceptable pour un rappel de reprise.

## Conséquences

- Plus simple : sur l'iPhone, un seul mécanisme de rappel (Web Push), sans app native.
- Plus difficile : un chauffeur en « Ne pas déranger » ne sera pas alerté par le rappel. C'est un risque réel : beaucoup de chauffeurs coupent les notifications en conduite. L'écran de réglage des rappels doit le dire clairement, sans pousser à couper les protections de conduite.
- Risque restant : la voix fluide dépend d'une voix téléchargée par le chauffeur. Comportement de la voix avec l'interrupteur silencieux et le Bluetooth du bus toujours pas testé (ADR 0009).

### Reste à tester (vérification 11)

- ~~L'envoi par le chemin prévu : pg_cron + Edge Function sur Supabase local.~~ Fait le 01/12/2026 : voir ADR 0012.
- Les autres modes Concentration (Conduite, Travail).
- L'action Raccourcis « Ouvrir les URL » vers l'app (avec ou sans confirmation).
- Les rappels dans l'app Android (Capacitor), le moment venu.
- Avec le second essai du banc (ADR 0009 : écran caché, mode avion, voix améliorée). Ensuite, désactiver GitHub Pages.

## Annexe : d'où viennent les chiffres

Heures d'envoi et réponses d'Apple : sortie de `send.mjs` sur le PC (ci-dessus). Décalage d'horloge : sortie de `w32tm` (ci-dessus). Heures de réception : écran « Dernière reçue » du banc et capture de l'écran verrouillé, le 30/11/2026, non versionnées. Les réponses aux tests Concentration et Raccourcis viennent du testeur, le même soir.
