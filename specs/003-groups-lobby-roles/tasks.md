# Tasks: Grupos, Lobby, Roles e Invitaciones

**Input**: Design documents from `/specs/003-groups-lobby-roles/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Included per repository DoD (`CONST-QA-001`, `CONST-QA-002`) and [plan.md](./plan.md) / [quickstart.md](./quickstart.md) (`Vitest` with `>= 70%` coverage on stores/utils, `pgTAP`, and `Deno Test`).

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Which user story this task belongs to (e.g., `US1`, `US2`, `US3`, `US4`, `US5`)
- Include exact file paths in every task description
- Field constraints are cited directly to `data-model.md` as `Entity.field`

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Install mobile dependencies, configure Universal/App Links, and scaffold the feature-first module directory.

- [X] T001 Install `expo-camera`, `expo-linking`, `expo-clipboard`, `react-native-svg`, and `react-native-qrcode-svg` in `apps/mobile/package.json`
- [X] T002 [P] Configure iOS `associatedDomains` (`applinks:packride.app`) and Android `intentFilters` for `https://packride.app/join/*` in `apps/mobile/app.json`
- [X] T003 [P] Create feature-first directory layout under `apps/mobile/src/features/groups/` (`components/`, `services/`, `store/`, `__tests__/`)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Shared Zod contracts, PostgreSQL schema/RLS/triggers/RPCs, Edge Function boundary, local SQLite cache, and mobile store/service layer required before any user story can run.

**⚠️ CRITICAL**: No user story phase can begin until this phase is complete.

