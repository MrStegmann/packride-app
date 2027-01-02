-- pgTAP test suite for FEAT-008: Stop Consensus & Atomic Voting
-- Covers: RLS isolation, exact integer quorum (>= 75%), non-dictatorial Leader arbitration,
--         copilot exclusion, unclaimed exclusion, 60s cooldown, single pending per route,
--         category Q-01 expiration, lazy expiration, terminal-state immutability,
--         atomic waypoint ordering by exit_s_m, and recalc_status updates.
begin;
select plan(29);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
insert into auth.users (id, email)
values
  ('11000000-0000-4000-8000-000000000001', 'leader-c@packride.test'),
  ('11000000-0000-4000-8000-000000000002', 'driver2-c@packride.test'),
  ('11000000-0000-4000-8000-000000000003', 'driver3-c@packride.test'),
  ('11000000-0000-4000-8000-000000000004', 'driver4-c@packride.test'),
  ('11000000-0000-4000-8000-000000000005', 'copilot-c@packride.test'),
  ('11000000-0000-4000-8000-000000000006', 'outsider-c@packride.test')
on conflict (id) do nothing;

insert into public.profiles (id, display_name, is_anonymous)
values
  ('11000000-0000-4000-8000-000000000001', 'Leader', false),
  ('11000000-0000-4000-8000-000000000002', 'Driver2', false),
  ('11000000-0000-4000-8000-000000000003', 'Driver3', false),
  ('11000000-0000-4000-8000-000000000004', 'Driver4', false),
  ('11000000-0000-4000-8000-000000000005', 'Copilot', false),
  ('11000000-0000-4000-8000-000000000006', 'Outsider', false)
on conflict (id) do nothing;

insert into public.groups (id, name, status, created_by, leader_id)
values (
  '22000000-0000-4000-8000-000000000001',
  'Consenso Test',
  'planning',
  '11000000-0000-4000-8000-000000000001',
  '11000000-0000-4000-8000-000000000001'
)
on conflict (id) do nothing;

-- 4 claimed drivers + 1 unclaimed seat + 1 claimed copilot -> eligible_voters_count = 4
insert into public.group_members (
  id, group_id, user_id, display_name, role, claim_status, is_copilot, marker_color
)
values
  ('33000000-0000-4000-8000-000000000001', '22000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000001', 'Leader', 'leader', 'claimed', false, '#E53935'),
  ('33000000-0000-4000-8000-000000000002', '22000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000002', 'Driver2', 'member', 'claimed', false, '#1E88E5'),
  ('33000000-0000-4000-8000-000000000003', '22000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000003', 'Driver3', 'member', 'claimed', false, '#43A047'),
  ('33000000-0000-4000-8000-000000000004', '22000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000004', 'Driver4', 'member', 'claimed', false, '#FB8C00'),
  ('33000000-0000-4000-8000-000000000005', '22000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000005', 'Copilot', 'member', 'claimed', true, '#8E24AA'),
  ('33000000-0000-4000-8000-000000000006', '22000000-0000-4000-8000-000000000001', null, 'Ghost', 'member', 'unclaimed', false, '#00ACC1')
on conflict (id) do nothing;

insert into public.group_routes (
  id, group_id, status, origin, destination, waypoints, polyline, distance_m, eta_sec, updated_by
) values (
  '44000000-0000-4000-8000-000000000001',
  '22000000-0000-4000-8000-000000000001',
  'planning',
  '{"lat":36.54,"lng":-4.62,"label":"Origin"}'::jsonb,
  '{"lat":36.72,"lng":-4.42,"label":"Destination"}'::jsonb,
  '[{"id":"osm:existing/1","order":1,"lat":36.65,"lng":-4.48,"label":"Existing 20km","category":"rest_area","exit_s_m":20000}]'::jsonb,
  'initial_poly',
  32400,
  1920,
  '11000000-0000-4000-8000-000000000001'
);

-- ---------------------------------------------------------------------------
-- 1. Copilot can propose; eligible_voters_count = 4 (excludes copilot & unclaimed)
-- ---------------------------------------------------------------------------
select is(
  ((select public.create_stop_proposal(
    '22000000-0000-4000-8000-000000000001',
    '44000000-0000-4000-8000-000000000001',
    '11000000-0000-4000-8000-000000000005', -- copilot
    '55000000-0000-4000-8000-000000000001',
    'fuel',
    'osm:node/fuel-1',
    'Repsol KM 10',
    36.60,
    -4.53,
    10000,
    400,
    60
  ))->'proposal'->>'eligible_voters_count')::integer,
  4,
  'Eligible voter snapshot excludes copilot and unclaimed seats'
);

