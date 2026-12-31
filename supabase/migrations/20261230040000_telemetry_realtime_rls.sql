-- FEAT-005: Live Driving Telemetry — Strict RLS on realtime.messages for Broadcast channel
-- Channel pattern: group:{uuid-v4}:telemetry
-- Zero persistent GPS tables are created (CONST-ARCH-004).

drop policy if exists "telemetry_broadcast_select" on realtime.messages;
create policy "telemetry_broadcast_select"
  on realtime.messages
  for select
  to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and case
      when realtime.topic() ~ '^group:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}:telemetry$'
      then public.is_group_member(split_part(realtime.topic(), ':', 2)::uuid)
      else false
    end
  );

drop policy if exists "telemetry_broadcast_insert" on realtime.messages;
create policy "telemetry_broadcast_insert"
  on realtime.messages
  for insert
  to authenticated
  with check (
    realtime.messages.extension = 'broadcast'
    and case
      when realtime.topic() ~ '^group:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}:telemetry$'
      then public.is_group_member(split_part(realtime.topic(), ':', 2)::uuid)
      else false
    end
  );
