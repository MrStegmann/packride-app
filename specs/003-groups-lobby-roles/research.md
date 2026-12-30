# Research & Architecture Decisions: Grupos, Lobby, Roles e Invitaciones

**Feature Branch**: `003-groups-lobby-roles` | **Date**: 2026-12-30

All technical unknowns from the specification and codebase audit are resolved below.

---

## 1. Error Catalog Extension (`COPILOT_LIMIT_REACHED`)

- **Decision**: Add `COPILOT_LIMIT_REACHED: 409` to `ERROR_HTTP_STATUS` and `ErrorCodeSchema` in `packages/shared-types/src/errors.ts`.
- **Rationale**: `spec.md` (`FR-014`, `FR-019`) requires normalized HTTP `409` conflict responses when attempting to link a second Copilot to the same `(group_id, vehicle_id)`. Extending the shared catalog preserves `CONST-CTR-001` and `CONST-CTR-002` across Edge Functions, mobile, and tests.
- **Alternatives considered**: Reusing `INVALID_ROUTE_TRANSITION` (409) or `VALIDATION_ERROR` (422) — rejected because neither conveys the exact domain conflict semantics for UI handling and telemetry.

---

## 2. Transactional Backend Architecture (PostgreSQL RPCs + Triggers + Thin Edge Function)

- **Decision**: Enforce all domain invariants at the **PostgreSQL layer** (RLS + partial unique index + `BEFORE UPDATE` triggers + `SECURITY DEFINER` RPCs with `set search_path = ''` and `FOR UPDATE` row locking) and expose a thin Edge Function `POST /functions/v1/group-manage` that validates request payloads with Zod (`@packride/shared-types`) and maps database error codes to normalized `{ error: { code, message, details } }` HTTP responses (`401`, `403`, `409`, `422`).
  - Simple reads (`groups`, `group_members`) and safe leader updates (`settings`, `budget_note`, adding/deleting `unclaimed` seats while stopped) remain directly usable via PostgREST + RLS.
  - Multi-row / guarded atomic operations use RPCs invoked through `group-manage`:
    1. `create_group`: inserts `groups` + creator `group_members` (`leader`, `claimed`) with default `GroupSettingsDTO`.
    2. `join_group`: idempotent if caller is already `claimed` (navigates straight to Lobby); claims an `unclaimed` seat or creates a new `claimed` row.
    3. `transfer_leader`: verifies caller is `leader_id` and `groups.status != 'driving'`, swaps `role` and updates `leader_id` atomically.
    4. `set_member_copilot`: verifies caller is `leader_id` and `groups.status != 'driving'`, enforces partial unique index `UNIQUE (group_id, vehicle_id) WHERE is_copilot = true` (raises `COPILOT_LIMIT_REACHED`).
    5. `leave_group`: removes the leaving `claimed` member; if caller was `leader`, promotes oldest `claimed` non-copilot (`joined_at ASC`) or transitions `groups.status = 'archived'` if none remains.
- **Rationale**: Database-level invariants guarantee concurrency safety (two simultaneous second-Copilot requests) and prevent bypassing via direct PostgREST calls (`CONST-CTR-004`, `CONST-SEC-002`). The thin Edge Function guarantees strict Zod boundary validation and exact HTTP status codes (`CONST-CTR-001`, `CONST-CTR-002`), following the same pattern as `supabase/functions/account-delete`.
- **Alternatives considered**:
  - Client-side orchestration of multiple PostgREST calls — rejected because it cannot guarantee atomicity of leader succession or prevent duplicate groups/leaders.
  - Pure Edge Function logic without DB triggers/indexes — rejected because direct PostgREST access would bypass invariants.

---

## 3. Non-Recursive Group RLS Helpers

- **Decision**: Create `STABLE SECURITY DEFINER` helper functions `public.is_group_member(p_group_id uuid)` and `public.is_group_leader(p_group_id uuid)` with `set search_path = ''` and reference them inside RLS policies for `groups` and `group_members`.
- **Rationale**: Direct self-referencing `EXISTS (SELECT 1 FROM group_members ...)` policies on `group_members` trigger infinite recursion in PostgreSQL. Using `SECURITY DEFINER` helpers follows Supabase Postgres best practices and ensures fast, strictly isolated access (`CONST-SEC-002`).
- **Alternatives considered**: Denormalizing member UUID arrays onto `groups` — rejected because it complicates atomic updates, indexing, and seat-claim transitions.

---

## 4. Invitation Preview & Telemetry Panel Under Strict RLS