-- 2. Idempotency-Key replay returns replayed = true
select is(
  ((select public.create_stop_proposal(
    '22000000-0000-4000-8000-000000000001',
    '44000000-0000-4000-8000-000000000001',
    '11000000-0000-4000-8000-000000000005',
    '55000000-0000-4000-8000-000000000001',
    'fuel',
    'osm:node/fuel-1',
    'Repsol KM 10',
    36.60,
    -4.53,
    10000,
    400,
    60
  ))->>'replayed')::boolean,
  true,
  'Replaying the same Idempotency-Key returns replayed = true'
);

-- 3. Second distinct proposal while one is pending is rejected
select throws_like(
  $$select public.create_stop_proposal(
    '22000000-0000-4000-8000-000000000001',
    '44000000-0000-4000-8000-000000000001',
    '11000000-0000-4000-8000-000000000001',
    '55000000-0000-4000-8000-000000000002',
    'restaurant',
    'osm:node/rest-1',
    'Venta Sol',
    36.62,
    -4.51,
    12000,
    250,
    45
  )$$,
  '%INVALID_ROUTE_TRANSITION%',
  'Only one pending proposal is allowed per route'
);

-- 4. Copilot cannot vote (FORBIDDEN_COPILOT_VOTE)
select throws_like(
  $$select public.cast_stop_vote(
    (select id from public.stop_proposals where idempotency_key = '55000000-0000-4000-8000-000000000001'),
    '11000000-0000-4000-8000-000000000005',
    'yes'
  )$$,
  '%FORBIDDEN_COPILOT_VOTE%',
  'Copilot vote attempt is rejected with FORBIDDEN_COPILOT_VOTE'
);

-- 5. Leader early NO does NOT close while 3 yes votes remain mathematically reachable
select is(
  (select public.cast_stop_vote(
    (select id from public.stop_proposals where idempotency_key = '55000000-0000-4000-8000-000000000001'),
    '11000000-0000-4000-8000-000000000001',
    'no'
  ))->'proposal'->>'status',
  'pending',
  'Leader early NO keeps proposal pending while 75% consensus is reachable'
);

-- 6. Driver2 & Driver3 vote YES -> still pending (2/4 yes, 1/4 no, 1 remaining)
select is(
  (select public.cast_stop_vote(
    (select id from public.stop_proposals where idempotency_key = '55000000-0000-4000-8000-000000000001'),
    '11000000-0000-4000-8000-000000000002',
    'yes'
  ))->'proposal'->>'status',
  'pending',
  '1 yes + 1 leader no stays pending'
);
select is(
  (select public.cast_stop_vote(
    (select id from public.stop_proposals where idempotency_key = '55000000-0000-4000-8000-000000000001'),
    '11000000-0000-4000-8000-000000000003',
    'yes'
  ))->'proposal'->>'status',
  'pending',
  '2 yes + 1 leader no stays pending because 3/4 yes is still reachable'
);

-- 7. Driver4 votes YES -> 3/4 yes (75%) OVERRIDES Leader NO -> approved!
select is(
  (select public.cast_stop_vote(
    (select id from public.stop_proposals where idempotency_key = '55000000-0000-4000-8000-000000000001'),
    '11000000-0000-4000-8000-000000000004',
    'yes'
  ))->'proposal'->>'status',
  'approved',
  '3 of 4 YES (75%) overrides Leader NO and closes approved'
);

-- 8. Waypoint inserted once in ascending exit_s_m order (10000 before 20000)
select is(
  (select waypoints->0->>'id' from public.group_routes where id = '44000000-0000-4000-8000-000000000001'),
  'osm:node/fuel-1',
  'Approved waypoint at exit_s_m=10000 is sorted before existing waypoint at exit_s_m=20000'
);
select is(
  ((select waypoints->1->>'order' from public.group_routes where id = '44000000-0000-4000-8000-000000000001'))::integer,
  2,
  'Existing waypoint is renumbered to order 2'
);

-- 9. Late vote on closed proposal raises PROPOSAL_ALREADY_CLOSED
select throws_like(
  $$select public.cast_stop_vote(
    (select id from public.stop_proposals where idempotency_key = '55000000-0000-4000-8000-000000000001'),
    '11000000-0000-4000-8000-000000000002',
    'no'
  )$$,
  '%PROPOSAL_ALREADY_CLOSED%',
  'Late vote on closed proposal raises PROPOSAL_ALREADY_CLOSED'
);

