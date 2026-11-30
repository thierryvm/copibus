# 0010 — Notifications et Raccourcis sur l'iPhone 14

- **Date :** 2026-11-30
- **Statut :** acceptée
- **Vérification de phase 0 :** 11 (notifications et Raccourcis, voir `docs/PRD-v2.md` §9). Complète l'ADR 0009.

## Question

L'app web installée sur l'iPhone peut-elle prévenir le chauffeur quand elle est fermée (rappel avant une reprise de service) ? Passe-t-elle les modes Concentration ? Un Raccourci iOS peut-il l'ouvrir tout seul (en arrivant au dépôt, en branchant CarPlay, le Bluetooth ou le chargeur) ?

## Ce qui a été testé

- Le banc `spikes/iphone-bench/` (test 6 « Notifications », PR #13), installé sur l'écran d'accueil de l'iPhone 14 (iOS 18.7).
- L'abonnement push est créé sur l'iPhone puis transmis au PC par fichier. Il ne contient aucune donnée personnelle, mais il n'est jamais versionné (`*abonnement*.json` est ignoré par git).
- Envoi depuis le PC avec `spikes/push-sender/send.mjs` (bibliothèque `web-push`, clés VAPID dans le coffre DevContext), à une heure programmée, le 30/11/2026.
- L'horloge du PC avançait de 29,9 s (mesuré avec `w32tm /stripchart` contre `time.windows.com`). Les délais ci-dessous sont corrigés de ce décalage.

## Résultats

### Vérifié sur l'iPhone

| Test | Résultat | Détail |
|---|---|---|
| Push, app fermée, écran verrouillé, sans Concentration | **marche** | envoyé à 18:00:00 (heure PC), Apple répond 201, affiché sur l'écran verrouillé. Délai réel : environ 2 s |
| Push avec « Ne pas déranger » actif | **reçu mais muet** | envoyé à 18:15:00 (heure PC), Apple répond 201, reçu par l'app (le service worker l'a noté) environ 1 s plus tard. Ni son ni affichage : la notification attend dans le centre de notifications |
| Autoriser l'app dans « Ne pas déranger » | **impossible** | l'app web n'apparaît pas dans Réglages → Concentration → Ne pas déranger → Apps → Ajouter |
| Raccourcis : « Ouvrir l'app » | **impossible** | l'app web n'apparaît pas dans la liste de l'action « Ouvrir l'app ». Une automatisation (chargeur branché, exécution immédiate) ne peut donc pas l'ouvrir |
| Voix | **marche, mais peu agréable** | l'iPhone n'a qu'une voix fr-FR (Thomas, voix d'homme) ; le banc la choisit avant Amélie (fr-CA). Thierry la trouve hachée |

### Supposé, non vérifié

- Les autres modes Concentration (Conduite, Travail) se comportent sans doute comme « Ne pas déranger » : l'app web n'y est pas proposée non plus.
- Une action Raccourcis « Ouvrir les URL » vers l'adresse de l'app ouvrirait Safari, pas l'app installée. Non testé, et de toute façon pas ce qu'on veut en conduite.
- Une voix française « améliorée » téléchargée dans Réglages (Audrey, Marie) serait plus fluide. Il reste à vérifier que Safari la propose à l'app.

## Décision

1. **Web Push est retenu** pour les rappels avant une reprise de service, sur l'iPhone comme sur Android. Il arrive en 1 à 2 s, app fermée et écran verrouillé.
2. **Concentration :** l'app ne peut pas passer un mode Concentration. Au premier réglage des rappels, elle explique au chauffeur qu'un mode Concentration actif rend les rappels muets, et lui montre comment le désactiver ou le programmer hors de ses services. Le rappel ne doit jamais être le seul filet : l'heure de reprise reste affichée dans l'app.
3. **Raccourcis :** pas d'ouverture automatique de l'app web sur l'iPhone (ni CarPlay, ni Bluetooth, ni chargeur, ni arrivée au dépôt). Le chauffeur ouvre l'app lui-même, et le rappel push l'y aide (toucher la notification ouvre l'app). L'ouverture automatique arrivera avec l'app iOS native, après le MVP.
4. **Voix :** l'app laisse le chauffeur choisir sa voix parmi les voix françaises de l'appareil, et retient son choix. Par défaut : fr-BE, sinon fr-FR, sinon la première voix française (règle de l'ADR 0009). L'aide explique comment télécharger une voix améliorée.
5. **Heure du serveur :** le serveur qui enverra les rappels doit avoir une horloge synchronisée (NTP). Un décalage de 30 s comme celui du PC de test est inacceptable pour un rappel de reprise.

## Conséquences

- Plus simple : un seul mécanisme de rappel (Web Push) pour toutes les plateformes, sans app native.
- Plus difficile : un chauffeur en mode Concentration ne verra pas le rappel. C'est un risque réel : beaucoup de chauffeurs coupent les notifications en conduite. L'écran de réglage des rappels doit le dire clairement.
- Risque restant : la voix fluide dépend d'une voix téléchargée par le chauffeur. Comportement de la voix avec l'interrupteur silencieux et le Bluetooth du bus toujours pas testé (ADR 0009).
- À faire : le second essai du banc (ADR 0009 : écran caché, mode avion, voix améliorée), puis désactiver GitHub Pages. Thierry peut supprimer l'automatisation « chargeur » créée pour ce test.

## Annexe : d'où viennent les chiffres

Heures d'envoi et réponses d'Apple : sortie de `send.mjs` sur le PC. Heures de réception : écran « Dernière reçue » du banc et capture de l'écran verrouillé, envoyées par Thierry le 30/11/2026, non versionnées. Les réponses aux tests Concentration et Raccourcis sont celles de Thierry, le même soir.