- [X] T004 [P] Extend `ERROR_HTTP_STATUS` and `ErrorCodeSchema` with `COPILOT_LIMIT_REACHED: 409` in `packages/shared-types/src/errors.ts` per `data-model.md` (`ErrorCode`)
- [X] T005 [P] Add `GroupStatusSchema` (`planning | driving | archived`) in `packages/shared-types/src/enums.ts` per `data-model.md` (`GroupStatus`)
- [X] T006 Create `packages/shared-types/src/group.ts` defining: `GroupSettingsDTOSchema` with v1 defaults (`GroupSettingsDTO.stop_frequency_km`, `GroupSettingsDTO.auto_suggest_fuel_on_limit`, `GroupSettingsDTO.snooze_interval_km`, `GroupSettingsDTO.snooze_interval_min`, `GroupSettingsDTO.max_snoozes`, `GroupSettingsDTO.lagging_threshold_km`, `GroupSettingsDTO.lagging_threshold_min`, `GroupSettingsDTO.off_route_leader_alert_km`, `GroupSettingsDTO.vote_timeout_sec`, `GroupSettingsDTO.default_poi_categories`), `GroupDTOSchema` (`GroupDTO.id`, `GroupDTO.name`, `GroupDTO.status`, `GroupDTO.created_by`, `GroupDTO.leader_id`, `GroupDTO.budget_note`, `GroupDTO.settings`, `GroupDTO.created_at`, `GroupDTO.updated_at`), `GroupMemberDTOSchema` (`GroupMemberDTO.id`, `GroupMemberDTO.group_id`, `GroupMemberDTO.user_id`, `GroupMemberDTO.vehicle_id`, `GroupMemberDTO.display_name`, `GroupMemberDTO.role`, `GroupMemberDTO.claim_status`, `GroupMemberDTO.is_copilot`, `GroupMemberDTO.marker_color`, `GroupMemberDTO.is_hidden_on_map`, `GroupMemberDTO.joined_at`, `GroupMemberDTO.updated_at`), `GroupLobbyMemberDTOSchema` (`GroupLobbyMemberDTO.vehicle_model_name`, `GroupLobbyMemberDTO.avg_consumption_l_100km`, `GroupLobbyMemberDTO.tank_capacity_l`, `GroupLobbyMemberDTO.initial_fuel_pct`), `GroupInvitationPreviewDTOSchema` (`GroupInvitationPreviewDTO.group_id`, `GroupInvitationPreviewDTO.name`, `GroupInvitationPreviewDTO.status`, `GroupInvitationPreviewDTO.leader_display_name`, `GroupInvitationPreviewDTO.unclaimed_seats`, `GroupInvitationPreviewDTO.is_already_member`), `ParsedGroupInviteSchema` (`ParsedGroupInvite.group_id`, `ParsedGroupInvite.source`, `ParsedGroupInvite.normalized_url`), pure `parseGroupInviteUrl(raw: string)` validator, and discriminated-union request/response schemas for `group-manage` actions per `data-model.md` and `contracts/group-manage-api.md` (depends on T004, T005)
- [X] T007 Export all new group schemas, defaults, types, and `parseGroupInviteUrl` from `packages/shared-types/src/index.ts` (depends on T006)
- [X] T008 Create `supabase/migrations/20261230020000_groups_lobby_roles.sql` with:
  - Tables `public.groups` (`groups.id`, `groups.name`, `groups.status`, `groups.created_by`, `groups.leader_id`, `groups.budget_note`, `groups.settings`, `groups.created_at`, `groups.updated_at`) and `public.group_members` (`group_members.id`, `group_members.group_id`, `group_members.user_id`, `group_members.vehicle_id`, `group_members.display_name`, `group_members.role`, `group_members.claim_status`, `group_members.is_copilot`, `group_members.marker_color`, `group_members.is_hidden_on_map`, `group_members.joined_at`, `group_members.updated_at`) with check constraints and partial unique indexes (`group_members_unique_user_per_group_idx`, `group_members_one_leader_per_group_idx`, `group_members_one_copilot_per_vehicle_idx`) per `data-model.md`
  - `BEFORE UPDATE`/`BEFORE DELETE` safety triggers blocking `claimed -> unclaimed`, blocking role/leader/copilot edits when `status = 'driving'`, blocking direct PostgREST `UPDATE` of privileged columns (`role`, `is_copilot`, `user_id`, `group_id`, `claim_status`, `is_hidden_on_map`) outside `SECURITY DEFINER` RPCs (only self-profile fields `display_name`, `vehicle_id`, `marker_color` are client-editable), blocking `claimed` member deletion, and enforcing `updated_at`
  - Non-recursive `STABLE SECURITY DEFINER SET search_path = ''` RLS helpers `public.is_group_member(uuid)` and `public.is_group_leader(uuid)` and strict RLS policies on `public.groups` and `public.group_members` per `data-model.md`
  - Atomic `SECURITY DEFINER SET search_path = ''` RPCs with `FOR UPDATE` locking: `create_group`, `get_group_invitation_preview`, `get_group_lobby_members`, `join_group` (rejecting `archived` groups with `VALIDATION_ERROR`), `transfer_leader`, `set_member_copilot`, and `leave_group` per `contracts/group-manage-api.md`
