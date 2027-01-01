-- Allow group lobby actions (transfer_leader, set_member_copilot, leave_group,
-- and deleting unclaimed seats) when groups.status = 'driving', because the
-- client now gates these controls using live GPS motion detection (isGpsDriving)
-- rather than the trip-level status flag alone.
-- Direct PostgREST updates to privileged columns remain blocked (42501).

create or replace function public.trg_group_members_before_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_in_rpc boolean := coalesce(current_setting('packride.in_group_rpc', true), '') = '1';
  v_group_status text;
begin
  -- Block claimed -> unclaimed always
  if old.claim_status = 'claimed' and new.claim_status = 'unclaimed' then
    raise exception 'VALIDATION_ERROR: Cannot revert claimed member to unclaimed.'
      using errcode = '22023';
  end if;

  select status into v_group_status
  from public.groups
  where id = old.group_id;

  if v_group_status = 'archived' and not v_in_rpc then
    raise exception 'VALIDATION_ERROR: Archived group is read-only.'
      using errcode = '22023';
  end if;

  if not v_in_rpc then
    if new.role is distinct from old.role
       or new.is_copilot is distinct from old.is_copilot
       or new.user_id is distinct from old.user_id
       or new.group_id is distinct from old.group_id
       or new.claim_status is distinct from old.claim_status
       or new.is_hidden_on_map is distinct from old.is_hidden_on_map then
      raise exception 'VALIDATION_ERROR: Privileged member columns can only be modified via RPC.'
        using errcode = '42501';
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.trg_group_members_before_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_in_rpc boolean := coalesce(current_setting('packride.in_group_rpc', true), '') = '1';
  v_group_status text;
begin
  if not v_in_rpc then
    if old.claim_status = 'claimed' then
      raise exception 'VALIDATION_ERROR: Claimed members cannot be deleted; use leave_group.'
        using errcode = '22023';
    end if;

    select status into v_group_status
    from public.groups
    where id = old.group_id;

    if v_group_status = 'archived' then
      raise exception 'VALIDATION_ERROR: Cannot remove seats from an archived group.'
        using errcode = '22023';
    end if;
  end if;

  return old;
end;
$$;

