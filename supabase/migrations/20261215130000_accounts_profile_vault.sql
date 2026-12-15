-- ADR 0014: driver accounts, profile and end-to-end encrypted vault.
-- The server never sees a vault secret: it stores one opaque blob per user,
-- encrypted on the phone (AES-GCM 256, key wrapped by the vault passphrase and
-- by a recovery code). RLS: each user reaches only their own rows.

-- Profile: what the app needs to know about the driver, nothing sensitive.
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (display_name is null or char_length(display_name) between 1 and 60),
  depot text check (depot is null or depot in ('Banneux', 'Sprimont', 'Comblain', 'Flemalle')),
  privacy_accepted_at timestamptz,
  privacy_version text check (privacy_version is null or char_length(privacy_version) <= 20),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Vault: one encrypted blob per user. Shape checked loosely here; the phone checks it fully.
create table public.vaults (
  user_id uuid primary key references auth.users (id) on delete cascade,
  blob jsonb not null check (
    jsonb_typeof(blob) = 'object'
    and blob ? 'v' and blob ? 'kdf' and blob ? 'data'
    and pg_column_size(blob) <= 65536
  ),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.vaults enable row level security;

-- The cloud project does not expose new tables automatically (PRD D11): grant only what the app uses.
revoke all on public.profiles, public.vaults from anon, authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.vaults to authenticated;

create policy "profiles: own row" on public.profiles
  for all to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

create policy "vaults: own row" on public.vaults
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Once a driver has turned on two-step sign-in, their vault needs a session that passed it (aal2):
-- a stolen password alone does not even reach the encrypted blob. The factor table is not readable
-- by signed-in users, so a definer function answers the one question the policy needs.
create function public.second_step_satisfied() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
    or not exists (
      select 1 from auth.mfa_factors f
      where f.user_id = auth.uid() and f.status = 'verified'
    );
$$;

revoke all on function public.second_step_satisfied() from public, anon;
grant execute on function public.second_step_satisfied() to authenticated;

create policy "vaults: second step when enrolled" on public.vaults
  as restrictive for all to authenticated
  using ((select public.second_step_satisfied()))
  with check ((select public.second_step_satisfied()));

create function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();
create trigger vaults_touch before update on public.vaults
  for each row execute function public.touch_updated_at();

-- Self-service deletion (PRD M0 criterion 8, GDPR art. 17): removes the auth user, and with it
-- the profile, the vault, the passkeys and the second-step factors (cascades).
create function public.delete_my_account() returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  delete from auth.users where id = me;
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
revoke all on function public.touch_updated_at() from public, anon, authenticated;