-- 10. 60-second cooldown blocks re-proposing same poi_id even after closure
select throws_like(
  $$select public.create_stop_proposal(
    '22000000-0000-4000-8000-000000000001',
    '44000000-0000-4000-8000-000000000001',
    '11000000-0000-4000-8000-000000000001',
    '55000000-0000-4000-8000-000000000003',
    'fuel',
    'osm:node/fuel-1',
    'Repsol KM 10',
    36.60,
    -4.53,
    10000,
    400,
    60
  )$$,
  '%INVALID_ROUTE_TRANSITION%',
  '60s cooldown blocks re-proposing closed stop'
);

-- 11. mark_proposal_recalc_failed preserves polyline and sets recalc_status = failed
select is(
  (select public.mark_proposal_recalc_failed(
    (select id from public.stop_proposals where idempotency_key = '55000000-0000-4000-8000-000000000001')
  )->>'recalc_status'),
  'failed',
  'mark_proposal_recalc_failed sets recalc_status = failed'
);
select is(
  (select polyline from public.group_routes where id = '44000000-0000-4000-8000-000000000001'),
  'initial_poly',
  'mark_proposal_recalc_failed preserves previous polyline'
);

-- 12. apply_recalculated_group_route updates polyline and sets recalc_status = ok
select is(
  (select public.apply_recalculated_group_route(
    (select id from public.stop_proposals where idempotency_key = '55000000-0000-4000-8000-000000000001'),
    'recalculated_poly',
    33000,
    2000,
    'valhalla',
    false,
    '{}'::text[]
  )->>'recalc_status'),
  'ok',
  'apply_recalculated_group_route sets recalc_status = ok'
);

-- 13. Terminal-state immutability trigger blocks status revert
select throws_like(
  $$update public.stop_proposals
    set status = 'pending'
    where idempotency_key = '55000000-0000-4000-8000-000000000001'$$,
  '%PROPOSAL_ALREADY_CLOSED%',
  'Terminal proposal status cannot be reverted to pending'
);

-- 14. Expiration by category Q-01: fuel -> expired_approved on a separate route
insert into public.groups (id, name, status, created_by, leader_id)
values (
  '22000000-0000-4000-8000-000000000002',
  'Expiry Test',
  'planning',
  '11000000-0000-4000-8000-000000000001',
  '11000000-0000-4000-8000-000000000001'
);
insert into public.group_members (
  id, group_id, user_id, display_name, role, claim_status, is_copilot, marker_color
) values (
  '33000000-0000-4000-8000-000000000010',
  '22000000-0000-4000-8000-000000000002',
  '11000000-0000-4000-8000-000000000001',
  'Leader2', 'leader', 'claimed', false, '#E53935'
);
insert into public.group_routes (
  id, group_id, status, origin, destination, waypoints, polyline, distance_m, eta_sec, updated_by
) values (
  '44000000-0000-4000-8000-000000000002',
  '22000000-0000-4000-8000-000000000002',
  'planning',
  '{"lat":36.54,"lng":-4.62,"label":"Origin"}'::jsonb,
  '{"lat":36.72,"lng":-4.42,"label":"Destination"}'::jsonb,
  '[]'::jsonb,
  'expiry_poly',
  20000,
  1200,
  '11000000-0000-4000-8000-000000000001'
);
insert into public.stop_proposals (
  id, group_id, route_id, proposed_by_member_id, proposed_by_user_id, idempotency_key,
  category, poi_id, label, lat, lng, exit_s_m, detour_distance_m, detour_duration_sec,
  eligible_voters_count, status, recalc_status, waypoint_inserted, created_at, expires_at
) values (
  '66000000-0000-4000-8000-000000000001',
  '22000000-0000-4000-8000-000000000002',
  '44000000-0000-4000-8000-000000000002',
  '33000000-0000-4000-8000-000000000010',
  '11000000-0000-4000-8000-000000000001',
  '55000000-0000-4000-8000-000000000006',
  'fuel',
  'osm:node/fuel-expire',
  'Cepsa Expire',
  36.60, -4.53, 5000, 100, 20, 1,
  'pending', 'not_applicable', false,
  now() - interval '20 seconds',
  now() - interval '10 seconds'
);

select is(
  (select public.resolve_expired_stop_proposal('66000000-0000-4000-8000-000000000001')->'proposal'->>'status'),
  'expired_approved',
  'Expired fuel proposal resolves to expired_approved'
);

