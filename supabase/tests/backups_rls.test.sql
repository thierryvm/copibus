-- ADR 0018: the encrypted backup table, allowed and refused.
begin;
select plan(10);

insert into auth.users (id, email, aud, role) values
  ('11111111-1111-1111-1111-111111111111', 'a@test.local', 'authenticated', 'authenticated'),
  ('22222222-2222-2222-2222-222222222222', 'b@test.local', 'authenticated', 'authenticated');

create function pg_temp.act_as(uid uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

set local role authenticated;
select pg_temp.act_as('11111111-1111-1111-1111-111111111111', 'aal1');

select lives_ok($$ insert into public.backups (user_id, blob) values ('11111111-1111-1111-1111-111111111111', '{"v":1,"wrapped":{},"data":{}}') $$, 'A stores her backup');
select throws_ok($$ insert into public.backups (user_id, blob) values ('22222222-2222-2222-2222-222222222222', '{"v":1,"wrapped":{},"data":{}}') $$, '42501', null, 'A cannot store a backup for B');
select throws_ok($$ insert into public.backups (user_id, blob) values ('11111111-1111-1111-1111-111111111111', '{"v":1,"wrapped":{},"data":{}}') $$, '23505', null, 'a second row for A is a conflict');
select lives_ok($$ delete from public.backups $$, 'A can delete her backup');
select lives_ok($$ insert into public.backups (user_id, blob) values ('11111111-1111-1111-1111-111111111111', '{"v":1,"wrapped":{},"data":{"x":1}}') $$, 'A stores it again');
select throws_ok($$ insert into public.backups (user_id, blob) values ('11111111-1111-1111-1111-111111111111', '"x"') $$, '23514', null, 'a blob that is not an object is refused');

select pg_temp.act_as('22222222-2222-2222-2222-222222222222', 'aal1');
select is((select count(*) from public.backups), 0::bigint, 'B sees no other backup');

-- A turns on two-step sign-in: an aal1 session no longer reaches the backup.
reset role;
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
  values (gen_random_uuid(), '11111111-1111-1111-1111-111111111111', 'Copibus', 'totp', 'verified', now(), now());
set local role authenticated;
select pg_temp.act_as('11111111-1111-1111-1111-111111111111', 'aal1');
select is((select count(*) from public.backups), 0::bigint, 'aal1 cannot read the backup once two-step is on');
select pg_temp.act_as('11111111-1111-1111-1111-111111111111', 'aal2');
select is((select count(*) from public.backups), 1::bigint, 'aal2 reads it');

set local role anon;
select throws_ok($$ select * from public.backups $$, '42501', null, 'anon has no access');

select * from finish();
rollback;
