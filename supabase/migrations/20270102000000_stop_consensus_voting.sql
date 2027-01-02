-- FEAT-008: Consenso de Paradas y Votación Atómica
-- Tables: public.stop_proposals, public.stop_votes
-- Security: Strict RLS (SELECT for group members only, writes via service_role RPCs),
--           terminal-state immutability trigger, exact integer quorum (>= 75%),
--           non-dictatorial Leader arbitration, 10s category expiration,
--           atomic waypoint insertion ordered by exit_s_m, and rate-limit extension.

-- ---------------------------------------------------------------------------
-- 1. Tables & Indexes
-- ---------------------------------------------------------------------------
create table if not exists public.stop_proposals (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  route_id uuid not null references public.group_routes(id) on delete cascade,
  proposed_by_member_id uuid not null references public.group_members(id) on delete restrict,
  proposed_by_user_id uuid not null references public.profiles(id) on delete restrict,
  idempotency_key uuid not null unique,
  category text not null check (category in ('fuel', 'rest_area', 'lodging', 'restaurant', 'tourism')),
  poi_id text not null check (char_length(btrim(poi_id)) between 1 and 160),
  label text not null check (char_length(btrim(label)) between 1 and 160),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  exit_s_m double precision not null check (exit_s_m >= 0),
  detour_distance_m integer not null check (detour_distance_m >= 0),
  detour_duration_sec integer not null check (detour_duration_sec >= 0),
  eligible_voters_count integer not null check (eligible_voters_count >= 1),
  status text not null default 'pending' check (
    status in ('pending', 'approved', 'rejected', 'expired_approved', 'expired_rejected')
  ),
  recalc_status text not null default 'not_applicable' check (
    recalc_status in ('not_applicable', 'pending', 'ok', 'failed')
  ),
  waypoint_inserted boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '10 seconds'),
  closed_at timestamptz null,
  updated_at timestamptz not null default now(),
  constraint stop_proposals_expires_after_created_check check (expires_at > created_at)
);

-- At most one pending proposal per route at a time
create unique index if not exists stop_proposals_one_pending_per_route_idx
  on public.stop_proposals (route_id)
  where status = 'pending';

-- 60-second cooldown lookup per (route_id, poi_id)
create index if not exists stop_proposals_dedup_lookup_idx
  on public.stop_proposals (route_id, poi_id, created_at desc);

-- Group-scoped Realtime & listing index
create index if not exists stop_proposals_group_id_created_at_idx
  on public.stop_proposals (group_id, created_at desc);

-- Pending expiration sweep index
create index if not exists stop_proposals_pending_expires_idx
  on public.stop_proposals (expires_at)
  where status = 'pending';