- **Decision**: Add two narrow `SECURITY DEFINER` read RPCs (`set search_path = ''`):
  1. `public.get_group_invitation_preview(p_group_id uuid)`: returns only `{ group_id, name, status, leader_display_name, unclaimed_seats: [{ id, alias, marker_color }], is_already_member }`. Accessible to authenticated callers so invited users can inspect group name and Leader name *before* confirming entry (`FR-005`, `CONST-SEC-006`) and detect existing membership (`Q5`).
  2. `public.get_group_lobby_members(p_group_id uuid)`: verifies `public.is_group_member(p_group_id)` and returns member rows joined with safe, non-sensitive vehicle summary fields (`vehicle_model_name`, `avg_consumption_l_100km`, `tank_capacity_l`, `initial_fuel_pct`) or `null` when no vehicle is configured (`FR-010`).
- **Rationale**: Keeps `public.groups`, `public.group_members`, and `public.vehicles` RLS strictly closed (no cross-group IDOR, no exposing teammates' `vehicles` tables) while supporting both pre-join confirmation and lobby telemetry display.
- **Alternatives considered**: Weakening `groups`/`vehicles` `SELECT` RLS policies — rejected as a `CONST-SEC-002` violation.

---

## 5. Group Lifecycle Status vs. Trip Status

- **Decision**: Introduce `GroupStatusSchema = z.enum(["planning", "driving", "archived"])` in `packages/shared-types/src/enums.ts` for `groups.status`, while preserving `TripStatusSchema = z.enum(["planning", "driving", "completed"])` for trips/routes.
- **Rationale**: `spec.md` (`FR-012`, `FR-016`, `Q3`) requires `planning` and `driving` (active groups with exactly 1 leader) and `archived` (when the last non-copilot `claimed` member leaves). Separating `GroupStatus` from `TripStatus` avoids breaking existing `TripStatus` semantics.
- **Alternatives considered**: Reusing `completed` to mean `archived` — rejected because a completed trip does *not* archive the group (`CONST-CTR-004`).

---

## 6. Deep Links, QR Scanning & Sharing (Expo 53)

- **Decision**:
  - Official invite URLs: `packride://join/{group_id}` (custom scheme, already configured in `apps/mobile/app.json`) and `https://packride.app/join/{group_id}` (Universal Links on iOS via `associatedDomains`, App Links on Android via `intentFilters`).
  - Shared pure URL validator `parseGroupInviteUrl(raw: string)` in `@packride/shared-types` strictly validating scheme, host, exact path `/join/{uuid-v4}`, and rejecting unexpected hosts/schemes/traversal (`CONST-SEC-006`).
  - Mobile packages: `expo-linking` (receive links & open device settings when camera permission is denied), `expo-camera` (`CameraView` barcode scanner with `barcodeTypes: ["qr"]`), `expo-clipboard` (copy invite link), `react-native-svg` + `react-native-qrcode-svg` (render room QR), and React Native built-in `Share.share` (WhatsApp / messaging share sheet).
- **Rationale**: Minimal, well-supported Expo SDK 53 dependencies; zero external URL calls; strict allowlist validation before any network request or telemetry.
- **Alternatives considered**: Third-party dynamic link services (Firebase Dynamic Links / Branch) — rejected due to deprecated/vendor lock-in and unnecessary PII exposure.

---

## 7. Local-First Caching & Realtime Sync

- **Decision**:
  - Extend `apps/mobile/src/features/sync/db/sqlite-schema.ts` with `groups_cache` and `group_members_cache` tables so Home (`P-01`) loads cached active and historical groups immediately offline, showing *"Sin conexión — Mostrando datos locales"* when offline (`FR-001`, `FR-002`, `SC-007`).
  - Create feature-first module `apps/mobile/src/features/groups/` with Zustand store `useGroupStore` (`CONST-ARCH-002`), service layer, and UI components (`HomeGroupsScreen`, `GroupLobbyScreen`, `QrScannerScreen`, `JoinConfirmationModal`, `GroupSettingsSheet`).
  - Subscribe to Supabase Realtime **Postgres Changes** on `public.groups` (`id=eq.{groupId}`) and `public.group_members` (`group_id=eq.{groupId}`) (`CONST-ARCH-004`, `FR-018`).
- **Rationale**: Matches `CONST-ARCH-002`, `CONST-ARCH-003`, `CONST-ARCH-004`, and `FEAT-002` conventions.

---

## 8. Indicative Budget Field (`FR-020`)

- **Decision**: Add nullable column `budget_note text` to `public.groups` with `CHECK (budget_note IS NULL OR char_length(budget_note) <= 60)` and optional Zod field `budget_note: z.string().trim().max(60).nullable().optional()` in `GroupDTOSchema`.
- **Rationale**: Matches Q2 and Q7 — strictly informational free-text with zero calculations, filtering, or external API integration.
- **Alternatives considered**: Structured currency/min/max numeric range — rejected per Q7 to avoid unnecessary complexity in v1.
