-- ADR 0018: end-to-end encrypted backup of the driver's settings, services, planning and hours.
-- Same rules as the vault: one opaque blob per user, sealed on the phone (AES-GCM 256, key wrapped by
-- the vault's data key); the server never sees a setting, a voice code or a planning in clear.

create table public.backups (
  user_id uuid primary key references auth.users (id) on delete cascade,
  blob jsonb not null check (
    jsonb_typeof(blob) = 'object'
    and blob ? 'v' and blob ? 'wrapped' and blob ? 'data'
    and pg_column_size(blob) <= 3145728
  ),
  updated_at timestamptz not null default now()
);

alter table public.backups enable row level security;

revoke all on public.backups from anon, authenticated;
grant select, insert, update, delete on public.backups to authenticated;

create policy "backups: own row" on public.backups
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Same second-step rule as the vault: a stolen password alone does not reach the encrypted blob.
create policy "backups: second step when enrolled" on public.backups
  as restrictive for all to authenticated
  using ((select public.second_step_satisfied()))
  with check ((select public.second_step_satisfied()));

create trigger backups_touch before update on public.backups
  for each row execute function public.touch_updated_at();
