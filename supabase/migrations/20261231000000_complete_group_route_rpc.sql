-- Allow group leaders to stop/complete an active trip early without waiting to reach destination.
-- Atomically transitions public.group_routes ('driving' -> 'completed') and public.groups ('driving' -> 'planning').

create or replace function public.complete_group_route(p_route_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_route public.group_routes;
  v_group public.groups;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED: Authentication required.' using errcode = '42501';
  end if;

  select * into v_route
  from public.group_routes
  where id = p_route_id
  for update;

  if not found then
    raise exception 'VALIDATION_ERROR: Route not found.' using errcode = '22023';
  end if;

  select * into v_group
  from public.groups
  where id = v_route.group_id
  for update;

  if not found then
    raise exception 'VALIDATION_ERROR: Group not found.' using errcode = '22023';
  end if;

  if v_group.leader_id <> v_uid then
    raise exception 'FORBIDDEN_NOT_LEADER: Only the group leader can end the trip.'
      using errcode = '42501';
  end if;

  if v_route.status = 'completed' then
    return to_jsonb(v_route);
  end if;

  perform set_config('packride.in_trip_complete_rpc', '1', true);
  perform set_config('packride.in_group_rpc', '1', true);

  update public.group_routes
  set status = 'completed',
      updated_by = v_uid,
      updated_at = now()
  where id = v_route.id
  returning * into v_route;

  update public.groups
  set status = 'planning',
      updated_at = now()
  where id = v_group.id
    and status = 'driving';

  perform set_config('packride.in_trip_complete_rpc', '0', true);
  perform set_config('packride.in_group_rpc', '0', true);

  return to_jsonb(v_route);
end;
$$;

revoke all on function public.complete_group_route(uuid) from public;
grant execute on function public.complete_group_route(uuid) to authenticated;
