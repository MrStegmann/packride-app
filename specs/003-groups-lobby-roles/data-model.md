# Data Model: Grupos, Lobby, Roles e Invitaciones

**Feature Branch**: `003-groups-lobby-roles` | **Date**: 2026-12-30

---

## 1. Shared Types & Enums (`@packride/shared-types`)

### Updated / New Enums

- **`ErrorCode`** (extend `packages/shared-types/src/errors.ts`):
  - Add `COPILOT_LIMIT_REACHED: 409`
- **`GroupStatus`**:
  - `'planning' | 'driving' | 'archived'`
- **`GroupSettingsDTO`** (with v1 defaults per `FR-003` / `GAP-06`):
  - `stop_frequency_km`: `number` (int, `> 0`, default `100`)
  - `auto_suggest_fuel_on_limit`: `boolean` (default `true`)
  - `snooze_interval_km`: `number` (int, `> 0`, default `15`)
  - `snooze_interval_min`: `number` (int, `> 0`, default `15`)
  - `max_snoozes`: `number` (int, `>= 0`, default `3`)
  - `lagging_threshold_km`: `number` (number, `> 0`, default `2`)
  - `lagging_threshold_min`: `number` (number, `> 0`, default `2`)
  - `off_route_leader_alert_km`: `number` (number, `> 0`, default `3`)
  - `vote_timeout_sec`: `number` (int, `> 0`, default `10`)
  - `default_poi_categories`: `PoiCategory[]` (default `['fuel', 'rest_area']`)

### DTOs

- **`GroupDTO`**:
  - `id`: `UuidV4`
  - `name`: `string` (`min 1`, `max 80`)
  - `status`: `GroupStatus` (`'planning' | 'driving' | 'archived'`)
  - `created_by`: `UuidV4`
  - `leader_id`: `UuidV4`
  - `budget_note`: `string | null` (optional free text, `max 60`, purely informational)
  - `settings`: `GroupSettingsDTO`
  - `created_at`: `IsoUtcTimestamp`
  - `updated_at`: `IsoUtcTimestamp`
- **`GroupMemberDTO`**:
  - `id`: `UuidV4`
  - `group_id`: `UuidV4`
  - `user_id`: `UuidV4 | null` (`null` when `claim_status = 'unclaimed'`)
  - `vehicle_id`: `UuidV4 | null`
  - `display_name`: `string` (`min 1`, `max 80`)
  - `role`: `MemberRole` (`'leader' | 'member'`)
  - `claim_status`: `ClaimStatus` (`'unclaimed' | 'claimed'`)
  - `is_copilot`: `boolean`
  - `marker_color`: `MarkerColorHex` (from `MARKER_COLOR_PALETTE`)
  - `is_hidden_on_map`: `boolean`
  - `joined_at`: `IsoUtcTimestamp`
  - `updated_at`: `IsoUtcTimestamp`
- **`GroupLobbyMemberDTO`** (extends `GroupMemberDTO` for Lobby telemetry panel):
  - `vehicle_model_name`: `string | null`
  - `avg_consumption_l_100km`: `number | null` (`null` → UI displays *"No configurado"*)
  - `tank_capacity_l`: `number | null`
  - `initial_fuel_pct`: `number | null`
- **`GroupInvitationPreviewDTO`**:
  - `group_id`: `UuidV4`
  - `name`: `string`
  - `status`: `GroupStatus`
  - `leader_display_name`: `string`
  - `unclaimed_seats`: `Array<{ id: UuidV4; display_name: string; marker_color: MarkerColorHex }>`
  - `is_already_member`: `boolean`
- **`ParsedGroupInvite`**:
  - `group_id`: `UuidV4`
  - `source`: `'custom_scheme' | 'universal_link'`
  - `normalized_url`: `string`

---

## 2. PostgreSQL Schema (`supabase/migrations/20261230020000_groups_lobby_roles.sql`)

### Entity Relationships

```mermaid
erDiagram
    profiles ||--o{ groups : "creates / leads"
    profiles ||--o{ group_members : "joins as"
    groups ||--|{ group_members : "has"
    vehicles ||--o{ group_members : "linked to"
    groups ||--o{ trip_logs : "records"
```

