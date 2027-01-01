begin;
select plan(18);

-- Fixtures
insert into auth.users (id, is_anonymous) values
  ('11111111-1111-4111-8111-111111111111', true),
  ('22222222-2222-4222-8222-222222222222', true),
  ('33333333-3333-4333-8333-333333333333', true),
  ('44444444-4444-4444-8444-444444444444', true)
on conflict (id) do nothing;

insert into public.vehicles (
  id, owner_id, is_active, source, model_name, fuel_type,
  tank_capacity_l, avg_consumption_l_100km, initial_fuel_pct
) values (
  '55555555-5555-4555-8555-555555555555',
  '11111111-1111-4111-8111-111111111111',
  true, 'manual', 'BMW R1250GS', 'gasolina_95', 20, 5.2, 100
) on conflict (id) do nothing;

-- Authenticate as Leader (User 1)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);

-- 1. create_group sets creator as leader & claimed
select public.create_group('Ruta Test', 'Alex', '55555555-5555-4555-8555-555555555555', '50 €/día') as created_g \gset
select ok(
  (select count(*) from public.group_members where role = 'leader' and claim_status = 'claimed') = 1,
  'creator is assigned as single claimed leader'
);

-- Store group_id
select (:'created_g'::jsonb -> 'group' ->> 'id')::uuid as gid \gset

-- 2. Leader can pre-register an unclaimed seat
insert into public.group_members (group_id, display_name, role, claim_status, user_id, marker_color)
values (:'gid', 'Seat 1', 'member', 'unclaimed', null, '#1E88E5');
select ok(
  (select count(*) from public.group_members where group_id = :'gid' and claim_status = 'unclaimed') = 1,
  'leader can pre-register unclaimed seat'
);

-- 3. Direct PostgREST UPDATE of privileged columns blocked while planning
select throws_ok(
  format($$update public.group_members set is_hidden_on_map = true where group_id = %L and user_id = '11111111-1111-4111-8111-111111111111'$$, :'gid'),
  '42501',
  null,
  'direct PostgREST UPDATE of privileged columns is blocked while planning'
);

-- 4. User 2 joins group
select set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);
select public.join_group(:'gid', 'Marcos', null, null) as join_u2 \gset
select (:'join_u2'::jsonb -> 'member' ->> 'id')::uuid as m2 \gset
select is(
  (select role from public.group_members where id = :'m2'),
  'member',
  'joined user starts as member'
);

-- 5. User 3 joins group (will become copilot)
select set_config('request.jwt.claims', '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}', true);
select public.join_group(:'gid', 'Lucía', null, null) as join_u3 \gset
select (:'join_u3'::jsonb -> 'member' ->> 'id')::uuid as m3 \gset

-- 6. Cross-group IDOR check: User 4 (outsider) sees 0 rows
select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-8444-444444444444","role":"authenticated"}', true);
select is(
  (select count(*) from public.groups where id = :'gid'),
  0::bigint,
  'outsider cannot see group via RLS'
);
select is(
  (select count(*) from public.group_members where group_id = :'gid'),
  0::bigint,
  'outsider cannot see group_members via RLS'
);

-- 7. Non-leader (User 2) cannot assign copilot -> FORBIDDEN_NOT_LEADER
select set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);
select throws_like(
  format($$select public.set_member_copilot(%L, %L, '55555555-5555-4555-8555-555555555555', true)$$, :'gid', :'m3'),
  '%FORBIDDEN_NOT_LEADER%',
  'non-leader cannot assign copilot'
);

-- 8. Leader assigns User 3 as copilot on vehicle 1
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
select public.set_member_copilot(:'gid', :'m3', '55555555-5555-4555-8555-555555555555', true);
select is(
  (select is_copilot from public.group_members where id = :'m3'),
  true,
  'leader can assign first copilot to vehicle'
);

-- 9. Second copilot on same (group_id, vehicle_id) rejected with COPILOT_LIMIT_REACHED
select throws_like(
  format($$select public.set_member_copilot(%L, %L, '55555555-5555-4555-8555-555555555555', true)$$, :'gid', :'m2'),
  '%COPILOT_LIMIT_REACHED%',
  'second copilot on same vehicle is rejected'
);

-- 10. claimed -> unclaimed rejected
reset role;
select throws_like(
  format($$update public.group_members set claim_status = 'unclaimed' where id = %L$$, :'m2'),
  '%VALIDATION_ERROR%',
  'claimed -> unclaimed transition is blocked'
);

-- 11. Deleting a claimed member is blocked
select throws_like(
  format($$delete from public.group_members where id = %L$$, :'m2'),
  '%VALIDATION_ERROR%',
  'claimed member cannot be deleted directly'
);

-- 12. Role and copilot RPCs work when group status is 'driving' (client gates by GPS motion)
select set_config('packride.in_group_rpc', '1', true);
update public.groups set status = 'driving' where id = :'gid';
select set_config('packride.in_group_rpc', '0', true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
select lives_ok(
  format($$select public.set_member_copilot(%L, %L, '55555555-5555-4555-8555-555555555555', false)$$, :'gid', :'m3'),
  'set_member_copilot allowed while group status is driving'
);
select lives_ok(
  format($$select public.set_member_copilot(%L, %L, '55555555-5555-4555-8555-555555555555', true)$$, :'gid', :'m3'),
  're-linking copilot allowed while group status is driving'
);
select lives_ok(
  format($$select public.transfer_leader(%L, %L)$$, :'gid', :'m2'),
  'transfer_leader allowed while group status is driving'
);
-- Transfer back to User 1 for leave_group succession & archival tests (US5)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);
select public.transfer_leader(:'gid', (select id from public.group_members where group_id = :'gid' and user_id = '11111111-1111-4111-8111-111111111111'));

-- Back to planning for leave_group succession & archival tests (US5)
reset role;
select set_config('packride.in_group_rpc', '1', true);
update public.groups set status = 'planning' where id = :'gid';
select set_config('packride.in_group_rpc', '0', true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);

-- 13. Leader leaves while User 2 (non-copilot) and User 3 (copilot) remain -> User 2 promoted
select public.leave_group(:'gid') as leave_l1 \gset
select is(
  (:'leave_l1'::jsonb ->> 'new_leader_id'),
  '22222222-2222-4222-8222-222222222222',
  'leader exit promotes oldest claimed non-copilot'
);

-- 14. New Leader (User 2) leaves while only Copilot (User 3) remains -> group archived
select set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);
select public.leave_group(:'gid') as leave_l2 \gset
select is(
  (:'leave_l2'::jsonb ->> 'archived')::boolean,
  true,
  'leader exit with only copilot remaining archives group'
);

-- 15. Joining an archived group is rejected
select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-8444-444444444444","role":"authenticated"}', true);
select throws_like(
  format($$select public.join_group(%L, 'Outsider', null, null)$$, :'gid'),
  '%VALIDATION_ERROR%',
  'joining an archived group is rejected'
);

-- 16. Still exactly 0 leaders in archived group, no copilot promoted
reset role;
select is(
  (select count(*) from public.group_members where group_id = :'gid' and role = 'leader'),
  0::bigint,
  'copilot was not promoted to leader when group archived'
);

select * from finish();
rollback;
