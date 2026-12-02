-- Phase 0 spike (check 11): reminders sent by pg_cron + an Edge Function.
-- Local Supabase only. Run with run.ps1 setup (see README.md).
create extension if not exists pg_cron;
create extension if not exists pg_net;

create schema if not exists spike_push;

create table if not exists spike_push.subscription (
  id bigint generated always as identity primary key,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

create table if not exists spike_push.reminder (
  id bigint generated always as identity primary key,
  subscription_id bigint not null references spike_push.subscription(id) on delete cascade,
  label text not null check (label ~ '^[A-Za-z0-9 -]{1,40}$'),
  fire_at timestamptz not null,
  picked_at timestamptz,      -- pg_cron job picked it
  request_id bigint,          -- pg_net request
  received_at timestamptz,    -- Edge Function received the call
  send_at timestamptz,        -- push request started
  answered_at timestamptz,    -- push service answered
  push_status int,
  push_date text,             -- push service Date header (clock check)
  sent_at timestamptz
);
alter table spike_push.reminder add column if not exists claimed_at timestamptz; -- function claimed it

-- Spike tables: no client access. RLS on, no policy; the function uses the
-- service role.
alter table spike_push.subscription enable row level security;
alter table spike_push.reminder enable row level security;
revoke all on schema spike_push from anon, authenticated;
revoke all on all tables in schema spike_push from anon, authenticated;
-- The function reads and updates through the API with the service role.
grant usage on schema spike_push to service_role;
grant select on spike_push.subscription to service_role;
grant select, update on spike_push.reminder to service_role;

-- Atomic claim: marks the reminder as taken and returns what the push needs,
-- or nothing if it was already claimed or sent. Runs as the caller.
create or replace function spike_push.claim_reminder(p_id bigint)
returns table (label text, endpoint text, p256dh text, auth text)
language sql security invoker set search_path = '' as $$
  with c as (
    update spike_push.reminder r
      set claimed_at = clock_timestamp()
      where r.id = p_id and r.sent_at is null and r.claimed_at is null
      returning r.label, r.subscription_id
  )
  select c.label, s.endpoint, s.p256dh, s.auth
  from c join spike_push.subscription s on s.id = c.subscription_id;
$$;
revoke execute on function spike_push.claim_reminder(bigint) from public, anon, authenticated;
grant execute on function spike_push.claim_reminder(bigint) to service_role;

-- Picks due reminders and calls the function, one HTTP call each. The shared
-- secret comes from the local Vault (written by run.ps1 start). Only pg_cron
-- (as postgres) calls it.
create or replace function spike_push.dispatch_due() returns int
language plpgsql security invoker set search_path = '' as $$
declare
  r record;
  n int := 0;
  v_secret text;
begin
  select decrypted_secret into v_secret
    from vault.decrypted_secrets where name = 'spike_push_dispatch';
  if v_secret is null then
    raise warning 'spike_push: dispatch secret missing, run run.ps1 start';
    return 0;
  end if;
  for r in
    select id from spike_push.reminder
    where sent_at is null and picked_at is null and fire_at <= now()
    order by fire_at
    limit 50
    for update skip locked
  loop
    update spike_push.reminder
      set picked_at = clock_timestamp(),
          request_id = net.http_post(
            url := 'http://supabase_kong_copibus:8000/functions/v1/spike-push',
            body := jsonb_build_object('reminder_id', r.id),
            headers := jsonb_build_object(
              'content-type', 'application/json',
              'x-spike-secret', v_secret),
            timeout_milliseconds := 10000)
      where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function spike_push.dispatch_due() from public, anon, authenticated, service_role;

-- Every 10 seconds (pg_cron >= 1.5 accepts second intervals).
select cron.unschedule('spike-push-dispatch')
  where exists (select 1 from cron.job where jobname = 'spike-push-dispatch');
select cron.schedule('spike-push-dispatch', '10 seconds', 'select spike_push.dispatch_due()');
