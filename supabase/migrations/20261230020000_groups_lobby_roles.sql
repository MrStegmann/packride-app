-- FEAT-003: Grupos, Lobby, Roles e Invitaciones
-- Tables: public.groups, public.group_members
-- Security: Strict non-recursive RLS, safety triggers, and atomic SECURITY DEFINER RPCs.

-- ---------------------------------------------------------------------------
-- 1. Tables & Constraints
-- ---------------------------------------------------------------------------
create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  status text not null default 'planning' check (status in ('planning', 'driving', 'archived')),
  created_by uuid not null references public.profiles(id),
  leader_id uuid not null references public.profiles(id),
  budget_note text null check (budget_note is null or char_length(budget_note) <= 60),
  settings jsonb not null default '{
    "stop_frequency_km": 100,
    "auto_suggest_fuel_on_limit": true,
    "snooze_interval_km": 15,
    "snooze_interval_min": 15,
    "max_snoozes": 3,
    "lagging_threshold_km": 2,
    "lagging_threshold_min": 2,
    "off_route_leader_alert_km": 3,
    "vote_timeout_sec": 10,
    "default_poi_categories": ["fuel", "rest_area"]
  }'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists groups_status_idx on public.groups (status);
create index if not exists groups_leader_id_idx on public.groups (leader_id);

create table if not exists public.group_members (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid null references public.profiles(id) on delete set null,
  vehicle_id uuid null references public.vehicles(id) on delete set null,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 80),
  role text not null default 'member' check (role in ('leader', 'member')),
  claim_status text not null default 'unclaimed' check (claim_status in ('unclaimed', 'claimed')),
  is_copilot boolean not null default false,
  marker_color text not null check (marker_color in (
    '#E53935', '#1E88E5', '#43A047', '#FB8C00', '#8E24AA',
    '#00ACC1', '#FDD835', '#D81B60', '#546E7A'
  )),
  is_hidden_on_map boolean not null default false,
  joined_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint group_members_unclaimed_check check (
    (claim_status = 'unclaimed' and user_id is null and role = 'member')
    or (claim_status = 'claimed')
  ),
  constraint group_members_leader_not_copilot_check check (
    not (role = 'leader' and is_copilot = true)
  )
);

-- One claimed membership per (group_id, user_id)
create unique index if not exists group_members_unique_user_per_group_idx
  on public.group_members (group_id, user_id)
  where user_id is not null;

-- Exactly one leader per group
create unique index if not exists group_members_one_leader_per_group_idx
  on public.group_members (group_id)
  where role = 'leader';

-- Max 1 Copilot per (group_id, vehicle_id)
create unique index if not exists group_members_one_copilot_per_vehicle_idx
  on public.group_members (group_id, vehicle_id)
  where is_copilot = true and vehicle_id is not null;

create index if not exists group_members_group_id_idx on public.group_members (group_id);
create index if not exists group_members_user_id_idx
  on public.group_members (user_id)
  where user_id is not null;

-- Enable Realtime Postgres Changes for groups & group_members if publication exists
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.groups;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.group_members;
    exception when duplicate_object then null;
    end;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Non-recursive RLS helper functions
-- ---------------------------------------------------------------------------
create or replace function public.is_group_member(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.group_members gm
    where gm.group_id = p_group_id
      and gm.user_id = (select auth.uid())
      and gm.claim_status = 'claimed'
  );
$$;

create or replace function public.is_group_leader(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.groups g
    where g.id = p_group_id
      and g.leader_id = (select auth.uid())
  );
$$;

