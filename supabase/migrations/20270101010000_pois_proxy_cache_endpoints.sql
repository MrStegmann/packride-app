-- FEAT-007: POIs, Top 3 Anti-Desvío y Recordatorios
-- Additive migration extending public.proxy_cache and public.proxy_rate_limits
-- for 'pois', 'pois_osm' (7d TTL), and 'pois_fuel_es' (12h TTL), plus stale-read RPC.

-- ---------------------------------------------------------------------------
-- 1. Extend endpoint CHECK constraints
-- ---------------------------------------------------------------------------
alter table public.proxy_cache
  drop constraint if exists proxy_cache_endpoint_check;

alter table public.proxy_cache
  add constraint proxy_cache_endpoint_check
  check (endpoint in ('routing', 'geocoding', 'pois', 'pois_osm', 'pois_fuel_es'));

alter table public.proxy_rate_limits
  drop constraint if exists proxy_rate_limits_endpoint_check;

alter table public.proxy_rate_limits
  add constraint proxy_rate_limits_endpoint_check
  check (endpoint in ('routing', 'geocoding', 'pois', 'pois_osm', 'pois_fuel_es'));

-- ---------------------------------------------------------------------------
-- 2. Update atomic RPCs to accept new POI endpoints
-- ---------------------------------------------------------------------------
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
  if p_endpoint not in ('routing', 'geocoding', 'pois', 'pois_osm', 'pois_fuel_es') then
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
  if p_endpoint not in ('routing', 'geocoding', 'pois', 'pois_osm', 'pois_fuel_es') then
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
    endpoint = excluded.endpoint,
    payload = excluded.payload,
    expires_at = excluded.expires_at,
    created_at = excluded.created_at;
end;
$$;

revoke all on function public.set_proxy_cache(text, text, jsonb, integer) from public;
revoke all on function public.set_proxy_cache(text, text, jsonb, integer) from anon, authenticated;
grant execute on function public.set_proxy_cache(text, text, jsonb, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Add stale-cache fallback reader (service_role only)
-- ---------------------------------------------------------------------------
create or replace function public.get_proxy_cache_allow_stale(p_cache_key text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select payload
  from public.proxy_cache
  where cache_key = p_cache_key
  order by created_at desc
  limit 1;
$$;

revoke all on function public.get_proxy_cache_allow_stale(text) from public;
revoke all on function public.get_proxy_cache_allow_stale(text) from anon, authenticated;
grant execute on function public.get_proxy_cache_allow_stale(text) to service_role;