create table if not exists public.stop_votes (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references public.stop_proposals(id) on delete cascade,
  group_id uuid not null references public.groups(id) on delete cascade,
  member_id uuid not null references public.group_members(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  vote text not null check (vote in ('yes', 'no')),
  is_leader_vote boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint stop_votes_unique_proposal_member unique (proposal_id, member_id)
);

create index if not exists stop_votes_group_id_idx
  on public.stop_votes (group_id, proposal_id);

-- ---------------------------------------------------------------------------
-- 2. Trigger: Immutability & Terminal-State Guard
-- ---------------------------------------------------------------------------
create or replace function public.trg_stop_proposals_before_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Immutable identity & snapshot columns
  if new.group_id is distinct from old.group_id
    or new.route_id is distinct from old.route_id
    or new.poi_id is distinct from old.poi_id
    or new.idempotency_key is distinct from old.idempotency_key
    or new.eligible_voters_count is distinct from old.eligible_voters_count
    or new.created_at is distinct from old.created_at
    or new.proposed_by_member_id is distinct from old.proposed_by_member_id
    or new.proposed_by_user_id is distinct from old.proposed_by_user_id
    or new.category is distinct from old.category
    or new.expires_at is distinct from old.expires_at
  then
    raise exception 'VALIDATION_ERROR: Immutable stop_proposal columns cannot be changed.'
      using errcode = '22023';
  end if;

  -- Terminal states cannot revert or transition to another status
  if old.status <> 'pending' then
    if new.status is distinct from old.status then
      raise exception 'PROPOSAL_ALREADY_CLOSED: Terminal stop proposal status is immutable.'
        using errcode = 'P0001';
    end if;

    -- On rejected terminal states, nothing may mutate
    if old.status in ('rejected', 'expired_rejected') then
      raise exception 'PROPOSAL_ALREADY_CLOSED: Rejected stop proposal is immutable.'
        using errcode = 'P0001';
    end if;

    -- On approved terminal states, only recalc_status and updated_at may change
    if old.status in ('approved', 'expired_approved') then
      if new.label is distinct from old.label
        or new.lat is distinct from old.lat
        or new.lng is distinct from old.lng
        or new.exit_s_m is distinct from old.exit_s_m
        or new.detour_distance_m is distinct from old.detour_distance_m
        or new.detour_duration_sec is distinct from old.detour_duration_sec
        or new.waypoint_inserted is distinct from old.waypoint_inserted
        or new.closed_at is distinct from old.closed_at
      then
        raise exception 'PROPOSAL_ALREADY_CLOSED: Only recalc_status and updated_at may be updated on approved proposals.'
          using errcode = 'P0001';
      end if;
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_stop_proposals_before_update on public.stop_proposals;
create trigger trg_stop_proposals_before_update
  before update on public.stop_proposals
  for each row execute function public.trg_stop_proposals_before_update();

-- ---------------------------------------------------------------------------
-- 3. Row Level Security (RLS)
-- ---------------------------------------------------------------------------
alter table public.stop_proposals enable row level security;
alter table public.stop_votes enable row level security;

drop policy if exists "stop_proposals_select_member" on public.stop_proposals;
create policy "stop_proposals_select_member"
  on public.stop_proposals for select
  to authenticated
  using (public.is_group_member(group_id));

drop policy if exists "stop_votes_select_member" on public.stop_votes;
create policy "stop_votes_select_member"
  on public.stop_votes for select
  to authenticated
  using (public.is_group_member(group_id));

-- Explicit defense-in-depth: revoke direct write privileges from client roles
revoke insert, update, delete on table public.stop_proposals from anon, authenticated;
revoke insert, update, delete on table public.stop_votes from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Realtime Publication (Postgres Changes)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.stop_proposals;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.stop_votes;
    exception when duplicate_object then null;
    end;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Extend proxy_rate_limits for 'stop_proposals' (3 req/min per uid)
-- ---------------------------------------------------------------------------
alter table public.proxy_rate_limits
  drop constraint if exists proxy_rate_limits_endpoint_check;

alter table public.proxy_rate_limits
  add constraint proxy_rate_limits_endpoint_check
  check (endpoint in ('routing', 'geocoding', 'pois', 'pois_osm', 'pois_fuel_es', 'stop_proposals'));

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
  if p_endpoint not in ('routing', 'geocoding', 'pois', 'pois_osm', 'pois_fuel_es', 'stop_proposals') then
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

-- ---------------------------------------------------------------------------
-- 6. Internal helper: Insert waypoint sorted ascending by exit_s_m
-- ---------------------------------------------------------------------------
create or replace function public.insert_waypoint_into_group_route(
  p_route_id uuid,
  p_poi_id text,
  p_lat double precision,
  p_lng double precision,
  p_label text,
  p_category text,
  p_exit_s_m double precision
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_route public.group_routes%rowtype;
  v_waypoints jsonb;
  v_new_wp jsonb;
  v_sorted jsonb;
begin
  select *
  into v_route
  from public.group_routes
  where id = p_route_id
  for update;

  if not found then
    raise exception 'VALIDATION_ERROR: Route not found.' using errcode = '22023';
  end if;

  -- If route is already completed, keep it immutable and return existing waypoints
  if v_route.status = 'completed' then
    return v_route.waypoints;
  end if;

  v_waypoints := coalesce(v_route.waypoints, '[]'::jsonb);

  -- Deduplicate by poi_id
  if exists (
    select 1
    from jsonb_array_elements(v_waypoints) as elem
    where elem->>'id' = p_poi_id
  ) then
    return v_waypoints;
  end if;

  v_new_wp := jsonb_build_object(
    'id', p_poi_id,
    'order', 1,
    'lat', p_lat,
    'lng', p_lng,
    'label', p_label,
    'category', p_category,
    'exit_s_m', p_exit_s_m
  );

  -- Append, sort ascending by exit_s_m (existing without exit_s_m keep relative position at end),
  -- and renumber order 1..N
  with combined as (
    select elem, idx
    from jsonb_array_elements(v_waypoints || jsonb_build_array(v_new_wp)) with ordinality as t(elem, idx)
  ),
  ordered as (
    select
      elem,
      row_number() over (
        order by
          coalesce((elem->>'exit_s_m')::double precision, 1e18) asc,
          idx asc
      ) as new_order
    from combined
  )
  select coalesce(
    jsonb_agg(
      jsonb_set(elem, '{order}', to_jsonb(new_order::integer))
      order by new_order asc
    ),
    '[]'::jsonb
  )
  into v_sorted
  from ordered;

  update public.group_routes
  set waypoints = v_sorted
  where id = p_route_id;

  return v_sorted;
end;
$$;

revoke all on function public.insert_waypoint_into_group_route(uuid, text, double precision, double precision, text, text, double precision) from public;
revoke all on function public.insert_waypoint_into_group_route(uuid, text, double precision, double precision, text, text, double precision) from anon, authenticated;
grant execute on function public.insert_waypoint_into_group_route(uuid, text, double precision, double precision, text, text, double precision) to service_role;

-- ---------------------------------------------------------------------------
-- 7. Internal helper: Evaluate tally & quorum using exact integer arithmetic
-- ---------------------------------------------------------------------------
create or replace function public.compute_stop_proposal_tally(
  p_proposal_id uuid,
  p_eligible_voters_count integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_yes_count integer := 0;
  v_no_count integer := 0;
  v_leader_vote text := null;
  v_required integer;
begin
  select
    count(*) filter (where vote = 'yes')::integer,
    count(*) filter (where vote = 'no')::integer,
    max(vote) filter (where is_leader_vote = true)
  into v_yes_count, v_no_count, v_leader_vote
  from public.stop_votes
  where proposal_id = p_proposal_id;

  -- ceil(N * 3 / 4) using exact integer math
  v_required := ((p_eligible_voters_count * 3) + 3) / 4;

  return jsonb_build_object(
    'yes_count', v_yes_count,
    'no_count', v_no_count,
    'eligible_voters_count', p_eligible_voters_count,
    'required_for_consensus', v_required,
    'leader_vote', v_leader_vote
  );
end;
$$;

revoke all on function public.compute_stop_proposal_tally(uuid, integer) from public;
revoke all on function public.compute_stop_proposal_tally(uuid, integer) from anon, authenticated;
grant execute on function public.compute_stop_proposal_tally(uuid, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 8. RPC: resolve_expired_stop_proposal
-- ---------------------------------------------------------------------------
create or replace function public.resolve_expired_stop_proposal(
  p_proposal_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_proposal public.stop_proposals%rowtype;
  v_tally jsonb;
  v_yes_count integer;
  v_no_count integer;
  v_leader_vote text;
  v_n integer;
  v_new_status text;
  v_waypoint_inserted boolean := false;
  v_recalc_status text := 'not_applicable';
begin
  select *
  into v_proposal
  from public.stop_proposals
  where id = p_proposal_id
  for update;

  if not found then
    raise exception 'VALIDATION_ERROR: Stop proposal not found.' using errcode = '22023';
  end if;

  if v_proposal.status <> 'pending' then
    return jsonb_build_object(
      'proposal', to_jsonb(v_proposal),
      'resolved_now', false
    );
  end if;

  if now() < v_proposal.expires_at then
    return jsonb_build_object(
      'proposal', to_jsonb(v_proposal),
      'resolved_now', false
    );
  end if;

  v_tally := public.compute_stop_proposal_tally(v_proposal.id, v_proposal.eligible_voters_count);
  v_yes_count := (v_tally->>'yes_count')::integer;
  v_no_count := (v_tally->>'no_count')::integer;
  v_leader_vote := v_tally->>'leader_vote';
  v_n := v_proposal.eligible_voters_count;

  -- Priority 1: Consensus >= 75% overrides Leader
  if v_yes_count * 4 >= v_n * 3 then
    v_new_status := 'approved';
  elsif v_no_count * 4 >= v_n * 3 then
    v_new_status := 'rejected';
  -- Priority 2: Leader vote arbitrates when consensus was not reached
  elsif v_leader_vote = 'yes' then
    v_new_status := 'approved';
  elsif v_leader_vote = 'no' then
    v_new_status := 'rejected';
  -- Priority 3: Category Q-01 default on timeout
  elsif v_proposal.category in ('fuel', 'rest_area') then
    v_new_status := 'expired_approved';
  else
    v_new_status := 'expired_rejected';
  end if;

  if v_new_status in ('approved', 'expired_approved') then
    perform public.insert_waypoint_into_group_route(
      v_proposal.route_id,
      v_proposal.poi_id,
      v_proposal.lat,
      v_proposal.lng,
      v_proposal.label,
      v_proposal.category,
      v_proposal.exit_s_m
    );
    v_waypoint_inserted := true;
    v_recalc_status := 'pending';
  end if;

  update public.stop_proposals
  set
    status = v_new_status,
    recalc_status = v_recalc_status,
    waypoint_inserted = v_waypoint_inserted,
    closed_at = now()
  where id = v_proposal.id
  returning * into v_proposal;

  return jsonb_build_object(
    'proposal', to_jsonb(v_proposal),
    'resolved_now', true
  );
end;
$$;

revoke all on function public.resolve_expired_stop_proposal(uuid) from public;
revoke all on function public.resolve_expired_stop_proposal(uuid) from anon, authenticated;
grant execute on function public.resolve_expired_stop_proposal(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 9. RPC: create_stop_proposal
-- ---------------------------------------------------------------------------
create or replace function public.create_stop_proposal(
  p_group_id uuid,
  p_route_id uuid,
  p_user_id uuid,
  p_idempotency_key uuid,
  p_category text,
  p_poi_id text,
  p_label text,
  p_lat double precision,
  p_lng double precision,
  p_exit_s_m double precision,
  p_detour_distance_m integer,
  p_detour_duration_sec integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_route public.group_routes%rowtype;
  v_group public.groups%rowtype;
  v_member public.group_members%rowtype;
  v_existing public.stop_proposals%rowtype;
  v_pending_id uuid;
  v_cooldown_exists boolean;
  v_eligible_count integer;
  v_timeout_sec integer := 10;
  v_created public.stop_proposals%rowtype;
begin
  if p_idempotency_key is null then
    raise exception 'VALIDATION_ERROR: Idempotency-Key is required.' using errcode = '22023';
  end if;

  -- Serialize creations per route
  select *
  into v_route
  from public.group_routes
  where id = p_route_id
    and group_id = p_group_id
  for update;

  if not found then
    raise exception 'VALIDATION_ERROR: Route not found for group.' using errcode = '22023';
  end if;

  -- Idempotency-Key replay check
  select *
  into v_existing
  from public.stop_proposals
  where idempotency_key = p_idempotency_key;

  if found then
    if v_existing.proposed_by_user_id = p_user_id and v_existing.route_id = p_route_id then
      return jsonb_build_object(
        'proposal', to_jsonb(v_existing),
        'replayed', true
      );
    else
      raise exception 'VALIDATION_ERROR: Idempotency-Key already used by another user or route.'
        using errcode = '22023';
    end if;
  end if;

  -- Verify claimed membership (copilots are allowed to propose)
  select *
  into v_member
  from public.group_members
  where group_id = p_group_id
    and user_id = p_user_id
    and claim_status = 'claimed'
  limit 1;

  if not found then
    raise exception 'FORBIDDEN_NOT_LEADER: User is not a claimed member of this group.'
      using errcode = '42501';
  end if;

  -- Lazily resolve any expired pending proposal on this route
  for v_pending_id in
    select id
    from public.stop_proposals
    where route_id = p_route_id
      and status = 'pending'
      and expires_at <= now()
  loop
    perform public.resolve_expired_stop_proposal(v_pending_id);
  end loop;

  -- Verify route is active (planning or driving)
  if v_route.status not in ('planning', 'driving') then
    raise exception 'INVALID_ROUTE_TRANSITION: Route is not active.'
      using errcode = 'P0001';
  end if;

  -- Enforce single pending proposal per route
  if exists (
    select 1
    from public.stop_proposals
    where route_id = p_route_id
      and status = 'pending'
  ) then
    raise exception 'INVALID_ROUTE_TRANSITION: Another stop proposal is already pending on this route.'
      using errcode = 'P0001';
  end if;

  -- Enforce 60-second cooldown per (route_id, poi_id) even if previous closed
  select exists (
    select 1
    from public.stop_proposals
    where route_id = p_route_id
      and poi_id = btrim(p_poi_id)
      and created_at > now() - interval '60 seconds'
  ) into v_cooldown_exists;

  if v_cooldown_exists then
    raise exception 'INVALID_ROUTE_TRANSITION: Stop was already proposed in the last 60 seconds.'
      using errcode = 'P0001';
  end if;

  -- Snapshot eligible voters (claimed non-copilot drivers only)
  select count(*)::integer
  into v_eligible_count
  from public.group_members
  where group_id = p_group_id
    and claim_status = 'claimed'
    and is_copilot = false;

  if v_eligible_count < 1 then
    raise exception 'VALIDATION_ERROR: Group has no eligible voters.'
      using errcode = '22023';
  end if;

  -- Optional group vote_timeout_sec (defaults to 10s)
  select *
  into v_group
  from public.groups
  where id = p_group_id;

  if found and (v_group.settings ? 'vote_timeout_sec') then
    v_timeout_sec := greatest(1, least(60, coalesce((v_group.settings->>'vote_timeout_sec')::integer, 10)));
  end if;

  insert into public.stop_proposals (
    group_id,
    route_id,
    proposed_by_member_id,
    proposed_by_user_id,
    idempotency_key,
    category,
    poi_id,
    label,
    lat,
    lng,
    exit_s_m,
    detour_distance_m,
    detour_duration_sec,
    eligible_voters_count,
    status,
    recalc_status,
    waypoint_inserted,
    created_at,
    expires_at
  )
  values (
    p_group_id,
    p_route_id,
    v_member.id,
    p_user_id,
    p_idempotency_key,
    p_category,
    btrim(p_poi_id),
    btrim(p_label),
    p_lat,
    p_lng,
    p_exit_s_m,
    p_detour_distance_m,
    p_detour_duration_sec,
    v_eligible_count,
    'pending',
    'not_applicable',
    false,
    now(),
    now() + make_interval(secs => v_timeout_sec)
  )
  returning * into v_created;

  return jsonb_build_object(
    'proposal', to_jsonb(v_created),
    'replayed', false
  );
end;
$$;

revoke all on function public.create_stop_proposal(uuid, uuid, uuid, uuid, text, text, text, double precision, double precision, double precision, integer, integer) from public;
revoke all on function public.create_stop_proposal(uuid, uuid, uuid, uuid, text, text, text, double precision, double precision, double precision, integer, integer) from anon, authenticated;
grant execute on function public.create_stop_proposal(uuid, uuid, uuid, uuid, text, text, text, double precision, double precision, double precision, integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 10. RPC: cast_stop_vote
-- ---------------------------------------------------------------------------
create or replace function public.cast_stop_vote(
  p_proposal_id uuid,
  p_user_id uuid,
  p_vote text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_proposal public.stop_proposals%rowtype;
  v_member public.group_members%rowtype;
  v_vote_row public.stop_votes%rowtype;
  v_tally jsonb;
  v_yes_count integer;
  v_no_count integer;
  v_leader_vote text;
  v_n integer;
  v_remaining integer;
  v_yes_possible boolean;
  v_no_possible boolean;
  v_new_status text := null;
  v_expired_res jsonb;
begin
  if p_vote not in ('yes', 'no') then
    raise exception 'VALIDATION_ERROR: Vote must be yes or no.' using errcode = '22023';
  end if;

  select *
  into v_proposal
  from public.stop_proposals
  where id = p_proposal_id
  for update;

  if not found then
    raise exception 'VALIDATION_ERROR: Stop proposal not found.' using errcode = '22023';
  end if;

  select *
  into v_member
  from public.group_members
  where group_id = v_proposal.group_id
    and user_id = p_user_id
    and claim_status = 'claimed'
  limit 1;

  if not found then
    raise exception 'FORBIDDEN_NOT_LEADER: User is not a claimed member of this group.'
      using errcode = '42501';
  end if;

  if v_member.is_copilot then
    raise exception 'FORBIDDEN_COPILOT_VOTE: Copilots cannot vote on stop proposals.'
      using errcode = '42501';
  end if;

  -- Lazy expiry: return structured outcome WITHOUT raising so the UPDATE commits
  if v_proposal.status = 'pending' and now() >= v_proposal.expires_at then
    v_expired_res := public.resolve_expired_stop_proposal(v_proposal.id);
    return jsonb_build_object(
      'outcome', 'expired_and_closed',
      'error_code', 'PROPOSAL_ALREADY_CLOSED',
      'proposal', v_expired_res->'proposal'
    );
  end if;

  if v_proposal.status <> 'pending' then
    raise exception 'PROPOSAL_ALREADY_CLOSED: Stop proposal is already closed.'
      using errcode = 'P0001';
  end if;

  -- Idempotent UPSERT of member vote
  insert into public.stop_votes (
    proposal_id,
    group_id,
    member_id,
    user_id,
    vote,
    is_leader_vote,
    created_at,
    updated_at
  )
  values (
    v_proposal.id,
    v_proposal.group_id,
    v_member.id,
    p_user_id,
    p_vote,
    v_member.role = 'leader',
    now(),
    now()
  )
  on conflict (proposal_id, member_id)
  do update set
    vote = excluded.vote,
    is_leader_vote = excluded.is_leader_vote,
    updated_at = now()
  returning * into v_vote_row;

  -- Re-evaluate tally with exact integer arithmetic
  v_tally := public.compute_stop_proposal_tally(v_proposal.id, v_proposal.eligible_voters_count);
  v_yes_count := (v_tally->>'yes_count')::integer;
  v_no_count := (v_tally->>'no_count')::integer;
  v_leader_vote := v_tally->>'leader_vote';
  v_n := v_proposal.eligible_voters_count;
  v_remaining := greatest(0, v_n - v_yes_count - v_no_count);

  -- Priority 1: Consensus >= 75% always prevails over Leader
  if v_yes_count * 4 >= v_n * 3 then
    v_new_status := 'approved';
  elsif v_no_count * 4 >= v_n * 3 then
    v_new_status := 'rejected';
  -- Priority 2: Leader arbitrates ONLY when >= 75% consensus is no longer mathematically reachable
  elsif v_leader_vote is not null then
    v_yes_possible := ((v_yes_count + v_remaining) * 4) >= (v_n * 3);
    v_no_possible := ((v_no_count + v_remaining) * 4) >= (v_n * 3);
    if not v_yes_possible and not v_no_possible then
      v_new_status := case when v_leader_vote = 'yes' then 'approved' else 'rejected' end;
    end if;
  end if;

  if v_new_status is not null then
    if v_new_status = 'approved' then
      perform public.insert_waypoint_into_group_route(
        v_proposal.route_id,
        v_proposal.poi_id,
        v_proposal.lat,
        v_proposal.lng,
        v_proposal.label,
        v_proposal.category,
        v_proposal.exit_s_m
      );
      update public.stop_proposals
      set
        status = v_new_status,
        recalc_status = 'pending',
        waypoint_inserted = true,
        closed_at = now()
      where id = v_proposal.id
      returning * into v_proposal;
    else
      update public.stop_proposals
      set
        status = v_new_status,
        recalc_status = 'not_applicable',
        waypoint_inserted = false,
        closed_at = now()
      where id = v_proposal.id
      returning * into v_proposal;
    end if;
  end if;

  return jsonb_build_object(
    'outcome', 'voted',
    'vote', to_jsonb(v_vote_row),
    'proposal', to_jsonb(v_proposal),
    'tally', v_tally
  );
end;
$$;

revoke all on function public.cast_stop_vote(uuid, uuid, text) from public;
revoke all on function public.cast_stop_vote(uuid, uuid, text) from anon, authenticated;
grant execute on function public.cast_stop_vote(uuid, uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 11. RPC: expire_due_stop_proposals (pg_cron safety net)
-- ---------------------------------------------------------------------------
create or replace function public.expire_due_stop_proposals()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_count integer := 0;
begin
  for v_id in
    select id
    from public.stop_proposals
    where status = 'pending'
      and expires_at <= now()
    order by expires_at asc
    limit 100
  loop
    perform public.resolve_expired_stop_proposal(v_id);
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.expire_due_stop_proposals() from public;
revoke all on function public.expire_due_stop_proposals() from anon, authenticated;
grant execute on function public.expire_due_stop_proposals() to service_role;

-- ---------------------------------------------------------------------------
-- 12. RPCs: apply_recalculated_group_route & mark_proposal_recalc_failed
-- ---------------------------------------------------------------------------
create or replace function public.apply_recalculated_group_route(
  p_proposal_id uuid,
  p_polyline text,
  p_distance_m integer,
  p_eta_sec integer,
  p_provider text,
  p_degraded boolean,
  p_unapplied_exclusions text[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_proposal public.stop_proposals%rowtype;
  v_route public.group_routes%rowtype;
begin
  select *
  into v_proposal
  from public.stop_proposals
  where id = p_proposal_id
  for update;

  if not found then
    raise exception 'VALIDATION_ERROR: Stop proposal not found.' using errcode = '22023';
  end if;

  if v_proposal.status not in ('approved', 'expired_approved') then
    raise exception 'INVALID_ROUTE_TRANSITION: Proposal is not in an approved state.'
      using errcode = 'P0001';
  end if;

  select *
  into v_route
  from public.group_routes
  where id = v_proposal.route_id
  for update;

  if found and v_route.status <> 'completed' then
    update public.group_routes
    set
      polyline = p_polyline,
      distance_m = p_distance_m,
      eta_sec = p_eta_sec,
      provider = p_provider,
      degraded = coalesce(p_degraded, false),
      unapplied_exclusions = coalesce(p_unapplied_exclusions, '{}'::text[])
    where id = v_route.id;
  end if;

  update public.stop_proposals
  set recalc_status = 'ok'
  where id = v_proposal.id
  returning * into v_proposal;

  return to_jsonb(v_proposal);
end;
$$;

revoke all on function public.apply_recalculated_group_route(uuid, text, integer, integer, text, boolean, text[]) from public;
revoke all on function public.apply_recalculated_group_route(uuid, text, integer, integer, text, boolean, text[]) from anon, authenticated;
grant execute on function public.apply_recalculated_group_route(uuid, text, integer, integer, text, boolean, text[]) to service_role;

create or replace function public.mark_proposal_recalc_failed(
  p_proposal_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_proposal public.stop_proposals%rowtype;
begin
  select *
  into v_proposal
  from public.stop_proposals
  where id = p_proposal_id
  for update;

  if not found then
    raise exception 'VALIDATION_ERROR: Stop proposal not found.' using errcode = '22023';
  end if;

  if v_proposal.status not in ('approved', 'expired_approved') then
    raise exception 'INVALID_ROUTE_TRANSITION: Proposal is not in an approved state.'
      using errcode = 'P0001';
  end if;

  update public.stop_proposals
  set recalc_status = 'failed'
  where id = v_proposal.id
  returning * into v_proposal;

  return to_jsonb(v_proposal);
end;
$$;

revoke all on function public.mark_proposal_recalc_failed(uuid) from public;
revoke all on function public.mark_proposal_recalc_failed(uuid) from anon, authenticated;
grant execute on function public.mark_proposal_recalc_failed(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 13. Optional pg_cron safety net (guarded)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('expire_due_stop_proposals_job')
    where exists (
      select 1 from cron.job where jobname = 'expire_due_stop_proposals_job'
    );
    perform cron.schedule(
      'expire_due_stop_proposals_job',
      '* * * * *',
      'select public.expire_due_stop_proposals();'
    );
  end if;
exception when others then
  null;
end;
$$;