- [X] T009 Create thin Zod-validated Edge Function `supabase/functions/group-manage/index.ts` handling actions `create_group`, `preview_invitation`, `join_group`, `transfer_leader`, `set_member_copilot`, and `leave_group`, mapping PostgreSQL RPC errors (including unique-violation `23505` on `group_members_one_copilot_per_vehicle_idx` → `409 COPILOT_LIMIT_REACHED`) to normalized `{ error: { code, message, details } }` responses (`401`, `403`, `409`, `422`) with no PII/JWT logging per `contracts/group-manage-api.md` (depends on T007, T008)
- [X] T010 [P] Add `groups_cache` and `group_members_cache` tables and `group_members_cache_group_id_idx` index in `apps/mobile/src/features/sync/db/sqlite-schema.ts` per `data-model.md`
- [X] T011 Extend `apps/mobile/src/features/sync/db/local-repository.ts` with atomic read/write/replace helpers for `groups_cache` and `group_members_cache` (list cached groups, upsert group, replace group snapshot, remove group/member, list cached lobby members) (depends on T010)
- [X] T012 [P] Implement `apps/mobile/src/features/groups/services/group-service.ts` wrapping `group-manage` Edge Function invocations and guarded PostgREST operations (`listGroups`, `getLobbyMembers`, `updateGroup`, `addUnclaimedSeat`, `deleteUnclaimedSeat`) with Zod validation and normalized error parsing (depends on T007)
- [X] T013 [P] Implement `apps/mobile/src/features/groups/services/group-realtime.ts` managing Supabase Realtime Postgres Changes channel `group:{group_id}:state` for `public.groups` (`id=eq.{group_id}`) and `public.group_members` (`group_id=eq.{group_id}`) with clean unsubscribe per `contracts/realtime-and-local-cache.md`
- [X] T014 Implement segmented Zustand store `apps/mobile/src/features/groups/store/use-group-store.ts` coordinating cached Home groups, offline state, `isCreatingGroup` double-tap lock, active Lobby group/members, invitation preview/modal state, role/copilot mutations, and leave flow with SQLite cache sync (depends on T011, T012, T013)

**Checkpoint**: Foundation ready — shared contracts, DB invariants, Edge Function, SQLite cache, service layer, Realtime manager, and `useGroupStore` are in place. User story implementation can now proceed.

---

## Phase 3: User Story 1 - Inicio y Creación de Grupo (Priority: P1) 🎯 MVP

**Goal**: Provide the Home screen listing active and historical groups (instant offline SQLite render with discrete offline badge), discreet Profile/Settings access, QR scan entry, and duplicate-safe *Crear nuevo grupo* flow — with zero direct shortcut to the Map.

**Independent Test**: Open Home with zero groups (empty state) and with cached groups (online and offline). Verify no Map shortcut exists, offline renders *"Sin conexión — Mostrando datos locales"*, and rapid double-tapping *Crear nuevo grupo* creates exactly 1 group with creator as `leader`/`claimed` and v1 default `GroupSettingsDTO`.

### Tests for User Story 1

- [X] T015 [P] [US1] Add Vitest contract tests for `GroupStatusSchema`, `GroupSettingsDTOSchema` v1 defaults, `GroupDTOSchema` (`budget_note` max 60 chars), and `GroupMemberDTOSchema` in `packages/shared-types/src/__tests__/group-schemas.test.ts`
- [X] T016 [P] [US1] Add Vitest store tests covering offline SQLite load, `isCreatingGroup` double-tap guard, and default-settings creation in `apps/mobile/src/features/groups/__tests__/use-group-store.test.ts`

### Implementation for User Story 1

- [X] T017 [US1] Build `apps/mobile/src/features/groups/components/HomeGroupsScreen.tsx` displaying active (`planning`, `driving`) and historical (`archived`) groups from `groups_cache` synced online, discrete offline badge (*"Sin conexión — Mostrando datos locales"*) via `@react-native-community/netinfo`, empty-state CTA and header actions for *Crear nuevo grupo* (disabled after first tap while creating) and *Escanear QR*, discreet *Perfil/Configuración* entry, optional `budget_note` input on create modal/sheet, and **no Map shortcut** per `FR-001`, `FR-002`, `FR-003`, `FR-020` (depends on T014)
- [X] T018 [US1] Wire `HomeGroupsScreen` as the initial screen in `apps/mobile/src/App.tsx` with navigation state hooks for Profile/Settings, QR Scanner, and Lobby (depends on T017)

**Checkpoint**: User Story 1 is independently functional and testable as the MVP increment.

---

## Phase 4: User Story 2 - Invitaciones por QR / Enlace Profundo y Confirmación Explícita (Priority: P1)

**Goal**: Enable safe group invitations via QR code and validated deep links/Universal Links (`packride://join/{group_id}` and `https://packride.app/join/{group_id}`), requiring explicit Lobby confirmation (group name + Leader name) before claiming a seat or emitting telemetry, bypassing confirmation when already a `claimed` member, and providing camera-permission fallback.

