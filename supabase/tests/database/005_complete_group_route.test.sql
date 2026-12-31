-- pgTAP test for complete_group_route RPC (early trip stop by leader)
begin;
select plan(4);

insert into auth.users (id, email)
values
  ('10000000-0000-4000-8000-000000000011', 'leader-stop@packride.test'),
  ('10000000-0000-4000-8000-000000000012', 'member-stop@packride.test')
on conflict (id) do nothing;

insert into public.profiles (id, display_name, is_anonymous)
values
  ('10000000-0000-4000-8000-000000000011', 'Leader', false),
  ('10000000-0000-4000-8000-000000000012', 'Member', false)
on conflict (id) do nothing;

insert into public.groups (id, name, status, created_by, leader_id)
values (
  '20000000-0000-4000-8000-000000000011',
  'Ruta Flexible',
  'planning',
  '10000000-0000-4000-8000-000000000011',
  '10000000-0000-4000-8000-000000000011'
)
on conflict (id) do nothing;

insert into public.group_members (
  id, group_id, user_id, display_name, role, claim_status, is_copilot, marker_color
)
values
  ('30000000-0000-4000-8000-000000000011', '20000000-0000-4000-8000-000000000011', '10000000-0000-4000-8000-000000000011', 'Leader', 'leader', 'claimed', false, '#E53935'),
  ('30000000-0000-4000-8000-000000000012', '20000000-0000-4000-8000-000000000011', '10000000-0000-4000-8000-000000000012', 'Member', 'member', 'claimed', false, '#1E88E5')
on conflict (id) do nothing;

select set_config('role', 'authenticated', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000011","role":"authenticated"}', true);

insert into public.group_routes (
  id, group_id, status, origin, destination, polyline, distance_m, eta_sec, updated_by
) values (
  '40000000-0000-4000-8000-000000000011',
  '20000000-0000-4000-8000-000000000011',
  'planning',
  '{"lat":36.54,"lng":-4.62,"label":"Fuengirola"}'::jsonb,
  '{"lat":36.72,"lng":-4.42,"label":"Málaga"}'::jsonb,
  'encoded_poly6',
  32400,
  1920,
  '10000000-0000-4000-8000-000000000011'
);

select public.start_group_route('40000000-0000-4000-8000-000000000011');

-- 1. Leader can update destination while route is driving
select lives_ok(
  $$update public.group_routes
    set destination = '{"lat":36.51,"lng":-4.88,"label":"Marbella"}'::jsonb,
        distance_m = 45000
    where id = '40000000-0000-4000-8000-000000000011'$$,
  'Leader can modify destination while route is driving'
);

-- 2. Member cannot call complete_group_route
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000012","role":"authenticated"}', true);
select throws_like(
  $$select public.complete_group_route('40000000-0000-4000-8000-000000000011')$$,
  '%FORBIDDEN_NOT_LEADER%',
  'Member cannot stop the group trip'
);

-- 3. Leader completes driving route early via complete_group_route
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000011","role":"authenticated"}', true);
select is(
  (select public.complete_group_route('40000000-0000-4000-8000-000000000011')->>'status'),
  'completed',
  'complete_group_route transitions driving route to completed'
);

-- 4. Group status reverts back to planning
select is(
  (select status from public.groups where id = '20000000-0000-4000-8000-000000000011'),
  'planning',
  'Group status returns to planning after stopping the trip'
);

select * from finish();
rollback;