### Table: `public.groups`

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `uuid` | `PRIMARY KEY DEFAULT gen_random_uuid()` | Group UUID v4 |
| `name` | `text` | `NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80)` | Room name |
| `status` | `text` | `NOT NULL DEFAULT 'planning' CHECK (status IN ('planning', 'driving', 'archived'))` | Active: `planning`/`driving`; read-only: `archived` |
| `created_by` | `uuid` | `NOT NULL REFERENCES public.profiles(id)` | Original creator |
| `leader_id` | `uuid` | `NOT NULL REFERENCES public.profiles(id)` | Exactly 1 current leader |
| `budget_note` | `text` | `NULL CHECK (budget_note IS NULL OR char_length(budget_note) <= 60)` | Optional informational budget text (`FR-020`) |
| `settings` | `jsonb` | `NOT NULL DEFAULT <default jsonb>` | Matches `GroupSettingsDTO` defaults |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Creation UTC timestamp |
| `updated_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Last update UTC timestamp |

**Indexes**:
- `groups_status_idx` on `(status)`
- `groups_leader_id_idx` on `(leader_id)`

### Table: `public.group_members`

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `uuid` | `PRIMARY KEY DEFAULT gen_random_uuid()` | Member/seat UUID v4 |
| `group_id` | `uuid` | `NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE` | Owning group |
| `user_id` | `uuid` | `NULL REFERENCES public.profiles(id) ON DELETE SET NULL` | `NULL` iff `unclaimed` |
| `vehicle_id` | `uuid` | `NULL REFERENCES public.vehicles(id) ON DELETE SET NULL` | Optional linked vehicle |
| `display_name` | `text` | `NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 1 AND 80)` | Alias or pre-registered name |
| `role` | `text` | `NOT NULL DEFAULT 'member' CHECK (role IN ('leader', 'member'))` | Exactly 1 `leader` per active group |
| `claim_status` | `text` | `NOT NULL DEFAULT 'unclaimed' CHECK (claim_status IN ('unclaimed', 'claimed'))` | Seat claim state |
| `is_copilot` | `boolean` | `NOT NULL DEFAULT false` | Excluded from votes/quorum |
| `marker_color` | `text` | `NOT NULL CHECK (marker_color IN ('#E53935','#1E88E5','#43A047','#FB8C00','#8E24AA','#00ACC1','#FDD835','#D81B60','#546E7A'))` | Palette color |
| `is_hidden_on_map` | `boolean` | `NOT NULL DEFAULT false` | Visibility flag (`FEAT-010`) |
| `joined_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Ordering for atomic leader succession |
| `updated_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Last update UTC timestamp |

**Check & Unique Indexes**:
- `CHECK ((claim_status = 'unclaimed' AND user_id IS NULL AND role = 'member') OR (claim_status = 'claimed'))`
- `CHECK (NOT (role = 'leader' AND is_copilot = true))`
- **One claimed membership per `(group_id, user_id)`**:
  ```sql
  CREATE UNIQUE INDEX group_members_unique_user_per_group_idx
    ON public.group_members (group_id, user_id)
    WHERE user_id IS NOT NULL;
  ```
- **Exactly one leader per group**:
  ```sql
  CREATE UNIQUE INDEX group_members_one_leader_per_group_idx
    ON public.group_members (group_id)
    WHERE role = 'leader';
  ```
- **Max 1 Copilot per `(group_id, vehicle_id)`** (`CONST-CTR-004`, `FR-014`):
  ```sql
  CREATE UNIQUE INDEX group_members_one_copilot_per_vehicle_idx
    ON public.group_members (group_id, vehicle_id)
    WHERE is_copilot = true AND vehicle_id IS NOT NULL;
  ```
- `group_members_group_id_idx` on `(group_id)`
- `group_members_user_id_idx` on `(user_id)` where `user_id IS NOT NULL`

---

## 3. State Transitions & Invariants

### `group_members.claim_status`

| From | To | Trigger | Allowed |
|---|---|---|---|
| `∅` | `claimed` | Creator creates group or invited user joins as new member | Yes |
| `∅` | `unclaimed` | Leader pre-registers seat in Lobby while stopped | Yes |
| `unclaimed` | `claimed` | Invited user claims seat upon explicit confirmation | Yes |
| `claimed` | `unclaimed` | Any direct update | **NO** (`VALIDATION_ERROR`) |

### `groups.status`

| From | To | Condition |
|---|---|---|
| `∅` | `planning` | Group created via `create_group` |
| `planning` | `driving` | Controlled by `FEAT-005` telemetry/driving state |
| `driving` | `planning` | Controlled by `FEAT-005` when stopped |
| `planning` | `archived` | Leader leaves in Lobby and no other `claimed` non-copilot remains (`Q3`, `FR-016`) |
| `archived` | `*` | Read-only (no further role/seat mutations) |

### Role & Copilot Guardrails

- While `groups.status = 'driving'`, any change to `groups.leader_id`, `group_members.role`, or `group_members.is_copilot` is rejected by both trigger and RPC with `LEADER_CHANGE_BLOCKED_DRIVING` (`409`).
- Only `groups.leader_id` may assign/unlink a Copilot (`is_copilot`), add/delete `unclaimed` seats, update `groups.settings`, or update `groups.budget_note`. Non-leaders receive `FORBIDDEN_NOT_LEADER` (`403`).
- `claimed` members cannot be deleted by the Leader (`Q6`, `FR-004`); they exit voluntarily via `leave_group`.
- Copilot (`is_copilot = true`) cannot be promoted to `leader` automatically on Leader exit or manually via `transfer_leader`.

---

## 4. RLS Policies

Helper functions (`STABLE SECURITY DEFINER SET search_path = ''`):
- `public.is_group_member(p_group_id uuid) returns boolean`
- `public.is_group_leader(p_group_id uuid) returns boolean`

**`public.groups`**:
- `SELECT`: `authenticated` where `public.is_group_member(id)`.
- `UPDATE`: `authenticated` where `public.is_group_leader(id)` and `status <> 'archived'`.
- `INSERT` / `DELETE`: performed exclusively via `SECURITY DEFINER` RPCs (no direct client insert/delete).

**`public.group_members`**:
- `SELECT`: `authenticated` where `public.is_group_member(group_id)`.
- `INSERT`: `authenticated` where `public.is_group_leader(group_id)` and `claim_status = 'unclaimed'` and `role = 'member'` and `user_id IS NULL`.
- `DELETE`: `authenticated` where `public.is_group_leader(group_id)` and `claim_status = 'unclaimed'` (only unclaimed seats while stopped; enforced by trigger).
- `UPDATE`: restricted to safe self-profile fields (`display_name`, `vehicle_id`, `marker_color`) or leader operations via RPCs; role/copilot/claim_status invariants enforced by triggers.

---

## 5. Local SQLite Cache Schema (`apps/mobile/src/features/sync/db/sqlite-schema.ts`)

```sql
CREATE TABLE IF NOT EXISTS groups_cache (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('planning', 'driving', 'archived')),
  created_by TEXT NOT NULL,
  leader_id TEXT NOT NULL,
  budget_note TEXT,
  settings TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS group_members_cache (
  id TEXT PRIMARY KEY NOT NULL,
  group_id TEXT NOT NULL,
  user_id TEXT,
  vehicle_id TEXT,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('leader', 'member')),
  claim_status TEXT NOT NULL CHECK (claim_status IN ('unclaimed', 'claimed')),
  is_copilot INTEGER NOT NULL DEFAULT 0,
  marker_color TEXT NOT NULL,
  is_hidden_on_map INTEGER NOT NULL DEFAULT 0,
  joined_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  vehicle_model_name TEXT,
  avg_consumption_l_100km REAL,
  tank_capacity_l REAL,
  initial_fuel_pct REAL
);

CREATE INDEX IF NOT EXISTS group_members_cache_group_id_idx
  ON group_members_cache (group_id);
```