-- ---------------------------------------------------------------------------
-- 3. Safety triggers (updated_at, driving lock, claimed->unclaimed, privileged columns)
-- ---------------------------------------------------------------------------
create or replace function public.trg_groups_before_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_in_rpc boolean := coalesce(current_setting('packride.in_group_rpc', true), '') = '1';
begin
  if old.status = 'archived' then
    raise exception 'VALIDATION_ERROR: Archived group is read-only.'
      using errcode = '22023';
  end if;

  if not v_in_rpc then
    if new.leader_id is distinct from old.leader_id then
      if old.status = 'driving' then
        raise exception 'LEADER_CHANGE_BLOCKED_DRIVING: Cannot change leader while driving.'
          using errcode = 'P0001';
      end if;
      raise exception 'FORBIDDEN_NOT_LEADER: Leader changes must use transfer_leader RPC.'
        using errcode = '42501';
    end if;

    if new.created_by is distinct from old.created_by then
      raise exception 'VALIDATION_ERROR: created_by is immutable.'
        using errcode = '22023';
    end if;

    if new.status is distinct from old.status then
      raise exception 'VALIDATION_ERROR: status changes must use dedicated RPC.'
        using errcode = '22023';
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_groups_before_update on public.groups;
create trigger trg_groups_before_update
  before update on public.groups
  for each row execute function public.trg_groups_before_update();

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
      if v_group_status = 'driving'
         and (new.role is distinct from old.role or new.is_copilot is distinct from old.is_copilot) then
        raise exception 'LEADER_CHANGE_BLOCKED_DRIVING: Cannot modify roles while driving.'
          using errcode = 'P0001';
      end if;
      raise exception 'VALIDATION_ERROR: Privileged member columns can only be modified via RPC.'
        using errcode = '42501';
    end if;
  else
    if v_group_status = 'driving'
       and (new.role is distinct from old.role or new.is_copilot is distinct from old.is_copilot) then
      raise exception 'LEADER_CHANGE_BLOCKED_DRIVING: Cannot modify roles while driving.'
        using errcode = 'P0001';
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_group_members_before_update on public.group_members;
create trigger trg_group_members_before_update
  before update on public.group_members
  for each row execute function public.trg_group_members_before_update();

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

    if v_group_status = 'driving' then
      raise exception 'LEADER_CHANGE_BLOCKED_DRIVING: Cannot remove seats while driving.'
        using errcode = 'P0001';
    end if;

    if v_group_status = 'archived' then
      raise exception 'VALIDATION_ERROR: Cannot remove seats from an archived group.'
        using errcode = '22023';
    end if;
  end if;

  return old;
end;
$$;

drop trigger if exists trg_group_members_before_delete on public.group_members;
create trigger trg_group_members_before_delete
  before delete on public.group_members
  for each row execute function public.trg_group_members_before_delete();

-- ---------------------------------------------------------------------------
-- 4. Row Level Security Policies
-- ---------------------------------------------------------------------------
alter table public.groups enable row level security;
alter table public.group_members enable row level security;

-- public.groups: SELECT for members, UPDATE for leader (non-archived), INSERT/DELETE via RPC only
create policy "groups_select_member"
  on public.groups for select
  to authenticated
  using (public.is_group_member(id));

create policy "groups_update_leader"
  on public.groups for update
  to authenticated
  using (public.is_group_leader(id) and status <> 'archived')
  with check (public.is_group_leader(id) and status <> 'archived');

-- public.group_members:
create policy "group_members_select_member"
  on public.group_members for select
  to authenticated
  using (public.is_group_member(group_id));

create policy "group_members_insert_unclaimed_by_leader"
  on public.group_members for insert
  to authenticated
  with check (
    public.is_group_leader(group_id)
    and claim_status = 'unclaimed'
    and role = 'member'
    and user_id is null
    and is_copilot = false
  );

create policy "group_members_update_self"
  on public.group_members for update
  to authenticated
  using (user_id = (select auth.uid()) and claim_status = 'claimed')
  with check (user_id = (select auth.uid()) and claim_status = 'claimed');

create policy "group_members_delete_unclaimed_by_leader"
  on public.group_members for delete
  to authenticated
  using (
    public.is_group_leader(group_id)
    and claim_status = 'unclaimed'
  );

-- ---------------------------------------------------------------------------
-- 5. Atomic SECURITY DEFINER RPCs
-- ---------------------------------------------------------------------------