-- Idempotent resolve on already-closed row
select is(
  ((select public.resolve_expired_stop_proposal('66000000-0000-4000-8000-000000000001'))->>'resolved_now')::boolean,
  false,
  'Re-resolving an already-closed proposal is a no-op'
);

-- 15. RLS: outsider cannot read stop_proposals or stop_votes
select set_config('role', 'authenticated', true);
select set_config('request.jwt.claims', '{"sub":"11000000-0000-4000-8000-000000000006","role":"authenticated"}', true);

select is(
  (select count(*)::integer from public.stop_proposals where group_id = '22000000-0000-4000-8000-000000000001'),
  0,
  'Outsider cannot SELECT stop_proposals (RLS IDOR protection)'
);
select is(
  (select count(*)::integer from public.stop_votes where group_id = '22000000-0000-4000-8000-000000000001'),
  0,
  'Outsider cannot SELECT stop_votes (RLS IDOR protection)'
);

-- 16. RLS: group member can SELECT stop_proposals
select set_config('request.jwt.claims', '{"sub":"11000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select ok(
  (select count(*) from public.stop_proposals where group_id = '22000000-0000-4000-8000-000000000001') >= 1,
  'Claimed group member can SELECT stop_proposals'
);

-- Restore superuser role & clear JWT claims for additional RPC assertions (T033 / T034)
reset role;
select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------------
-- 17. Snapshot immutability mid-vote + 3-of-4 NO overrides Leader YES (T033)
-- ---------------------------------------------------------------------------
insert into auth.users (id, email)
values ('11000000-0000-4000-8000-000000000007', 'driver5-c@packride.test')
on conflict (id) do nothing;
insert into public.profiles (id, display_name, is_anonymous)
values ('11000000-0000-4000-8000-000000000007', 'Driver5', false)
on conflict (id) do nothing;

insert into public.groups (id, name, status, created_by, leader_id)
values (
  '22000000-0000-4000-8000-000000000003',
  'Snapshot & No-Override Test',
  'planning',
  '11000000-0000-4000-8000-000000000001',
  '11000000-0000-4000-8000-000000000001'
);
insert into public.group_members (
  id, group_id, user_id, display_name, role, claim_status, is_copilot, marker_color
)
values
  ('33000000-0000-4000-8000-000000000021', '22000000-0000-4000-8000-000000000003', '11000000-0000-4000-8000-000000000001', 'Leader', 'leader', 'claimed', false, '#E53935'),
  ('33000000-0000-4000-8000-000000000022', '22000000-0000-4000-8000-000000000003', '11000000-0000-4000-8000-000000000002', 'Driver2', 'member', 'claimed', false, '#1E88E5'),
  ('33000000-0000-4000-8000-000000000023', '22000000-0000-4000-8000-000000000003', '11000000-0000-4000-8000-000000000003', 'Driver3', 'member', 'claimed', false, '#43A047'),
  ('33000000-0000-4000-8000-000000000024', '22000000-0000-4000-8000-000000000003', '11000000-0000-4000-8000-000000000004', 'Driver4', 'member', 'claimed', false, '#FB8C00');
insert into public.group_routes (
  id, group_id, status, origin, destination, waypoints, polyline, distance_m, eta_sec, updated_by
) values (
  '44000000-0000-4000-8000-000000000003',
  '22000000-0000-4000-8000-000000000003',
  'planning',
  '{"lat":36.54,"lng":-4.62,"label":"Origin"}'::jsonb,
  '{"lat":36.72,"lng":-4.42,"label":"Destination"}'::jsonb,
  '[]'::jsonb,
  'snap_poly',
  20000,
  1200,
  '11000000-0000-4000-8000-000000000001'
);

select public.create_stop_proposal(
  '22000000-0000-4000-8000-000000000003',
  '44000000-0000-4000-8000-000000000003',
  '11000000-0000-4000-8000-000000000001',
  '55000000-0000-4000-8000-000000000010',
  'restaurant',
  'osm:node/rest-no-override',
  'Venta Norte',
  36.60, -4.53, 8000, 300, 45
);

-- Add 5th claimed driver mid-vote: snapshot eligible_voters_count must stay 4
insert into public.group_members (
  id, group_id, user_id, display_name, role, claim_status, is_copilot, marker_color
) values (
  '33000000-0000-4000-8000-000000000025',
  '22000000-0000-4000-8000-000000000003',
  '11000000-0000-4000-8000-000000000007',
  'Driver5', 'member', 'claimed', false, '#00ACC1'
);

