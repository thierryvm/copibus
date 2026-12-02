# Phase 0 spike (check 11): reminders sent by local Supabase (pg_cron + Edge Function).
# Usage (PowerShell 7, from the repo root):
#   pwsh -File spikes/push-server/run.ps1 start            # supabase start with the VAPID keys
#   pwsh -File spikes/push-server/run.ps1 setup            # tables, pg_cron job, subscription
#   pwsh -File spikes/push-server/run.ps1 remind 2 "test serveur"   # reminder in 2 minutes
#   pwsh -File spikes/push-server/run.ps1 report           # timings of the last reminders
#   pwsh -File spikes/push-server/run.ps1 stop
# The VAPID keys come from the DevContext vault into this process only. "start"
# also makes a fresh random dispatch secret, gives it to the Edge Runtime and
# stores it in the local database Vault for pg_cron. Restart (stop + start)
# after changing the function code. The subscription file is read but never printed.
param(
  [Parameter(Mandatory)][ValidateSet("start", "setup", "remind", "report", "stop")] [string]$Action,
  [int]$Minutes = 2,
  [string]$Label = "test serveur",
  [string]$Subscription = (Join-Path $HOME "iCloudDrive/copibus-abonnement.json")
)
$ErrorActionPreference = "Stop"
Set-Location (Resolve-Path "$PSScriptRoot/../..")
$db = "supabase_db_copibus"

function Invoke-Sql([string]$sql) {
  $sql | docker exec -i $db psql -U postgres -d postgres -v ON_ERROR_STOP=1 -v VERBOSITY=terse -v SHOW_CONTEXT=never -q -t -A
  if ($LASTEXITCODE) { throw "psql failed" }
}

switch ($Action) {
  "start" {
    try {
      $env:COPIBUS_VAPID_PUBLIC = Get-Secret -Vault DevContext -Name "devctx/perso/copibus-vapid-public" -AsPlainText
      $env:COPIBUS_VAPID_PRIVATE = Get-Secret -Vault DevContext -Name "devctx/perso/copibus-vapid-private" -AsPlainText
      # Hex only, so it can be embedded in SQL safely.
      $env:COPIBUS_SPIKE_SECRET = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
      supabase start
      if ($LASTEXITCODE) { throw "supabase start failed" }
      Invoke-Sql @"
delete from vault.secrets where name = 'spike_push_dispatch';
select 'dispatch secret stored' from vault.create_secret('$env:COPIBUS_SPIKE_SECRET', 'spike_push_dispatch');
"@
    } finally {
      Remove-Item Env:COPIBUS_VAPID_PUBLIC, Env:COPIBUS_VAPID_PRIVATE, Env:COPIBUS_SPIKE_SECRET -ErrorAction SilentlyContinue
    }
  }
  "setup" {
    Get-Content -Raw "$PSScriptRoot/setup.sql" | docker exec -i $db psql -U postgres -d postgres -v ON_ERROR_STOP=1 -v VERBOSITY=terse -v SHOW_CONTEXT=never -q
    if ($LASTEXITCODE) { throw "setup failed" }
    $s = Get-Content -Raw $Subscription | ConvertFrom-Json
    # Strict shapes so the values can be embedded in SQL safely.
    if ($s.endpoint -notmatch '^https://[a-z0-9.-]*push\.apple\.com/[A-Za-z0-9_\-/=.]+$' -or
        $s.keys.p256dh -notmatch '^[A-Za-z0-9_-]+={0,2}$' -or
        $s.keys.auth -notmatch '^[A-Za-z0-9_-]+={0,2}$') {
      throw "not an Apple push subscription"
    }
    Invoke-Sql @"
insert into spike_push.subscription (endpoint, p256dh, auth)
values ('$($s.endpoint)', '$($s.keys.p256dh)', '$($s.keys.auth)')
on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth;
select 'subscriptions: ' || count(*) from spike_push.subscription;
"@
  }
  "remind" {
    if ($Label -notmatch '^[A-Za-z0-9 -]{1,40}$') { throw "label: 40 chars max, letters, digits, spaces, dashes" }
    Invoke-Sql @"
insert into spike_push.reminder (subscription_id, label, fire_at)
select max(id), '$Label', date_trunc('minute', now()) + interval '$Minutes minutes' from spike_push.subscription
returning 'reminder ' || id || ' due at ' || to_char(fire_at at time zone 'Europe/Brussels', 'HH24:MI:SS');
"@
  }
  "report" {
    Invoke-Sql @"
select id, label, push_status,
  to_char(fire_at at time zone 'Europe/Brussels', 'HH24:MI:SS') as due,
  round(extract(epoch from picked_at - fire_at)::numeric, 2) as cron_lag_s,
  round(extract(epoch from received_at - picked_at)::numeric, 2) as to_function_s,
  round(extract(epoch from answered_at - send_at)::numeric, 2) as push_rtt_s,
  round(extract(epoch from answered_at - fire_at)::numeric, 2) as total_s,
  push_date
from spike_push.reminder order by id desc limit 10;
select 'db clock now (UTC): ' || to_char(clock_timestamp() at time zone 'UTC', 'HH24:MI:SS.MS');
"@
  }
  "stop" { supabase stop }
}
