-- pgTAP RLS test suite for FEAT-005 (`005-live-driving-telemetry`)
-- Verifies strict RLS on realtime.messages for `group:{id}:telemetry` and zero persistent GPS tables.
begin;
select plan(8);

-- Setup deterministic users & group
insert into auth.users (id, email)
values
  ('10000000-0000-4000-8000-000000000011', 'tel_leader@packride.test'),
  ('10000000-0000-4000-8000-000000000012', 'tel_member@packride.test'),
  ('10000000-0000-4000-8000-000000000013', 'tel_outsider@packride.test')
on conflict (id) do nothing;

insert into public.profiles (id, display_name, is_anonymous)
values
  ('10000000-0000-4000-8000-000000000011', 'TelLeader', false),
  ('10000000-0000-4000-8000-000000000012', 'TelMember', false),
  ('10000000-0000-4000-8000-000000000013', 'TelOutsider', false)
on conflict (id) do nothing;

insert into public.groups (id, name, status, created_by, leader_id)
values (
  '20000000-0000-4000-8000-000000000011',
  'Grupo Telemetria',
  'driving',
  '10000000-0000-4000-8000-000000000011',
  '10000000-0000-4000-8000-000000000011'
)
on conflict (id) do nothing;

insert into public.group_members (
  id, group_id, user_id, display_name, role, claim_status, is_copilot, marker_color
)
values
  ('30000000-0000-4000-8000-000000000011', '20000000-0000-4000-8000-000000000011', '10000000-0000-4000-8000-000000000011', 'TelLeader', 'leader', 'claimed', false, '#E53935'),
  ('30000000-0000-4000-8000-000000000012', '20000000-0000-4000-8000-000000000011', '10000000-0000-4000-8000-000000000012', 'TelMember', 'member', 'claimed', false, '#1E88E5')
on conflict (id) do nothing;

-- 1. Zero persistent GPS tables exist in public schema (CONST-ARCH-004)
select is(
  (
    select count(*)::int
    from information_schema.tables
    where table_schema = 'public'
      and table_name ~* '(location|gps|telemetry|track|position)'
  ),
  0,
  'No persistent GPS/telemetry tables exist in public schema'
);

-- 2. RLS policies telemetry_broadcast_select and telemetry_broadcast_insert exist on realtime.messages
select is(
  (
    select count(*)::int
    from pg_policies
    where schemaname = 'realtime'
      and tablename = 'messages'
      and policyname in ('telemetry_broadcast_select', 'telemetry_broadcast_insert')
  ),
  2,
  'Both telemetry broadcast RLS policies exist on realtime.messages'
);

-- 3. Claimed member can INSERT a broadcast message on the group telemetry topic
select set_config('role', 'authenticated', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000012","role":"authenticated"}', true);
select set_config('realtime.topic', 'group:20000000-0000-4000-8000-000000000011:telemetry', true);

select lives_ok(
  $$insert into realtime.messages (topic, extension, payload, event)
    values (
      'group:20000000-0000-4000-8000-000000000011:telemetry',
      'broadcast',
      '{"seq":1}'::jsonb,
      'telemetry_frame'
    )$$,
  'Claimed group member can insert broadcast telemetry message'
);

-- 4. Claimed member can SELECT broadcast message on the group telemetry topic
select is(
  (
    select count(*)::int
    from realtime.messages
    where topic = 'group:20000000-0000-4000-8000-000000000011:telemetry'
      and extension = 'broadcast'
  ),
  1,
  'Claimed group member can select broadcast telemetry messages'
);

-- 5. Outsider (non-member) cannot SELECT broadcast messages on the group telemetry topic
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000013","role":"authenticated"}', true);
select set_config('realtime.topic', 'group:20000000-0000-4000-8000-000000000011:telemetry', true);

select is(
  (
    select count(*)::int
    from realtime.messages
    where topic = 'group:20000000-0000-4000-8000-000000000011:telemetry'
      and extension = 'broadcast'
  ),
  0,
  'Non-member outsider cannot select broadcast telemetry messages'
);

-- 6. Outsider cannot INSERT broadcast messages on the group telemetry topic
select throws_ok(
  $$insert into realtime.messages (topic, extension, payload, event)
    values (
      'group:20000000-0000-4000-8000-000000000011:telemetry',
      'broadcast',
      '{"seq":2}'::jsonb,
      'telemetry_frame'
    )$$,
  '42501',
  null,
  'Non-member outsider is denied INSERT on group telemetry topic'
);

-- 7. Malformed topic is denied cleanly without cast error
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000011","role":"authenticated"}', true);
select set_config('realtime.topic', 'group:not-a-uuid:telemetry', true);

select throws_ok(
  $$insert into realtime.messages (topic, extension, payload, event)
    values (
      'group:not-a-uuid:telemetry',
      'broadcast',
      '{"seq":3}'::jsonb,
      'telemetry_frame'
    )$$,
  '42501',
  null,
  'Malformed telemetry topic is rejected by RLS without UUID cast error'
);

-- 8. Anonymous role cannot INSERT or SELECT broadcast messages
select set_config('role', 'anon', true);
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select set_config('realtime.topic', 'group:20000000-0000-4000-8000-000000000011:telemetry', true);

select is(
  (
    select count(*)::int
    from realtime.messages
    where topic = 'group:20000000-0000-4000-8000-000000000011:telemetry'
  ),
  0,
  'Anonymous role cannot read group telemetry broadcast messages'
);

select * from finish();
rollback;
