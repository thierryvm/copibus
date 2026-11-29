# Sonde : envoi de notifications Web Push (vérification 11)

Envoie une notification Web Push au banc iPhone (test 6), tout de suite ou à une
heure donnée, depuis le PC. Aucun service hébergé : le message part directement de
ce script vers le service push d'Apple (seul hôte accepté).

- Dépendance : `web-push` figé à 3.6.7 exactement (la 4.0.0 n'avait que trois
  semaines quand cette sonde a été écrite).
- Clés VAPID : générées en local avec le module crypto de Node. La clé privée vit
  seulement dans le coffre DevContext (`devctx/perso/copibus-vapid-private`) et
  arrive au script par la variable d'environnement `COPIBUS_VAPID_PRIVATE`. Elle
  n'est jamais affichée ni écrite sur le disque. La clé publique est dans
  `../iphone-bench/app.js`.
- Le fichier d'abonnement (exporté depuis le banc) permet d'envoyer des
  notifications au téléphone : le garder hors du dépôt (`*abonnement*.json` est
  ignoré par git).

## Lancer (PowerShell)

```powershell
cd spikes/push-sender; npm ci
$env:COPIBUS_VAPID_PUBLIC  = Get-Secret -Vault DevContext -Name devctx/perso/copibus-vapid-public -AsPlainText
$env:COPIBUS_VAPID_PRIVATE = Get-Secret -Vault DevContext -Name devctx/perso/copibus-vapid-private -AsPlainText
try { node send.mjs "$HOME\iCloudDrive\copibus-abonnement.json" +5 "concentration on" }
finally { Remove-Item Env:COPIBUS_VAPID_PRIVATE -ErrorAction SilentlyContinue }
```

Le `finally` efface la clé privée de la session même si l'envoi est interrompu
(Ctrl+C) ou échoue.

Le deuxième argument est `HH:MM` (00:00 à 23:59) ou `+minutes` (vide : envoi
immédiat). Le troisième est une courte étiquette qui décrit la condition du test,
affichée dans la notification et dans le résultat du banc : 40 caractères au plus,
lettres, chiffres, espaces et tirets seulement, jamais de donnée personnelle.

Le délai affiché par le banc compare l'horloge du PC (envoi) à celle de l'iPhone
(réception) : il est approximatif, et « horloges décalées » s'affiche s'il est
négatif.

Résultat et décision : `docs/adr/0010-...` (écrit après le test sur l'iPhone).
