# push-server — phase 0 spike (check 11)

Reminders sent by the local Supabase: a `pg_cron` job (every 10 s) calls the
`spike-push` Edge Function through `pg_net`; the function sends the Web Push
to Apple and writes the timings back. Results: `docs/adr/0012-envoi-push-serveur.md`.

**Local only.** The function runs with `verify_jwt = false`; never deploy it as is.
Two guards make up for it: the function refuses to run outside the local stack,
and it requires an `x-spike-secret` header. `run.ps1 start` makes a fresh random
secret each time, gives it to the edge runtime and stores it in the local
database Vault, where `dispatch_due()` reads it.

```powershell
pwsh -File spikes/push-server/run.ps1 start      # supabase start, VAPID keys from the DevContext vault
pwsh -File spikes/push-server/run.ps1 setup      # schema, cron job, subscription (file never printed)
pwsh -File spikes/push-server/run.ps1 remind -Minutes 2 -Label "test"
pwsh -File spikes/push-server/run.ps1 report     # cron lag, push round trip
pwsh -File spikes/push-server/run.ps1 stop
```

The subscription file defaults to `~/iCloudDrive/copibus-abonnement.json`, outside
the repository; it is never printed. After changing `function/index.ts`, run
`stop` then `start`: the local edge runtime keeps the old code, and a plain
`supabase start` would leave it without the dispatch secret.
