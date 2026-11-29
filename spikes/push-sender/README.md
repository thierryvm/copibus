# Spike: Web Push sender (check 11)

Sends one Web Push message to the iPhone bench (test 6), now or at a set time,
from the PC. No hosted service: the message goes straight from this script to
Apple's push service.

- Dependency: `web-push` pinned to exactly 3.6.7 (4.0.0 was only three weeks old
  when this spike was written).
- VAPID keys: generated locally with Node's built-in crypto. The private key lives
  only in the DevContext vault (`devctx/perso/copibus-vapid-private`) and reaches
  the script as the `COPIBUS_VAPID_PRIVATE` environment variable. It is never
  printed or written to disk. The public key is in `../iphone-bench/app.js`.
- The subscription file (exported from the bench) is a capability to notify the
  phone: keep it outside the repository.

## Run (PowerShell)

```powershell
cd spikes/push-sender; npm ci
$env:COPIBUS_VAPID_PUBLIC  = Get-Secret -Vault DevContext -Name devctx/perso/copibus-vapid-public -AsPlainText
$env:COPIBUS_VAPID_PRIVATE = Get-Secret -Vault DevContext -Name devctx/perso/copibus-vapid-private -AsPlainText
node send.mjs "$HOME\iCloudDrive\copibus-abonnement.json" +5 "concentration on"
Remove-Item Env:COPIBUS_VAPID_PRIVATE
```

The second argument is `HH:MM` or `+minutes` (empty sends now); the third is a
short label shown in the notification and in the bench result.

Result and decision: `docs/adr/0010-...` (written after the iPhone test).