select is(
  (select eligible_voters_count from public.stop_proposals where idempotency_key = '55000000-0000-4000-8000-000000000010'),
  4,
  'eligible_voters_count snapshot remains fixed at 4 after mid-vote membership change'
);

-- Leader votes YES, Drivers 2, 3, 4 vote NO -> 3/4 NO overrides Leader YES -> rejected
select public.cast_stop_vote(
  (select id from public.stop_proposals where idempotency_key = '55000000-0000-4000-8000-000000000010'),
  '11000000-0000-4000-8000-000000000001',
  'yes'
);
select public.cast_stop_vote(
  (select id from public.stop_proposals where idempotency_key = '55000000-0000-4000-8000-000000000010'),
  '11000000-0000-4000-8000-000000000002',
  'no'
);
select public.cast_stop_vote(
  (select id from public.stop_proposals where idempotency_key = '55000000-0000-4000-8000-000000000010'),
  '11000000-0000-4000-8000-000000000003',
  'no'
);
select is(
  (select public.cast_stop_vote(
    (select id from public.stop_proposals where idempotency_key = '55000000-0000-4000-8000-000000000010'),
    '11000000-0000-4000-8000-000000000004',
    'no'
  ))->'proposal'->>'status',
  'rejected',
  '3 of 4 NO (75% of snapshot) overrides Leader YES and closes rejected'
);

-- ---------------------------------------------------------------------------
-- 18. Zero eligible voters rejected with VALIDATION_ERROR (T033)
-- ---------------------------------------------------------------------------
insert into public.groups (id, name, status, created_by, leader_id)
values (
  '22000000-0000-4000-8000-000000000004',
  'Copilot Only Test',
  'planning',
  '11000000-0000-4000-8000-000000000005',
  '11000000-0000-4000-8000-000000000005'
);
insert into public.group_members (
  id, group_id, user_id, display_name, role, claim_status, is_copilot, marker_color
) values (
  '33000000-0000-4000-8000-000000000030',
  '22000000-0000-4000-8000-000000000004',
  '11000000-0000-4000-8000-000000000005',
  'OnlyCopilot', 'member', 'claimed', true, '#8E24AA'
);
insert into public.group_routes (
  id, group_id, status, origin, destination, waypoints, polyline, distance_m, eta_sec, updated_by
) values (
  '44000000-0000-4000-8000-000000000004',
  '22000000-0000-4000-8000-000000000004',
  'planning',
  '{"lat":36.54,"lng":-4.62,"label":"Origin"}'::jsonb,
  '{"lat":36.72,"lng":-4.42,"label":"Destination"}'::jsonb,
  '[]'::jsonb,
  'zero_poly',
  20000,
  1200,
  '11000000-0000-4000-8000-000000000005'
);

select throws_like(
  $$select public.create_stop_proposal(
    '22000000-0000-4000-8000-000000000004',
    '44000000-0000-4000-8000-000000000004',
    '11000000-0000-4000-8000-000000000005',
    '55000000-0000-4000-8000-000000000011',
    'fuel',
    'osm:node/zero-voters',
    'Ghost Fuel',
    36.60, -4.53, 5000, 100, 20
  )$$,
  '%VALIDATION_ERROR%',
  'Creating a proposal with zero eligible voters raises VALIDATION_ERROR'
);

-- ---------------------------------------------------------------------------
-- 19. restaurant/lodging/tourism expired_rejected & expire_due_stop_proposals (T034)
-- ---------------------------------------------------------------------------
insert into public.stop_proposals (
  id, group_id, route_id, proposed_by_member_id, proposed_by_user_id, idempotency_key,
  category, poi_id, label, lat, lng, exit_s_m, detour_distance_m, detour_duration_sec,
  eligible_voters_count, status, recalc_status, waypoint_inserted, created_at, expires_at
) values (
  '66000000-0000-4000-8000-000000000002',
  '22000000-0000-4000-8000-000000000002',
  '44000000-0000-4000-8000-000000000002',
  '33000000-0000-4000-8000-000000000010',
  '11000000-0000-4000-8000-000000000001',
  '55000000-0000-4000-8000-000000000012',
  'restaurant',
  'osm:node/rest-expire',
  'Restaurante Expire',
  36.61, -4.52, 6000, 100, 20, 1,
  'pending', 'not_applicable', false,
  now() - interval '20 seconds',
  now() - interval '10 seconds'
);

