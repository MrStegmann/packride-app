-- FEAT-002: Anonymous-First Identity & Local-First Sync Schema
-- Tables: public.profiles, public.vehicles, public.trip_logs, public.account_deletion_requests
-- Security: Strict RLS on all tables (CONST-SEC-002, CONST-SEC-005).

-- ---------------------------------------------------------------------------
-- 1. public.profiles
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text check (display_name is null or char_length(display_name) <= 80),
  is_anonymous boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "profiles_select_own"
  on public.profiles for select
  to authenticated
  using ((select auth.uid()) = id);

create policy "profiles_insert_own"
  on public.profiles for insert
  to authenticated
  with check ((select auth.uid()) = id);

create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

create policy "profiles_delete_own"
  on public.profiles for delete
  to authenticated
  using ((select auth.uid()) = id);

-- Automatically provision a profile row on every new auth.users entry
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, is_anonymous)
  values (new.id, coalesce(new.is_anonymous, true))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- ---------------------------------------------------------------------------
-- 2. public.vehicles
-- ---------------------------------------------------------------------------
create table if not exists public.vehicles (
  id uuid primary key,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  is_active boolean not null default true,
  source text not null check (source in ('catalog', 'manual')),
  model_name text not null check (char_length(model_name) >= 1),
  fuel_type text not null check (fuel_type in ('gasolina_95', 'gasolina_98', 'diesel', 'electrico')),
  tank_capacity_l numeric not null check (tank_capacity_l > 0),
  avg_consumption_l_100km numeric not null check (avg_consumption_l_100km > 0),
  initial_fuel_pct numeric not null check (initial_fuel_pct >= 0 and initial_fuel_pct <= 100),
  updated_at timestamptz not null default now()
);

-- GAP-05 invariant: at most one active vehicle per owner
create unique index if not exists vehicles_one_active_per_owner_idx
  on public.vehicles (owner_id)
  where is_active = true;

alter table public.vehicles enable row level security;

create policy "vehicles_select_own"
  on public.vehicles for select
  to authenticated
  using ((select auth.uid()) = owner_id);

create policy "vehicles_insert_own"
  on public.vehicles for insert
  to authenticated
  with check ((select auth.uid()) = owner_id);

create policy "vehicles_update_own"
  on public.vehicles for update
  to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

create policy "vehicles_delete_own"
  on public.vehicles for delete
  to authenticated
  using ((select auth.uid()) = owner_id);

-- ---------------------------------------------------------------------------
-- 3. public.trip_logs (minimal view for FEAT-002 merge & RGPD anonymization)
-- ---------------------------------------------------------------------------
create table if not exists public.trip_logs (
  id uuid primary key,
  group_id uuid null,
  user_id uuid null references public.profiles(id) on delete set null,
  display_name text not null default '' check (char_length(display_name) <= 80),
  title text check (title is null or char_length(title) <= 120),
  summary jsonb not null default '{}'::jsonb,
  completed_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists trip_logs_user_id_idx
  on public.trip_logs (user_id)
  where user_id is not null;

alter table public.trip_logs enable row level security;

create policy "trip_logs_select_own"
  on public.trip_logs for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "trip_logs_insert_own"
  on public.trip_logs for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "trip_logs_update_own"
  on public.trip_logs for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "trip_logs_delete_own"
  on public.trip_logs for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------
-- 4. public.account_deletion_requests (service_role only, zero PII)
-- ---------------------------------------------------------------------------
create table if not exists public.account_deletion_requests (
  idempotency_key uuid primary key,
  completed_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours')
);

alter table public.account_deletion_requests enable row level security;
-- No policies for anon/authenticated: accessible exclusively via service_role.
