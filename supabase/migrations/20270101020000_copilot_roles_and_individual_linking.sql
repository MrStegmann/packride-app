-- Allow pre-registering unclaimed copilot seats, choosing pilot/copilot on join,
-- and letting copilots & pilots link/unlink individually without the group leader.

-- ---------------------------------------------------------------------------
-- 1. Allow leader to insert unclaimed seats with is_copilot = true or false
-- ---------------------------------------------------------------------------
drop policy if exists "group_members_insert_unclaimed_by_leader" on public.group_members;
create policy "group_members_insert_unclaimed_by_leader"
  on public.group_members for insert
  to authenticated
  with check (
    public.is_group_leader(group_id)
    and claim_status = 'unclaimed'
    and role = 'member'
    and user_id is null
  );

-- ---------------------------------------------------------------------------
-- 2. Include is_copilot in invitation preview unclaimed_seats
-- ---------------------------------------------------------------------------
create or replace function public.get_group_invitation_preview(p_group_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_group public.groups;
  v_leader_name text;
  v_is_member boolean;
  v_seats jsonb;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED: Authentication required.' using errcode = '42501';
  end if;

  select * into v_group
  from public.groups
  where id = p_group_id;

  if not found then
    raise exception 'VALIDATION_ERROR: Group not found.' using errcode = '22023';
  end if;

  select gm.display_name into v_leader_name
  from public.group_members gm
  where gm.group_id = p_group_id
    and gm.role = 'leader'
  limit 1;

  select exists (
    select 1
    from public.group_members gm
    where gm.group_id = p_group_id
      and gm.user_id = v_uid
      and gm.claim_status = 'claimed'
  ) into v_is_member;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', gm.id,
        'display_name', gm.display_name,
        'marker_color', gm.marker_color,
        'is_copilot', gm.is_copilot
      ) order by gm.joined_at asc
    ),
    '[]'::jsonb
  ) into v_seats
  from public.group_members gm
  where gm.group_id = p_group_id
    and gm.claim_status = 'unclaimed';

  return jsonb_build_object(
    'group_id', v_group.id,
    'name', v_group.name,
    'status', v_group.status,
    'leader_display_name', coalesce(v_leader_name, 'Líder'),
    'unclaimed_seats', v_seats,
    'is_already_member', v_is_member
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Update join_group to accept optional p_is_copilot
-- ---------------------------------------------------------------------------
drop function if exists public.join_group(uuid, text, uuid, uuid);

create or replace function public.join_group(
  p_group_id uuid,
  p_display_name text,
  p_claim_member_id uuid default null,
  p_vehicle_id uuid default null,
  p_is_copilot boolean default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_group public.groups;
  v_member public.group_members;
  v_clean_display text := btrim(coalesce(p_display_name, ''));
  v_color text;
  v_final_is_copilot boolean;
  v_final_vehicle_id uuid;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED: Authentication required.' using errcode = '42501';
  end if;

  if char_length(v_clean_display) < 1 or char_length(v_clean_display) > 80 then
    raise exception 'VALIDATION_ERROR: Display name must be 1..80 characters.' using errcode = '22023';
  end if;

  select * into v_group
  from public.groups
  where id = p_group_id
  for update;

  if not found then
    raise exception 'VALIDATION_ERROR: Group not found.' using errcode = '22023';
  end if;

  -- Idempotency check: if already a claimed member, return existing record
  select * into v_member
  from public.group_members
  where group_id = p_group_id
    and user_id = v_uid
    and claim_status = 'claimed';

  if found then
    return jsonb_build_object(
      'already_member', true,
      'member', to_jsonb(v_member)
    );
  end if;

  if v_group.status = 'archived' then
    raise exception 'VALIDATION_ERROR: Cannot join an archived group.' using errcode = '22023';
  end if;

  perform set_config('packride.in_group_rpc', '1', true);

  if p_claim_member_id is not null then
    select * into v_member
    from public.group_members
    where id = p_claim_member_id
      and group_id = p_group_id
    for update;

    if not found then
      raise exception 'VALIDATION_ERROR: Seat not found in group.' using errcode = '22023';
    end if;

    if v_member.claim_status <> 'unclaimed' then
      raise exception 'VALIDATION_ERROR: Seat is already claimed.' using errcode = '22023';
    end if;

    v_final_is_copilot := coalesce(p_is_copilot, v_member.is_copilot);

    -- Copilots do not bring their own vehicle; preserve a pre-linked pilot vehicle if already set on a copilot seat.
    if v_final_is_copilot then
      v_final_vehicle_id := case when v_member.is_copilot then v_member.vehicle_id else null end;
    else
      v_final_vehicle_id := coalesce(p_vehicle_id, case when v_member.is_copilot then null else v_member.vehicle_id end);
    end if;

    update public.group_members
    set
      user_id = v_uid,
      claim_status = 'claimed',
      display_name = v_clean_display,
      is_copilot = v_final_is_copilot,
      vehicle_id = v_final_vehicle_id,
      updated_at = now()
    where id = p_claim_member_id
    returning * into v_member;
  else
    v_color := public.pick_group_marker_color(p_group_id);
    v_final_is_copilot := coalesce(p_is_copilot, false);
    v_final_vehicle_id := case when v_final_is_copilot then null else p_vehicle_id end;

    insert into public.group_members (
      group_id, user_id, vehicle_id, display_name,
      role, claim_status, is_copilot, marker_color
    )
    values (
      p_group_id, v_uid, v_final_vehicle_id, v_clean_display,
      'member', 'claimed', v_final_is_copilot, v_color
    )
    returning * into v_member;
  end if;

  perform set_config('packride.in_group_rpc', '0', true);

  return jsonb_build_object(
    'already_member', false,
    'member', to_jsonb(v_member)
  );
end;
$$;

revoke all on function public.join_group(uuid, text, uuid, uuid, boolean) from public, anon;
grant execute on function public.join_group(uuid, text, uuid, uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Update set_member_copilot to allow:
--    - Group leader managing any non-leader member (claimed or unclaimed seat)
--    - Self (non-leader) linking/unlinking themselves or switching pilot/copilot
--    - Pilot (non-copilot with a vehicle) linking/unlinking a copilot to/from their own vehicle
-- ---------------------------------------------------------------------------
create or replace function public.set_member_copilot(
  p_group_id uuid,
  p_member_id uuid,
  p_vehicle_id uuid default null,
  p_is_copilot boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_group public.groups;
  v_caller public.group_members;
  v_target public.group_members;
  v_is_leader boolean;
  v_is_self boolean;
  v_is_pilot_managing_own_vehicle boolean;
  v_existing_copilot uuid;
  v_pilot_vehicle_exists boolean;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED: Authentication required.' using errcode = '42501';
  end if;

  select * into v_group
  from public.groups
  where id = p_group_id
  for update;

  if not found then
    raise exception 'VALIDATION_ERROR: Group not found.' using errcode = '22023';
  end if;

  if v_group.status = 'archived' then
    raise exception 'VALIDATION_ERROR: Cannot modify copilots in an archived group.'
      using errcode = '22023';
  end if;

  select * into v_caller
  from public.group_members
  where group_id = p_group_id
    and user_id = v_uid
    and claim_status = 'claimed';

  if not found then
    raise exception 'FORBIDDEN_NOT_LEADER: Not a member of this group.'
      using errcode = '42501';
  end if;

  select * into v_target
  from public.group_members
  where id = p_member_id
    and group_id = p_group_id
  for update;

  if not found then
    raise exception 'VALIDATION_ERROR: Member not found in group.' using errcode = '22023';
  end if;

  if p_is_copilot and v_target.role = 'leader' then
    raise exception 'VALIDATION_ERROR: The group leader cannot be assigned as copilot.'
      using errcode = '22023';
  end if;

  v_is_leader := (v_group.leader_id = v_uid);
  v_is_self := (v_target.user_id is not null and v_target.user_id = v_uid and v_target.role <> 'leader');
  v_is_pilot_managing_own_vehicle := (
    v_caller.is_copilot = false
    and v_caller.vehicle_id is not null
    and v_target.role <> 'leader'
    and (
      (p_is_copilot = true and p_vehicle_id is not null and p_vehicle_id = v_caller.vehicle_id)
      or (p_is_copilot = true and p_vehicle_id is null and v_target.vehicle_id = v_caller.vehicle_id)
      or (p_is_copilot = false and v_target.vehicle_id = v_caller.vehicle_id)
    )
  );

  if not (v_is_leader or v_is_self or v_is_pilot_managing_own_vehicle) then
    raise exception 'FORBIDDEN_NOT_LEADER: You do not have permission to manage this copilot link.'
      using errcode = '42501';
  end if;

  if p_is_copilot and p_vehicle_id is not null then
    select exists (
      select 1
      from public.group_members gm
      where gm.group_id = p_group_id
        and gm.vehicle_id = p_vehicle_id
        and gm.is_copilot = false
    ) into v_pilot_vehicle_exists;

    if not v_pilot_vehicle_exists then
      raise exception 'VALIDATION_ERROR: Selected vehicle does not belong to a pilot in this group.'
        using errcode = '22023';
    end if;
  end if;

  perform set_config('packride.in_group_rpc', '1', true);

  if p_is_copilot then
    if p_vehicle_id is not null then
      select id into v_existing_copilot
      from public.group_members
      where group_id = p_group_id
        and vehicle_id = p_vehicle_id
        and is_copilot = true
        and id <> p_member_id
      limit 1;

      if v_existing_copilot is not null then
        raise exception 'COPILOT_LIMIT_REACHED: Vehicle already has a copilot in this group.'
          using errcode = '23505',
                constraint = 'group_members_one_copilot_per_vehicle_idx';
      end if;
    end if;

    update public.group_members
    set
      is_copilot = true,
      vehicle_id = p_vehicle_id,
      updated_at = now()
    where id = p_member_id
    returning * into v_target;
  else
    update public.group_members
    set
      is_copilot = false,
      vehicle_id = case when v_target.is_copilot then null else v_target.vehicle_id end,
      updated_at = now()
    where id = p_member_id
    returning * into v_target;
  end if;

  perform set_config('packride.in_group_rpc', '0', true);

  return jsonb_build_object('member', to_jsonb(v_target));
end;
$$;

revoke all on function public.set_member_copilot(uuid, uuid, uuid, boolean) from public, anon;
grant execute on function public.set_member_copilot(uuid, uuid, uuid, boolean) to authenticated;