-- Helper: pick next marker color deterministically from palette
create or replace function public.pick_group_marker_color(p_group_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_palette text[] := array[
    '#E53935', '#1E88E5', '#43A047', '#FB8C00', '#8E24AA',
    '#00ACC1', '#FDD835', '#D81B60', '#546E7A'
  ];
  v_count integer;
begin
  select count(*) into v_count
  from public.group_members
  where group_id = p_group_id;
  return v_palette[(v_count % array_length(v_palette, 1)) + 1];
end;
$$;

-- 5.1 create_group
create or replace function public.create_group(
  p_name text,
  p_leader_display_name text,
  p_vehicle_id uuid default null,
  p_budget_note text default null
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
  v_clean_name text := btrim(coalesce(p_name, ''));
  v_clean_display text := btrim(coalesce(p_leader_display_name, ''));
  v_clean_budget text := nullif(btrim(coalesce(p_budget_note, '')), '');
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED: Authentication required.' using errcode = '42501';
  end if;

  if char_length(v_clean_name) < 1 or char_length(v_clean_name) > 80 then
    raise exception 'VALIDATION_ERROR: Group name must be 1..80 characters.' using errcode = '22023';
  end if;

  if char_length(v_clean_display) < 1 or char_length(v_clean_display) > 80 then
    raise exception 'VALIDATION_ERROR: Display name must be 1..80 characters.' using errcode = '22023';
  end if;

  if v_clean_budget is not null and char_length(v_clean_budget) > 60 then
    raise exception 'VALIDATION_ERROR: Budget note must be 60 characters or fewer.' using errcode = '22023';
  end if;

  perform set_config('packride.in_group_rpc', '1', true);

  insert into public.groups (name, status, created_by, leader_id, budget_note)
  values (v_clean_name, 'planning', v_uid, v_uid, v_clean_budget)
  returning * into v_group;

  insert into public.group_members (
    group_id, user_id, vehicle_id, display_name,
    role, claim_status, is_copilot, marker_color
  )
  values (
    v_group.id, v_uid, p_vehicle_id, v_clean_display,
    'leader', 'claimed', false, '#E53935'
  )
  returning * into v_member;

  perform set_config('packride.in_group_rpc', '0', true);

  return jsonb_build_object(
    'group', to_jsonb(v_group),
    'member', to_jsonb(v_member)
  );
end;
$$;

-- 5.2 get_group_invitation_preview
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
        'marker_color', gm.marker_color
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

-- 5.3 get_group_lobby_members
create or replace function public.get_group_lobby_members(p_group_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED: Authentication required.' using errcode = '42501';
  end if;

  if not public.is_group_member(p_group_id) then
    raise exception 'FORBIDDEN_NOT_LEADER: Not a member of this group.' using errcode = '42501';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', gm.id,
        'group_id', gm.group_id,
        'user_id', gm.user_id,
        'vehicle_id', gm.vehicle_id,
        'display_name', gm.display_name,
        'role', gm.role,
        'claim_status', gm.claim_status,
        'is_copilot', gm.is_copilot,
        'marker_color', gm.marker_color,
        'is_hidden_on_map', gm.is_hidden_on_map,
        'joined_at', gm.joined_at,
        'updated_at', gm.updated_at,
        'vehicle_model_name', v.model_name,
        'avg_consumption_l_100km', v.avg_consumption_l_100km,
        'tank_capacity_l', v.tank_capacity_l,
        'initial_fuel_pct', v.initial_fuel_pct
      ) order by gm.role desc, gm.joined_at asc
    ),
    '[]'::jsonb
  ) into v_result
  from public.group_members gm
  left join public.vehicles v on v.id = gm.vehicle_id
  where gm.group_id = p_group_id;

  return v_result;
end;
$$;

-- 5.4 join_group
create or replace function public.join_group(
  p_group_id uuid,
  p_display_name text,
  p_claim_member_id uuid default null,
  p_vehicle_id uuid default null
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

  -- Idempotency check: if already a claimed member, return existing record (Q5)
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

    update public.group_members
    set
      user_id = v_uid,
      claim_status = 'claimed',
      display_name = v_clean_display,
      vehicle_id = coalesce(p_vehicle_id, vehicle_id),
      updated_at = now()
    where id = p_claim_member_id
    returning * into v_member;
  else
    v_color := public.pick_group_marker_color(p_group_id);

    insert into public.group_members (
      group_id, user_id, vehicle_id, display_name,
      role, claim_status, is_copilot, marker_color
    )
    values (
      p_group_id, v_uid, p_vehicle_id, v_clean_display,
      'member', 'claimed', false, v_color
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

-- 5.5 transfer_leader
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

  if v_group.status = 'driving' then
    raise exception 'LEADER_CHANGE_BLOCKED_DRIVING: Cannot transfer leadership while driving.'
      using errcode = 'P0001';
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

-- 5.6 set_member_copilot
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

  if v_group.status = 'driving' then
    raise exception 'LEADER_CHANGE_BLOCKED_DRIVING: Cannot modify copilots while driving.'
      using errcode = 'P0001';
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

-- 5.7 leave_group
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

  if v_group.status = 'driving' then
    raise exception 'LEADER_CHANGE_BLOCKED_DRIVING: Cannot leave group while driving.'
      using errcode = 'P0001';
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

-- Restrict RPC execution to authenticated users only
revoke all on function public.create_group(text, text, uuid, text) from public, anon;
revoke all on function public.get_group_invitation_preview(uuid) from public, anon;
revoke all on function public.get_group_lobby_members(uuid) from public, anon;
revoke all on function public.join_group(uuid, text, uuid, uuid) from public, anon;
revoke all on function public.transfer_leader(uuid, uuid) from public, anon;
revoke all on function public.set_member_copilot(uuid, uuid, uuid, boolean) from public, anon;
revoke all on function public.leave_group(uuid) from public, anon;

grant execute on function public.create_group(text, text, uuid, text) to authenticated;
grant execute on function public.get_group_invitation_preview(uuid) to authenticated;
grant execute on function public.get_group_lobby_members(uuid) to authenticated;
grant execute on function public.join_group(uuid, text, uuid, uuid) to authenticated;
grant execute on function public.transfer_leader(uuid, uuid) to authenticated;
grant execute on function public.set_member_copilot(uuid, uuid, uuid, boolean) to authenticated;
grant execute on function public.leave_group(uuid) to authenticated;