select is(
  (select public.resolve_expired_stop_proposal('66000000-0000-4000-8000-000000000002')->'proposal'->>'status'),
  'expired_rejected',
  'Expired restaurant proposal resolves to expired_rejected'
);
select is(
  (select count(*)::integer from jsonb_array_elements((select waypoints from public.group_routes where id = '44000000-0000-4000-8000-000000000002')) wp where wp->>'id' = 'osm:node/rest-expire'),
  0,
  'Expired restaurant proposal does not insert a waypoint'
);

-- Batch expire_due_stop_proposals() for lodging and tourism on separate routes
insert into public.groups (id, name, status, created_by, leader_id)
values
  ('22000000-0000-4000-8000-000000000005', 'Lodging Expiry', 'planning', '11000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000001'),
  ('22000000-0000-4000-8000-000000000006', 'Tourism Expiry', 'planning', '11000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000001');
insert into public.group_members (
  id, group_id, user_id, display_name, role, claim_status, is_copilot, marker_color
) values
  ('33000000-0000-4000-8000-000000000041', '22000000-0000-4000-8000-000000000005', '11000000-0000-4000-8000-000000000001', 'L5', 'leader', 'claimed', false, '#E53935'),
  ('33000000-0000-4000-8000-000000000042', '22000000-0000-4000-8000-000000000006', '11000000-0000-4000-8000-000000000001', 'L6', 'leader', 'claimed', false, '#E53935');
insert into public.group_routes (
  id, group_id, status, origin, destination, waypoints, polyline, distance_m, eta_sec, updated_by
) values
  ('44000000-0000-4000-8000-000000000005', '22000000-0000-4000-8000-000000000005', 'planning', '{"lat":36.54,"lng":-4.62,"label":"O"}'::jsonb, '{"lat":36.72,"lng":-4.42,"label":"D"}'::jsonb, '[]'::jsonb, 'p5', 20000, 1200, '11000000-0000-4000-8000-000000000001'),
  ('44000000-0000-4000-8000-000000000006', '22000000-0000-4000-8000-000000000006', 'planning', '{"lat":36.54,"lng":-4.62,"label":"O"}'::jsonb, '{"lat":36.72,"lng":-4.42,"label":"D"}'::jsonb, '[]'::jsonb, 'p6', 20000, 1200, '11000000-0000-4000-8000-000000000001');
insert into public.stop_proposals (
  id, group_id, route_id, proposed_by_member_id, proposed_by_user_id, idempotency_key,
  category, poi_id, label, lat, lng, exit_s_m, detour_distance_m, detour_duration_sec,
  eligible_voters_count, status, recalc_status, waypoint_inserted, created_at, expires_at
) values
  ('66000000-0000-4000-8000-000000000003', '22000000-0000-4000-8000-000000000005', '44000000-0000-4000-8000-000000000005', '33000000-0000-4000-8000-000000000041', '11000000-0000-4000-8000-000000000001', '55000000-0000-4000-8000-000000000013', 'lodging', 'osm:node/lodging-exp', 'Hotel Exp', 36.61, -4.52, 7000, 100, 20, 1, 'pending', 'not_applicable', false, now() - interval '20 seconds', now() - interval '10 seconds'),
  ('66000000-0000-4000-8000-000000000004', '22000000-0000-4000-8000-000000000006', '44000000-0000-4000-8000-000000000006', '33000000-0000-4000-8000-000000000042', '11000000-0000-4000-8000-000000000001', '55000000-0000-4000-8000-000000000014', 'tourism', 'osm:node/tourism-exp', 'Mirador Exp', 36.61, -4.52, 8000, 100, 20, 1, 'pending', 'not_applicable', false, now() - interval '20 seconds', now() - interval '10 seconds');

select public.expire_due_stop_proposals();

select is(
  (select status from public.stop_proposals where id = '66000000-0000-4000-8000-000000000003'),
  'expired_rejected',
  'expire_due_stop_proposals resolves lodging to expired_rejected'
);
select is(
  (select status from public.stop_proposals where id = '66000000-0000-4000-8000-000000000004'),
  'expired_rejected',
  'expire_due_stop_proposals resolves tourism to expired_rejected'
);
select is(
  (select jsonb_array_length(waypoints) from public.group_routes where id = '44000000-0000-4000-8000-000000000005')
  + (select jsonb_array_length(waypoints) from public.group_routes where id = '44000000-0000-4000-8000-000000000006'),
  0,
  'Neither lodging nor tourism expired_rejected inserts a waypoint'
);

select * from finish();
rollback;
