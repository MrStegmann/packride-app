-- FEAT-004: Planificación de Rutas y Proxies Externos
-- Tables: public.group_routes, public.proxy_cache, public.proxy_rate_limits
-- Security: Strict RLS, state-machine trigger, atomic RPCs, and pg_cron cleanup.

-- ---------------------------------------------------------------------------
-- 1. Tables & Indexes
-- ---------------------------------------------------------------------------
create table if not exists public.group_routes (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  status text not null default 'planning' check (status in ('planning', 'driving', 'completed')),
  options jsonb not null default '{"avoid_tolls":false,"avoid_highways":false,"avoid_expressways":false}'::jsonb,
  origin jsonb not null,
  destination jsonb not null,
  waypoints jsonb not null default '[]'::jsonb,
  polyline text not null,
  distance_m integer not null check (distance_m >= 0),
  eta_sec integer not null check (eta_sec >= 0),
  degraded boolean not null default false,
  unapplied_exclusions text[] not null default '{}'::text[],
  provider text not null default 'valhalla' check (provider in ('valhalla', 'osrm')),
  updated_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- At most 1 active route (planning or driving) per group
create unique index if not exists group_routes_one_active_per_group_idx
  on public.group_routes (group_id)
  where status in ('planning', 'driving');

create index if not exists group_routes_group_id_status_idx
  on public.group_routes (group_id, status, updated_at desc);

create table if not exists public.proxy_cache (
  cache_key text primary key,
  endpoint text not null check (endpoint in ('routing', 'geocoding')),
  payload jsonb not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists proxy_cache_expires_at_idx
  on public.proxy_cache (expires_at);

create table if not exists public.proxy_rate_limits (
  user_id uuid not null,
  endpoint text not null check (endpoint in ('routing', 'geocoding')),
  window_start timestamptz not null,
  request_count integer not null default 1 check (request_count >= 1),
  primary key (user_id, endpoint, window_start)
);

create index if not exists proxy_rate_limits_window_start_idx
  on public.proxy_rate_limits (window_start);

-- Enable Realtime Postgres Changes for group_routes
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.group_routes;
    exception when duplicate_object then null;
    end;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Trigger: State machine, immutability, and active route guard
-- ---------------------------------------------------------------------------
create or replace function public.trg_group_routes_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_in_group_rpc boolean := coalesce(current_setting('packride.in_group_rpc', true), '') = '1';
  v_in_trip_complete_rpc boolean := coalesce(current_setting('packride.in_trip_complete_rpc', true), '') = '1';
  v_has_other_active boolean;
begin
  if tg_op = 'INSERT' then
    if (select auth.uid()) is not null and not public.is_group_leader(new.group_id) then
      raise exception 'FORBIDDEN_NOT_LEADER: Only the group leader can create routes.'
        using errcode = '42501';
    end if;

    if new.status <> 'planning' then
      raise exception 'INVALID_ROUTE_TRANSITION: New routes must start in planning status.'
        using errcode = 'P0001';
    end if;

    select exists (
      select 1
      from public.group_routes gr
      where gr.group_id = new.group_id
        and gr.status in ('planning', 'driving')
    ) into v_has_other_active;

    if v_has_other_active then
      raise exception 'INVALID_ROUTE_TRANSITION: Group already has an active route.'
        using errcode = 'P0001';
    end if;

    new.created_at := coalesce(new.created_at, now());
    new.updated_at := now();
    return new;
  end if;

  -- UPDATE guards
  if new.group_id is distinct from old.group_id then
    raise exception 'VALIDATION_ERROR: group_id is immutable.'
      using errcode = '22023';
  end if;

  if new.created_at is distinct from old.created_at then
    raise exception 'VALIDATION_ERROR: created_at is immutable.'
      using errcode = '22023';
  end if;

  if old.status = 'completed' then
    raise exception 'INVALID_ROUTE_TRANSITION: Completed routes are immutable.'
      using errcode = 'P0001';
  end if;

  if old.status = 'driving' and new.status = 'planning' then
    raise exception 'INVALID_ROUTE_TRANSITION: Cannot revert a driving route to planning.'
      using errcode = 'P0001';
  end if;

  if old.status = 'driving' and new.status = 'completed' and not v_in_trip_complete_rpc then
    raise exception 'INVALID_ROUTE_TRANSITION: Route completion must use trip-complete RPC.'
      using errcode = 'P0001';
  end if;

  if old.status = 'planning' and new.status = 'driving' and not v_in_group_rpc then
    raise exception 'INVALID_ROUTE_TRANSITION: Starting a route must use start_group_route RPC.'
      using errcode = 'P0001';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_group_routes_before_write on public.group_routes;
create trigger trg_group_routes_before_write
  before insert or update on public.group_routes
  for each row execute function public.trg_group_routes_before_write();

-- ---------------------------------------------------------------------------
-- 3. Row Level Security Policies
-- ---------------------------------------------------------------------------
alter table public.group_routes enable row level security;
alter table public.proxy_cache enable row level security;
alter table public.proxy_rate_limits enable row level security;

-- group_routes: SELECT for group members, INSERT/UPDATE for leader only, no DELETE
create policy "group_routes_select_member"
  on public.group_routes for select
  to authenticated
  using (public.is_group_member(group_id));

create policy "group_routes_insert_leader"
  on public.group_routes for insert
  to authenticated
  with check (
    public.is_group_leader(group_id)
    and status = 'planning'
    and updated_by = (select auth.uid())
  );

create policy "group_routes_update_leader"
  on public.group_routes for update
  to authenticated
  using (public.is_group_leader(group_id))
  with check (
    public.is_group_leader(group_id)
    and updated_by = (select auth.uid())
  );

-- proxy_cache & proxy_rate_limits: closed RLS (0 policies for anon/authenticated)

-- ---------------------------------------------------------------------------
-- 4. Atomic SECURITY DEFINER RPCs
-- ---------------------------------------------------------------------------
create or replace function public.start_group_route(p_route_id uuid)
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
    raise exception 'FORBIDDEN_NOT_LEADER: Only the group leader can start the trip.'
      using errcode = '42501';
  end if;

  if v_route.status <> 'planning' then
    raise exception 'INVALID_ROUTE_TRANSITION: Only a planning route can transition to driving.'
      using errcode = 'P0001';
  end if;

  if v_route.destination is null or char_length(coalesce(v_route.polyline, '')) = 0 then
    raise exception 'VALIDATION_ERROR: Route must have a valid destination and polyline.'
      using errcode = '22023';
  end if;

  perform set_config('packride.in_group_rpc', '1', true);

  update public.group_routes
  set status = 'driving',
      updated_by = v_uid,
      updated_at = now()
  where id = v_route.id
  returning * into v_route;

  update public.groups
  set status = 'driving',
      updated_at = now()
  where id = v_group.id;

  perform set_config('packride.in_group_rpc', '0', true);

  return to_jsonb(v_route);
end;
$$;

revoke all on function public.start_group_route(uuid) from public;
grant execute on function public.start_group_route(uuid) to authenticated;

create or replace function public.check_and_increment_proxy_rate_limit(
  p_user_id uuid,
  p_endpoint text,
  p_limit integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_window_start timestamptz := date_trunc('minute', now());
  v_count integer;
  v_retry_after integer;
begin
  if p_endpoint not in ('routing', 'geocoding') then
    raise exception 'VALIDATION_ERROR: Invalid proxy endpoint.' using errcode = '22023';
  end if;

  if p_limit is null or p_limit < 1 then
    raise exception 'VALIDATION_ERROR: Rate limit must be >= 1.' using errcode = '22023';
  end if;

  insert into public.proxy_rate_limits (user_id, endpoint, window_start, request_count)
  values (p_user_id, p_endpoint, v_window_start, 1)
  on conflict (user_id, endpoint, window_start)
  do update set request_count = public.proxy_rate_limits.request_count + 1
  returning request_count into v_count;

  v_retry_after := greatest(
    1,
    ceil(extract(epoch from ((v_window_start + interval '1 minute') - now())))::integer
  );

  return jsonb_build_object(
    'allowed', v_count <= p_limit,
    'current_count', v_count,
    'limit', p_limit,
    'retry_after_sec', v_retry_after
  );
end;
$$;

revoke all on function public.check_and_increment_proxy_rate_limit(uuid, text, integer) from public;
revoke all on function public.check_and_increment_proxy_rate_limit(uuid, text, integer) from anon, authenticated;
grant execute on function public.check_and_increment_proxy_rate_limit(uuid, text, integer) to service_role;

create or replace function public.get_proxy_cache(p_cache_key text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select payload
  from public.proxy_cache
  where cache_key = p_cache_key
    and expires_at > now()
  limit 1;
$$;

revoke all on function public.get_proxy_cache(text) from public;
revoke all on function public.get_proxy_cache(text) from anon, authenticated;
grant execute on function public.get_proxy_cache(text) to service_role;

create or replace function public.set_proxy_cache(
  p_cache_key text,
  p_endpoint text,
  p_payload jsonb,
  p_ttl_seconds integer default 900
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_endpoint not in ('routing', 'geocoding') then
    raise exception 'VALIDATION_ERROR: Invalid proxy endpoint.' using errcode = '22023';
  end if;

  insert into public.proxy_cache (cache_key, endpoint, payload, expires_at, created_at)
  values (
    p_cache_key,
    p_endpoint,
    p_payload,
    now() + make_interval(secs => greatest(1, coalesce(p_ttl_seconds, 900))),
    now()
  )
  on conflict (cache_key)
  do update set
    payload = excluded.payload,
    expires_at = excluded.expires_at,
    created_at = excluded.created_at;
end;
$$;

revoke all on function public.set_proxy_cache(text, text, jsonb, integer) from public;
revoke all on function public.set_proxy_cache(text, text, jsonb, integer) from anon, authenticated;
grant execute on function public.set_proxy_cache(text, text, jsonb, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Scheduled Cleanup via pg_cron (best-effort if extension available)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'packride_purge_proxy_cache',
      '*/15 * * * *',
      $job$delete from public.proxy_cache where expires_at <= now();$job$
    );
    perform cron.schedule(
      'packride_purge_proxy_rate_limits',
      '*/15 * * * *',
      $job$delete from public.proxy_rate_limits where window_start < now() - interval '10 minutes';$job$
    );
  end if;
exception when others then
  -- Ignore pg_cron scheduling issues in constrained local environments.
  null;
end;
$$;
