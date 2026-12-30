-- pgTAP RLS & State Machine test suite for FEAT-004 (`004-route-planning-proxies`)
begin;
select plan(16);

-- Setup deterministic users & group
insert into auth.users (id, email)
values
  ('10000000-0000-4000-8000-000000000001', 'leader@packride.test'),
  ('10000000-0000-4000-8000-000000000002', 'member@packride.test'),
  ('10000000-0000-4000-8000-000000000003', 'copilot@packride.test'),
  ('10000000-0000-4000-8000-000000000004', 'outsider@packride.test')
on conflict (id) do nothing;

insert into public.profiles (id, display_name, is_anonymous)
values
  ('10000000-0000-4000-8000-000000000001', 'Leader', false),
  ('10000000-0000-4000-8000-000000000002', 'Member', false),
  ('10000000-0000-4000-8000-000000000003', 'Copilot', false),
  ('10000000-0000-4000-8000-000000000004', 'Outsider', false)
on conflict (id) do nothing;

insert into public.groups (id, name, status, created_by, leader_id)
values (
  '20000000-0000-4000-8000-000000000001',
  'Ruta Sierra',
  'planning',
  '10000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001'
)
on conflict (id) do nothing;

insert into public.group_members (
  id, group_id, user_id, display_name, role, claim_status, is_copilot, marker_color
)
values
  ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Leader', 'leader', 'claimed', false, '#E53935'),
  ('30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'Member', 'member', 'claimed', false, '#1E88E5'),
  ('30000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'Copilot', 'member', 'claimed', true, '#43A047')
on conflict (id) do nothing;

-- Helper: act as authenticated user
select set_config('role', 'authenticated', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

-- 1. Leader can insert a planning route
select lives_ok(
  $$insert into public.group_routes (
    id, group_id, status, origin, destination, polyline, distance_m, eta_sec, updated_by
  ) values (
    '40000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001',
    'planning',
    '{"lat":36.54,"lng":-4.62,"label":"Fuengirola"}'::jsonb,
    '{"lat":36.72,"lng":-4.42,"label":"Málaga"}'::jsonb,
    'encoded_poly6',
    32400,
    1920,
    '10000000-0000-4000-8000-000000000001'
  )$$,
  'Leader can insert planning route'
);

-- 2. Default exclusions are false
select is(
  (select options from public.group_routes where id = '40000000-0000-4000-8000-000000000001'),
  '{"avoid_tolls":false,"avoid_highways":false,"avoid_expressways":false}'::jsonb,
  'Default route options have all exclusions false'
);

-- 3. Duplicate active route per group rejected with INVALID_ROUTE_TRANSITION
select throws_like(
  $$insert into public.group_routes (
    group_id, status, origin, destination, polyline, distance_m, eta_sec, updated_by
  ) values (
    '20000000-0000-4000-8000-000000000001',
    'planning',
    '{"lat":36.54,"lng":-4.62,"label":"A"}'::jsonb,
    '{"lat":36.72,"lng":-4.42,"label":"B"}'::jsonb,
    'poly2',
    1000,
    60,
    '10000000-0000-4000-8000-000000000001'
  )$$,
  '%INVALID_ROUTE_TRANSITION%',
  'Second active planning route in same group is rejected'
);

-- 4. Direct PATCH planning -> driving rejected without RPC
select throws_like(
  $$update public.group_routes
    set status = 'driving'
    where id = '40000000-0000-4000-8000-000000000001'$$,
  '%INVALID_ROUTE_TRANSITION%',
  'Direct UPDATE from planning to driving is rejected'
);

-- 5. Leader can update planning route fields
select lives_ok(
  $$update public.group_routes
    set distance_m = 33000
    where id = '40000000-0000-4000-8000-000000000001'$$,
  'Leader can update planning route distance'
);

-- Switch to Member
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}', true);

-- 6. Member can SELECT group route
select is(
  (select count(*)::int from public.group_routes where group_id = '20000000-0000-4000-8000-000000000001'),
  1,
  'Member can read group route'
);

-- 7. Member cannot INSERT group route
select throws_ok(
  $$insert into public.group_routes (
    group_id, status, origin, destination, polyline, distance_m, eta_sec, updated_by
  ) values (
    '20000000-0000-4000-8000-000000000001',
    'planning',
    '{"lat":36.54,"lng":-4.62,"label":"A"}'::jsonb,
    '{"lat":36.72,"lng":-4.42,"label":"B"}'::jsonb,
    'poly',
    1000,
    60,
    '10000000-0000-4000-8000-000000000002'
  )$$,
  '42501',
  null,
  'Member INSERT denied by RLS'
);

-- 8. Member UPDATE affects 0 rows under RLS
with updated as (
  update public.group_routes
  set distance_m = 999
  where id = '40000000-0000-4000-8000-000000000001'
  returning id
)
select is((select count(*)::int from updated), 0, 'Member UPDATE affects 0 rows');

-- 9. Member calling start_group_route throws FORBIDDEN_NOT_LEADER
select throws_like(
  $$select public.start_group_route('40000000-0000-4000-8000-000000000001')$$,
  '%FORBIDDEN_NOT_LEADER%',
  'Member cannot call start_group_route'
);

-- Switch to Copilot
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated"}', true);

-- 10. Copilot calling start_group_route throws FORBIDDEN_NOT_LEADER
select throws_like(
  $$select public.start_group_route('40000000-0000-4000-8000-000000000001')$$,
  '%FORBIDDEN_NOT_LEADER%',
  'Copilot cannot call start_group_route'
);

-- Switch to Outsider
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000004","role":"authenticated"}', true);

-- 11. Outsider cannot SELECT group route
select is(
  (select count(*)::int from public.group_routes where group_id = '20000000-0000-4000-8000-000000000001'),
  0,
  'Outsider cannot read group routes'
);

-- 12. Authenticated users have zero access to proxy_cache
select is(
  (select count(*)::int from public.proxy_cache),
  0,
  'proxy_cache is unreadable by authenticated role'
);

-- 13. Authenticated users have zero access to proxy_rate_limits
select is(
  (select count(*)::int from public.proxy_rate_limits),
  0,
  'proxy_rate_limits is unreadable by authenticated role'
);

-- Switch back to Leader to start trip
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

-- 14. Leader starts route atomically via start_group_route
select is(
  (select public.start_group_route('40000000-0000-4000-8000-000000000001')->>'status'),
  'driving',
  'start_group_route transitions route to driving'
);

-- 15. Reverting driving -> planning is rejected
select throws_like(
  $$update public.group_routes
    set status = 'planning'
    where id = '40000000-0000-4000-8000-000000000001'$$,
  '%INVALID_ROUTE_TRANSITION%',
  'Cannot revert driving route to planning'
);

-- 16. Calling start_group_route twice is rejected with INVALID_ROUTE_TRANSITION
select throws_like(
  $$select public.start_group_route('40000000-0000-4000-8000-000000000001')$$,
  '%INVALID_ROUTE_TRANSITION%',
  'Cannot start an already driving route'
);

select * from finish();
rollback;