**Independent Test**: Share/copy invite URL and display QR from Lobby; open invite as a second user (with and without camera permission); confirm invalid URLs are rejected, valid URLs show explicit confirmation before any write, canceling produces zero writes, and re-opening as an already-`claimed` member navigates directly to the Lobby.

### Tests for User Story 2

- [X] T019 [P] [US2] Add `parseGroupInviteUrl` allowlist tests (valid custom scheme & Universal Link, rejected `http:`/unknown host/non-UUID-v4/extra path segments) in `packages/shared-types/src/__tests__/group-schemas.test.ts`
- [X] T020 [P] [US2] Add `group-service` tests for `preview_invitation` and normalized error handling in `apps/mobile/src/features/groups/__tests__/group-service.test.ts`

### Implementation for User Story 2

- [X] T021 [P] [US2] Build `apps/mobile/src/features/groups/components/QrScannerScreen.tsx` using `expo-camera` (`CameraView` with `barcodeTypes: ['qr']`), validating scanned payloads via `parseGroupInviteUrl`, displaying permission-denied banner with `Linking.openSettings()` action and deep-link fallback input/instructions per `FR-008` and `contracts/invitations-and-deeplinks.md` (depends on T007)
- [X] T022 [P] [US2] Build `apps/mobile/src/features/groups/components/JoinConfirmationModal.tsx` showing `GroupInvitationPreviewDTO.name` and `GroupInvitationPreviewDTO.leader_display_name`, option to enter alias as new member or claim an existing seat from `GroupInvitationPreviewDTO.unclaimed_seats`, and explicit Accept/Cancel actions producing zero writes/telemetry on cancel per `FR-005`, `FR-006` (depends on T007)
- [X] T023 [US2] Add invite sharing section (QR code via `react-native-qrcode-svg`, copy link via `expo-clipboard`, messaging share via `Share.share`) in `apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx` per `FR-009` (depends on T014)
- [X] T024 [US2] Wire `expo-linking` initial/event URL listener in `apps/mobile/src/App.tsx` validating via `parseGroupInviteUrl`, buffering the parsed `group_id` until `useAuthStore` has a ready JWT session on cold start, then calling `preview_invitation`, bypassing `JoinConfirmationModal` straight to Lobby when `is_already_member === true`, and showing `JoinConfirmationModal` otherwise per `FR-005`, `FR-006`, `contracts/invitations-and-deeplinks.md` (depends on T014, T021, T022, T023)

**Checkpoint**: User Stories 1 and 2 work independently end-to-end.

---

## Phase 5: User Story 3 - Gestión del Lobby, Pre-registro y Panel de Telemetría Grupal (Priority: P2)

**Goal**: Provide full pre-departure Lobby management: telemetry panel displaying all members (with *"No configurado"* when no vehicle is linked), pre-registered `unclaimed` seat creation and leader-only deletion while stopped, live editing of `GroupSettingsDTO` and optional `budget_note` (max 60 chars), Postgres Changes realtime sync, and the *Abrir Mapa* entry button.

**Independent Test**: From the Lobby, pre-register a companion, delete an `unclaimed` seat while stopped, update group rules and `budget_note`, confirm real-time propagation to a second client, verify a member without a vehicle renders *"No configurado"*, and confirm *Abrir Mapa* navigates from Lobby to map view.

### Tests for User Story 3

- [X] T025 [P] [US3] Extend `apps/mobile/src/features/groups/__tests__/use-group-store.test.ts` with tests for realtime member/group updates, `unclaimed` seat add/delete, `settings`/`budget_note` update, and `avg_consumption_l_100km = null` telemetry mapping

### Implementation for User Story 3