create or replace function public.transfer_leader(
  p_group_id uuid,
  p_new_leader_member_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_group public.groups;
  v_target public.group_members;
  v_previous_leader_id uuid;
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

  if v_group.leader_id <> v_uid then
    raise exception 'FORBIDDEN_NOT_LEADER: Only the group leader can transfer leadership.'
      using errcode = '42501';
  end if;

  if v_group.status = 'archived' then
    raise exception 'VALIDATION_ERROR: Cannot transfer leadership in an archived group.'
      using errcode = '22023';
  end if;

  select * into v_target
  from public.group_members
  where id = p_new_leader_member_id
    and group_id = p_group_id
  for update;

  if not found then
    raise exception 'VALIDATION_ERROR: Target member not found in group.'
      using errcode = '22023';
  end if;

  if v_target.claim_status <> 'claimed' or v_target.user_id is null then
    raise exception 'VALIDATION_ERROR: Cannot transfer leadership to an unclaimed seat.'
      using errcode = '22023';
  end if;

  if v_target.is_copilot then
    raise exception 'VALIDATION_ERROR: A copilot cannot become group leader.'
      using errcode = '22023';
  end if;

  if v_target.user_id = v_uid then
    return jsonb_build_object(
      'group_id', p_group_id,
      'previous_leader_id', v_uid,
      'leader_id', v_uid
    );
  end if;

  v_previous_leader_id := v_group.leader_id;

  perform set_config('packride.in_group_rpc', '1', true);

  -- Demote old leader first to respect group_members_one_leader_per_group_idx
  update public.group_members
  set role = 'member', updated_at = now()
  where group_id = p_group_id
    and role = 'leader';

  update public.group_members
  set role = 'leader', updated_at = now()
  where id = v_target.id;

  update public.groups
  set leader_id = v_target.user_id, updated_at = now()
  where id = p_group_id;

  perform set_config('packride.in_group_rpc', '0', true);

  return jsonb_build_object(
    'group_id', p_group_id,
    'previous_leader_id', v_previous_leader_id,
    'leader_id', v_target.user_id
  );
end;
$$;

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
  v_target public.group_members;
  v_existing_copilot uuid;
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

  if v_group.leader_id <> v_uid then
    raise exception 'FORBIDDEN_NOT_LEADER: Only the group leader can manage copilots.'
      using errcode = '42501';
  end if;

  if v_group.status = 'archived' then
    raise exception 'VALIDATION_ERROR: Cannot modify copilots in an archived group.'
      using errcode = '22023';
  end if;

  select * into v_target
  from public.group_members
  where id = p_member_id
    and group_id = p_group_id
  for update;

  if not found then
    raise exception 'VALIDATION_ERROR: Member not found in group.' using errcode = '22023';
  end if;

  if v_target.claim_status <> 'claimed' then
    raise exception 'VALIDATION_ERROR: Unclaimed seat cannot be assigned as copilot.'
      using errcode = '22023';
  end if;

  if p_is_copilot and v_target.role = 'leader' then
    raise exception 'VALIDATION_ERROR: The group leader cannot be assigned as copilot.'
      using errcode = '22023';
  end if;

  if p_is_copilot and p_vehicle_id is null then
    raise exception 'VALIDATION_ERROR: vehicle_id is required when assigning a copilot.'
      using errcode = '22023';
  end if;

  perform set_config('packride.in_group_rpc', '1', true);

  if p_is_copilot then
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
      updated_at = now()
    where id = p_member_id
    returning * into v_target;
  end if;

  perform set_config('packride.in_group_rpc', '0', true);

  return jsonb_build_object('member', to_jsonb(v_target));
end;
$$;

create or replace function public.leave_group(p_group_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_group public.groups;
  v_caller public.group_members;
  v_successor public.group_members;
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
    raise exception 'VALIDATION_ERROR: Group is already archived.' using errcode = '22023';
  end if;

  select * into v_caller
  from public.group_members
  where group_id = p_group_id
    and user_id = v_uid
    and claim_status = 'claimed'
  for update;

  if not found then
    raise exception 'VALIDATION_ERROR: Caller is not a claimed member of this group.'
      using errcode = '22023';
  end if;

  perform set_config('packride.in_group_rpc', '1', true);

  if v_caller.role = 'leader' then
    -- Look for oldest claimed non-copilot other than caller
    select * into v_successor
    from public.group_members
    where group_id = p_group_id
      and id <> v_caller.id
      and claim_status = 'claimed'
      and is_copilot = false
      and user_id is not null
    order by joined_at asc, id asc
    limit 1
    for update;

    if found then
      delete from public.group_members where id = v_caller.id;

      update public.group_members
      set role = 'leader', updated_at = now()
      where id = v_successor.id;

      update public.groups
      set leader_id = v_successor.user_id, updated_at = now()
      where id = p_group_id;

      perform set_config('packride.in_group_rpc', '0', true);

      return jsonb_build_object(
        'group_status', v_group.status,
        'new_leader_id', v_successor.user_id,
        'archived', false
      );
    else
      -- No eligible successor (nobody else or only Copilots remain) -> archive group
      update public.groups
      set status = 'archived', updated_at = now()
      where id = p_group_id;

      delete from public.group_members where id = v_caller.id;

      perform set_config('packride.in_group_rpc', '0', true);

      return jsonb_build_object(
        'group_status', 'archived',
        'new_leader_id', null,
        'archived', true
      );
    end if;
  else
    delete from public.group_members where id = v_caller.id;

    perform set_config('packride.in_group_rpc', '0', true);

    return jsonb_build_object(
      'group_status', v_group.status,
      'new_leader_id', null,
      'archived', false
    );
  end if;
end;
$$;
