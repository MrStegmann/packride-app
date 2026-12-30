begin;
select plan(14);

-- Synthetic test UUIDs (CONST-SEC-004: zero real PII)
-- User A: 11111111-1111-4111-8111-111111111111
-- User B: 22222222-2222-4222-8222-222222222222

insert into auth.users (id, instance_id, aud, role, is_anonymous, created_at, updated_at)
values
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', true, now(), now()),
  ('22222222-2222-4222-8222-222222222222', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', false, now(), now());

-- 1-2. Trigger automatically created profiles for both users
select is(
  (select count(*)::int from public.profiles where id in (
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222'
  )),
  2,
  'Trigger handle_new_auth_user creates profiles automatically'
);

select is(
  (select is_anonymous from public.profiles where id = '11111111-1111-4111-8111-111111111111'),
  true,
  'Anonymous flag propagated from auth.users to public.profiles'
);

-- Seed vehicles and trip_logs as service/superuser
insert into public.vehicles (
  id, owner_id, is_active, source, model_name, fuel_type,
  tank_capacity_l, avg_consumption_l_100km, initial_fuel_pct
) values (
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  '11111111-1111-4111-8111-111111111111',
  true, 'catalog', 'Yamaha MT-07', 'gasolina_95', 14.0, 4.2, 80.0
), (
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
  '22222222-2222-4222-8222-222222222222',
  true, 'manual', 'Honda CB500X', 'gasolina_95', 17.5, 3.6, 65.0
);

insert into public.trip_logs (id, user_id, display_name, title)
values (
  'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
  '11111111-1111-4111-8111-111111111111',
  'Rider A', 'Ruta Sierra'
), (
  'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
  '22222222-2222-4222-8222-222222222222',
  'Rider B', 'Ruta Costa'
);

-- 3. Partial unique index prevents two active vehicles for the same owner
select throws_ok(
  $$
    insert into public.vehicles (
      id, owner_id, is_active, source, model_name, fuel_type,
      tank_capacity_l, avg_consumption_l_100km, initial_fuel_pct
    ) values (
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
      '11111111-1111-4111-8111-111111111111',
      true, 'manual', 'Second Active Bike', 'gasolina_95', 15.0, 4.5, 100.0
    );
  $$,
  '23505',
  null,
  'Cannot insert two active vehicles for the same owner'
);

-- 4. Inactive second vehicle is allowed for the same owner
select lives_ok(
  $$
    insert into public.vehicles (
      id, owner_id, is_active, source, model_name, fuel_type,
      tank_capacity_l, avg_consumption_l_100km, initial_fuel_pct
    ) values (
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
      '11111111-1111-4111-8111-111111111111',
      false, 'manual', 'Garage Bike', 'gasolina_98', 12.0, 5.0, 50.0
    );
  $$,
  'Inactive second vehicle is allowed for the same owner'
);

-- Switch to authenticated User A and verify RLS isolation / IDOR denial
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);

-- 5. User A only sees own profile
select is(
  (select count(*)::int from public.profiles),
  1,
  'User A only sees their own profile'
);

-- 6. User A cannot see User B vehicle
select is(
  (select count(*)::int from public.vehicles where owner_id = '22222222-2222-4222-8222-222222222222'),
  0,
  'IDOR blocked: User A cannot read User B vehicles'
);

-- 7. User A cannot insert a vehicle owned by User B
select throws_ok(
  $$
    insert into public.vehicles (
      id, owner_id, is_active, source, model_name, fuel_type,
      tank_capacity_l, avg_consumption_l_100km, initial_fuel_pct
    ) values (
      'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
      '22222222-2222-4222-8222-222222222222',
      false, 'manual', 'Spoofed Bike', 'gasolina_95', 10.0, 4.0, 50.0
    );
  $$,
  '42501',
  null,
  'IDOR blocked: User A cannot insert vehicle for User B'
);

-- 8. User A only sees own trip_logs
select is(
  (select count(*)::int from public.trip_logs),
  1,
  'User A only sees their own trip_logs'
);

-- 8b. User A can delete their own trip_log
insert into public.trip_logs (id, user_id, display_name, title)
values (
  'cccccccc-cccc-4ccc-8ccc-ccccccccccc2',
  '11111111-1111-4111-8111-111111111111',
  'Rider A', 'Ruta Borrable'
);
delete from public.trip_logs where id = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2';
select is(
  (select count(*)::int from public.trip_logs where id = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2'),
  0,
  'User A can delete their own trip_log'
);

-- Attempt cross-user delete (verified after reset role)
delete from public.trip_logs where id = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1';

-- 9. User A cannot access account_deletion_requests
select is(
  (select count(*)::int from public.account_deletion_requests),
  0,
  'authenticated role cannot read account_deletion_requests'
);

-- Restore superuser to verify delete cascades, IDOR delete denial & SET NULL
reset role;

-- 9b. User B trip_log survived User A delete attempt
select is(
  (select count(*)::int from public.trip_logs where id = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1'),
  1,
  'IDOR blocked: User A cannot delete User B trip_log'
);

delete from auth.users where id = '11111111-1111-4111-8111-111111111111';

-- 10. Profile deleted via cascade
select is(
  (select count(*)::int from public.profiles where id = '11111111-1111-4111-8111-111111111111'),
  0,
  'ON DELETE CASCADE removes profile when auth user is deleted'
);

-- 11. Vehicles deleted via cascade
select is(
  (select count(*)::int from public.vehicles where owner_id = '11111111-1111-4111-8111-111111111111'),
  0,
  'ON DELETE CASCADE removes vehicles when profile is deleted'
);

-- 12. trip_logs.user_id set to NULL
select is(
  (select user_id from public.trip_logs where id = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1'),
  null::uuid,
  'ON DELETE SET NULL nulls trip_logs.user_id when profile is deleted'
);

select * from finish();
rollback;