- [X] T026 [P] [US3] Build `apps/mobile/src/features/groups/components/GroupSettingsSheet.tsx` allowing the Leader to edit all `GroupSettingsDTO` fields and optional `GroupDTO.budget_note` (enforcing max 60 chars, purely informational) while read-only for non-leaders per `FR-003`, `FR-011`, `FR-020` (depends on T014)
- [X] T027 [US3] Expand `apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx` with the group telemetry panel (rendering *"No configurado"* when `GroupLobbyMemberDTO.avg_consumption_l_100km` is `null`), pre-registered `unclaimed` seat creation form and leader-only delete action (hidden/disabled for `claimed` members and while `status = 'driving'`), `GroupSettingsSheet` trigger, *Abrir Mapa* CTA, and active `group-realtime.ts` subscription lifecycle per `FR-004`, `FR-010`, `FR-011`, `FR-018` (depends on T023, T026)

**Checkpoint**: User Stories 1, 2, and 3 are independently functional with real-time Lobby sync.

---

## Phase 6: User Story 4 - Gestión de Roles, Líder Único en Parado y Copiloto por Vehículo (Priority: P1)

**Goal**: Enforce road-safety role invariants end-to-end: leader reassignment only while stopped (`409 LEADER_CHANGE_BLOCKED_DRIVING`), Leader-only Copilot link/unlink (`403 FORBIDDEN_NOT_LEADER`) capped at 1 Copilot per `(group_id, vehicle_id)` (`409 COPILOT_LIMIT_REACHED`), `claimed -> unclaimed` blocked, and UI indicators reflecting Copilot vote/route-edit exclusion.

**Independent Test**: Verify `pgTAP` and `Deno Test` enforce RLS isolation, single leader, driving lock, non-leader `403`, and second-Copilot `409 COPILOT_LIMIT_REACHED`; verify UI disables role/leader/copilot controls when `status = 'driving'` and surfaces normalized conflict errors.

### Tests for User Story 4

- [X] T028 [P] [US4] Create `supabase/tests/database/002_groups_lobby_roles_rls.test.sql` (`pgTAP`) validating cross-group IDOR denial on `groups` and `group_members`, exactly 1 leader per active group, `claimed -> unclaimed` rejection, `LEADER_CHANGE_BLOCKED_DRIVING` on `transfer_leader`/`set_member_copilot` when `status = 'driving'`, `FORBIDDEN_NOT_LEADER` for non-leaders, `COPILOT_LIMIT_REACHED` for second Copilot on same `(group_id, vehicle_id)`, `claimed` member deletion denial, direct PostgREST `UPDATE` denial on privileged columns (`role`, `is_copilot`, `user_id`, `group_id`, `claim_status`, `is_hidden_on_map`) while `status = 'planning'`, and `join_group` rejection on `archived` groups per `contracts/group-manage-api.md` and `quickstart.md`
- [X] T029 [P] [US4] Create `supabase/functions/group-manage/group-manage.test.ts` (`Deno Test`) verifying Zod payload validation, `401 UNAUTHORIZED`, and normalized `{ error: { code, message, details } }` HTTP mapping (`403`, `409`, `422`), including explicit `23505` → `409 COPILOT_LIMIT_REACHED` mapping per `contracts/group-manage-api.md`

### Implementation for User Story 4

- [X] T030 [US4] Add Leader-only role controls (*Transferir liderazgo*, *Vincular/Desvincular Copiloto* per vehicle) and Copilot read-only badge (no voting / no unilateral route edit) to `apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx`, disabling mutations when `status = 'driving'` and surfacing normalized conflict banners for `LEADER_CHANGE_BLOCKED_DRIVING` and `COPILOT_LIMIT_REACHED` per `FR-012`, `FR-013`, `FR-014`, `FR-015` (depends on T027)
- [X] T031 [US4] Extend `apps/mobile/src/features/groups/__tests__/use-group-store.test.ts` with tests for `transfer_leader` and `set_member_copilot` conflict handling (`403 FORBIDDEN_NOT_LEADER`, `409 LEADER_CHANGE_BLOCKED_DRIVING`, `409 COPILOT_LIMIT_REACHED`) and driving-state guards (depends on T014)

