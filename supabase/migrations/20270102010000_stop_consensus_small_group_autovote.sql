-- FEAT-008 follow-up fix:
-- 1. Proposer automatically casts a 'yes' vote on creation (non-copilot drivers).
-- 2. Proposer cannot re-vote / change their automatic vote in cast_stop_vote.
-- 3. Small-group quorum:
--    - N = 1: required = 1
--    - N = 2: live voting waits for the second driver (2-0 approves, 1-1 leader arbitrates);
--             at expiration with 1-0 (only proposer voted), leader arbitrates if leader voted,
--             otherwise approves (expired_approved) as minimum reached.
--    - N = 3: required = 2 (2/3 majority instead of 100% unanimity)
--    - N >= 4: required = ceil(N * 3 / 4)
-- 4. mark_proposal_recalc_failed removes the unrouted waypoint so the route stays unmodified.

-- ---------------------------------------------------------------------------
-- 1. Helper: compute_stop_proposal_tally (updated quorum math for small groups)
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

  if p_eligible_voters_count <= 1 then
    v_required := 1;
  elsif p_eligible_voters_count = 2 then
    -- Both drivers must be able to weigh in during live voting;
    -- tie (1-1) is resolved by leader arbitration; expiry with 1-0 approves.
    v_required := 2;
  elsif p_eligible_voters_count = 3 then
    -- 2/3 majority for 3-rider groups instead of requiring unanimity.
    v_required := 2;
  else
    -- ceil(N * 3 / 4) using exact integer math for N >= 4.
    v_required := ((p_eligible_voters_count * 3) + 3) / 4;
  end if;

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
-- 2. RPC: create_stop_proposal (auto-vote 'yes' for non-copilot proposer)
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

  -- Automatically record 'yes' for the proposer (if they are a driver / eligible voter).
  if not v_member.is_copilot then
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
      v_created.id,
      p_group_id,
      v_member.id,
      p_user_id,
      'yes',
      v_member.role = 'leader',
      now(),
      now()
    )
    on conflict (proposal_id, member_id) do nothing;
  end if;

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
-- 3. RPC: resolve_expired_stop_proposal (small-group minimum quorum on expiry)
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
  v_required integer;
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
  v_required := (v_tally->>'required_for_consensus')::integer;
  v_leader_vote := v_tally->>'leader_vote';
  v_n := v_proposal.eligible_voters_count;

  -- Priority 1: Consensus overrides Leader
  if v_yes_count >= v_required then
    v_new_status := 'approved';
  elsif v_no_count >= v_required then
    v_new_status := 'rejected';
  -- Priority 2: Leader vote arbitrates when consensus was not reached
  elsif v_leader_vote = 'yes' then
    v_new_status := 'approved';
  elsif v_leader_vote = 'no' then
    v_new_status := 'rejected';
  -- Priority 3: For small groups (N = 2), 1-0 (proposer auto-yes, peer silent) meets minimum
  elsif v_n = 2 and v_yes_count > v_no_count then
    v_new_status := 'expired_approved';
  -- Priority 4: Category Q-01 default on timeout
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
-- 4. RPC: cast_stop_vote (block proposer re-vote + updated quorum)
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
  v_required integer;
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

  -- Proposer already auto-voted 'yes' on creation.
  if v_member.id = v_proposal.proposed_by_member_id then
    raise exception 'VALIDATION_ERROR: Proposal author already voted automatically.'
      using errcode = '22023';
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
  v_required := (v_tally->>'required_for_consensus')::integer;
  v_leader_vote := v_tally->>'leader_vote';
  v_n := v_proposal.eligible_voters_count;
  v_remaining := greatest(0, v_n - v_yes_count - v_no_count);

  -- Priority 1: Consensus always prevails over Leader
  if v_yes_count >= v_required then
    v_new_status := 'approved';
  elsif v_no_count >= v_required then
    v_new_status := 'rejected';
  -- Priority 2: Leader arbitrates ONLY when consensus is no longer mathematically reachable
  elsif v_leader_vote is not null then
    v_yes_possible := (v_yes_count + v_remaining) >= v_required;
    v_no_possible := (v_no_count + v_remaining) >= v_required;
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
-- 5. RPC: mark_proposal_recalc_failed (remove waypoint so route is untouched)
-- ---------------------------------------------------------------------------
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
  v_route public.group_routes%rowtype;
  v_cleaned jsonb;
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

  -- Remove the inserted waypoint from group_routes so the active route stays unmodified.
  if v_proposal.waypoint_inserted then
    select *
    into v_route
    from public.group_routes
    where id = v_proposal.route_id
    for update;

    if found and v_route.status <> 'completed' then
      with remaining as (
        select
          elem,
          row_number() over (
            order by coalesce((elem->>'order')::integer, 1000000) asc, idx asc
          ) as new_order
        from jsonb_array_elements(coalesce(v_route.waypoints, '[]'::jsonb)) with ordinality as t(elem, idx)
        where elem->>'id' is distinct from v_proposal.poi_id
      )
      select coalesce(
        jsonb_agg(
          jsonb_set(elem, '{order}', to_jsonb(new_order::integer))
          order by new_order asc
        ),
        '[]'::jsonb
      )
      into v_cleaned
      from remaining;

      update public.group_routes
      set waypoints = v_cleaned
      where id = v_route.id;
    end if;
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
