-- ADR 0014: every policy on profiles and vaults, allowed and refused.
begin;
select plan(15);

insert into auth.users (id, email, aud, role) values
  ('11111111-1111-1111-1111-111111111111', 'a@test.local', 'authenticated', 'authenticated'),
  ('22222222-2222-2222-2222-222222222222', 'b@test.local', 'authenticated', 'authenticated');

create function pg_temp.act_as(uid uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

set local role authenticated;
select pg_temp.act_as('11111111-1111-1111-1111-111111111111', 'aal1');

select lives_ok($$ insert into public.profiles (id, depot) values ('11111111-1111-1111-1111-111111111111', 'Banneux') $$, 'A creates her profile');
select throws_ok($$ insert into public.profiles (id) values ('22222222-2222-2222-2222-222222222222') $$, '42501', null, 'A cannot create B''s profile');
select throws_ok($$ update public.profiles set depot = 'Paris' $$, '23514', null, 'unknown depot refused');
select lives_ok($$ insert into public.vaults (user_id, blob) values ('11111111-1111-1111-1111-111111111111', '{"v":1,"kdf":{},"data":{}}') $$, 'A stores her vault');
select throws_ok($$ insert into public.vaults (user_id, blob) values ('22222222-2222-2222-2222-222222222222', '{"v":1,"kdf":{},"data":{}}') $$, '42501', null, 'A cannot store a vault for B');
select throws_ok($$ insert into public.vaults (user_id, blob) values ('11111111-1111-1111-1111-111111111111', '"x"') $$, '23514', null, 'a blob that is not an object is refused');

select pg_temp.act_as('22222222-2222-2222-2222-222222222222', 'aal1');
select is((select count(*) from public.vaults), 0::bigint, 'B sees no other vault');
select is((select count(*) from public.profiles), 0::bigint, 'B sees no other profile');
update public.vaults set blob = '{"v":1,"kdf":{},"data":{"x":1}}';
select pg_temp.act_as('11111111-1111-1111-1111-111111111111', 'aal1');
select is((select blob->'data' from public.vaults), '{}'::jsonb, 'B''s update touched nothing');

-- A turns on two-step sign-in: an aal1 session no longer reaches the vault.
reset role;
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
  values (gen_random_uuid(), '11111111-1111-1111-1111-111111111111', 'Copibus', 'totp', 'verified', now(), now());
set local role authenticated;
select pg_temp.act_as('11111111-1111-1111-1111-111111111111', 'aal1');
select is((select count(*) from public.vaults), 0::bigint, 'aal1 cannot read the vault once two-step is on');
select throws_ok($$ select public.delete_my_account() $$, '42501', null, 'aal1 cannot delete the account once two-step is on');
select pg_temp.act_as('11111111-1111-1111-1111-111111111111', 'aal2');
select is((select count(*) from public.vaults), 1::bigint, 'aal2 reads it');

set local role anon;
select throws_ok($$ select * from public.vaults $$, '42501', null, 'anon has no access');
select throws_ok($$ select public.delete_my_account() $$, '42501', null, 'anon cannot delete accounts');

set local role authenticated;
select pg_temp.act_as('22222222-2222-2222-2222-222222222222', 'aal1');
select public.delete_my_account();
reset role;
select is((select count(*) from auth.users where id = '22222222-2222-2222-2222-222222222222'), 0::bigint, 'B deleted her own account');

select * from finish();
rollback;