**Checkpoint**: All role, driving-lock, Copilot-limit, and RLS invariants are verified in database, Edge Function, store, and UI.

---

## Phase 7: User Story 5 - Salida del Grupo y Sucesión Atómica del Líder (Priority: P2)

**Goal**: Enable safe voluntary *Salir del grupo* in stopped Lobby state with atomic leader succession to the oldest `claimed` non-copilot (`joined_at ASC`), or automatic group archival when no other `claimed` non-copilot remains (including when only Copilots are left).

**Independent Test**: Run three scenarios while stopped: (1) regular member leaves; (2) Leader leaves with another `claimed` non-copilot (promoted atomically); (3) Leader leaves with nobody else or only Copilots remaining (group becomes `archived`). Confirm leaving while `status = 'driving'` is blocked.

### Tests for User Story 5

- [X] T032 [P] [US5] Extend `supabase/tests/database/002_groups_lobby_roles_rls.test.sql` with `pgTAP` cases for `leave_group`: regular member exit, Leader succession to oldest `claimed` non-copilot by `joined_at ASC`, Leader exit with only Copilots remaining archives group without promoting Copilot, last-member exit archives group, and driving-state exit blocked
- [X] T033 [P] [US5] Extend `apps/mobile/src/features/groups/__tests__/use-group-store.test.ts` with tests for `leave_group` cache update, realtime unsubscribe, succession state, and archival transition

### Implementation for User Story 5

- [X] T034 [US5] Add *Salir del grupo* action with contextual confirmation dialog (explaining succession vs. archive for the Leader, disabled while `status = 'driving'`) in `apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx`, navigating back to `HomeGroupsScreen` and unsubscribing `group:{group_id}:state` on completion per `FR-016`, `FR-017` (depends on T030)

**Checkpoint**: All 5 user stories are independently complete, synchronized, and verified.

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: Verify full quality gates (`CONST-QA-001`, `CONST-QA-002`), security/privacy checks, and quickstart validation across the whole feature.

- [X] T035 [P] Verify no PII, JWT, or raw invite tokens are logged in `apps/mobile/src/features/groups/` and `supabase/functions/group-manage/index.ts` (reusing safe logging conventions)
- [X] T036 Run `pnpm lint`, `pnpm typecheck`, and `pnpm test:coverage` from repository root and confirm `>= 70%` coverage on `apps/mobile/src/features/groups/` store and utilities
- [X] T037 Run `supabase db reset`, `supabase test db`, and `deno test supabase/functions/group-manage/` to verify clean migration application, `pgTAP` invariants, and Edge Function contract tests per `quickstart.md`
- [ ] T038 Execute manual end-to-end verification checklist in `specs/003-groups-lobby-roles/quickstart.md` (offline Home, no Map shortcut, QR + camera-denied fallback, explicit join confirmation, already-member bypass, *"No configurado"*, driving lock, Copilot limit, Leader exit succession/archive)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: No dependencies — starts immediately.
- **Phase 2 (Foundational)**: Depends on Phase 1 — **BLOCKS** all user stories.
- **Phase 3 (US1 - P1 MVP)**: Depends on Phase 2.
- **Phase 4 (US2 - P1)**: Depends on Phase 2 (shares `GroupLobbyScreen.tsx` creation with US3; T023 introduces the base file for invite sharing).
- **Phase 5 (US3 - P2)**: Depends on Phase 2 and T023 (`GroupLobbyScreen.tsx` base).
- **Phase 6 (US4 - P1)**: DB/Edge tests (T028, T029) and store tests (T031) can start immediately after Phase 2; UI controls (T030) depend on T027.
- **Phase 7 (US5 - P2)**: DB/store tests (T032, T033) depend on T028/Phase 2; UI (T034) depends on T030.
- **Phase 8 (Polish)**: Depends on completion of desired user stories.

### Parallel Opportunities

- **Setup**: `T002` and `T003` run in parallel alongside `T001`.
- **Foundational**:
  - `T004` (`errors.ts`) + `T005` (`enums.ts`) + `T010` (`sqlite-schema.ts`) can run in parallel.
  - `T012` (`group-service.ts`) + `T013` (`group-realtime.ts`) can run in parallel once `T007` completes.
- **US1**: `T015` and `T016` run in parallel.
- **US2**: `T019`, `T020`, `T021`, `T022` all target distinct files and run in parallel.
- **US3**: `T025` and `T026` run in parallel.
- **US4**: `T028` (`pgTAP`), `T029` (`Deno Test`), and `T031` (`Vitest`) run in parallel.
- **US5**: `T032` (`pgTAP`) and `T033` (`Vitest`) run in parallel.

---

## Parallel Example: User Story 2

```text
T019 [P] [US2] Add parseGroupInviteUrl allowlist tests in packages/shared-types/src/__tests__/group-schemas.test.ts
T020 [P] [US2] Add group-service tests for preview_invitation in apps/mobile/src/features/groups/__tests__/group-service.test.ts
T021 [P] [US2] Build QrScannerScreen.tsx in apps/mobile/src/features/groups/components/QrScannerScreen.tsx
T022 [P] [US2] Build JoinConfirmationModal.tsx in apps/mobile/src/features/groups/components/JoinConfirmationModal.tsx
```

---

## Implementation Strategy

### MVP First (User Story 1)

1. Complete Phase 1 (Setup) and Phase 2 (Foundational).
2. Complete Phase 3 (User Story 1: Home + Group Creation + Offline Cache).
3. **STOP and VALIDATE**: Confirm empty state, offline badge, no Map shortcut, and double-tap protection.

### Incremental Delivery

1. Setup + Foundational → Core contracts, DB invariants, Edge Function, SQLite cache, and store ready.
2. Add **US1** (P1) → Home & group creation MVP.
3. Add **US2** (P1) → QR/deep links, explicit confirmation, already-member bypass, camera fallback.
4. Add **US3** (P2) → Lobby telemetry panel (*"No configurado"*), rules/`budget_note`, pre-registered seats, realtime sync.
5. Add **US4** (P1) → Leader transfer, driving lock, Copilot limit (`409 COPILOT_LIMIT_REACHED`), `pgTAP` + `Deno Test`.
6. Add **US5** (P2) → Atomic leader succession & group archival on exit.
7. Run Phase 8 (Polish & verification gates).

---

## Notes

- `[P]` tasks touch different files and have no dependency on incomplete tasks.
- Every task includes exact repository paths and cites `data-model.md` (`Entity.field`) where constrained fields are defined/used.
- Keep `GroupLobbyScreen.tsx` edits sequential (`T023` → `T027` → `T030` → `T034`) to avoid merge conflicts.

---

## Phase 9: Convergence

- [X] T039 Add multi-select controls for `default_poi_categories` (`fuel`, `rest_area`, `lodging`, `restaurant`, `tourism`) in `apps/mobile/src/features/groups/components/GroupSettingsSheet.tsx` so the Leader can edit all `GroupSettingsDTO` fields per FR-003, FR-011, US3/AC2 (partial)
- [X] T040 Add a vehicle selector when linking a Copilot in `apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx` instead of hardcoding `member.vehicle_id ?? leaderVehicleFallbackId` per FR-014, US4/AC3 (partial)
- [X] T041 Reset `selectedSeatId` and `displayName` whenever `preview?.group_id` changes in `apps/mobile/src/features/groups/components/JoinConfirmationModal.tsx` so canceling one invitation cannot carry a stale `claimMemberId` into another group's confirmation modal per FR-005, FR-006 (partial)
- [X] T042 Add unit tests for `previewInvitation` (action payload, `GroupInvitationPreviewDTOSchema` validation, and normalized error handling) in `apps/mobile/src/features/groups/__tests__/group-service.test.ts` per T020, FR-005 (partial)
