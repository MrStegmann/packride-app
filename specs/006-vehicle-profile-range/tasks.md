---

description: "Task list for feature implementation: Perfil de Vehículo y Cálculo de Autonomía (006-vehicle-profile-range)"
---

# Tasks: Perfil de Vehículo y Cálculo de Autonomía

**Input**: Design documents from `/specs/006-vehicle-profile-range/`

**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/`, `quickstart.md`

**Tests**: Unit and contract tests (`Vitest`, 0 retries) are included per `plan.md` and `CONST-QA-002` (`≥ 70%` coverage on mobile stores/services).

**Organization**: Tasks are grouped by user story (`US1`–`US5`) to enable independent implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Which user story this task belongs to (`US1`, `US2`, `US3`, `US4`, `US5`)
- Include exact file paths in descriptions

## Path Conventions

- Monorepo packages: `packages/shared-types/src/`, `packages/vehicle-catalog/src/`
- Mobile app (Expo / React Native): `apps/mobile/src/`
- Mobile tests: `apps/mobile/src/features/<feature>/__tests__/`, `apps/mobile/src/shared/__tests__/`
- Package tests: `packages/vehicle-catalog/src/__tests__/`

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Ensure `@packride/vehicle-catalog` can depend on `@packride/shared-types` and compile cleanly in the monorepo.

- [X] T001 Add `@packride/shared-types` workspace dependency to `packages/vehicle-catalog/package.json` and verify package scripts (`build`, `typecheck`, `test`) align with `plan.md`
- [X] T002 [P] Create `packages/vehicle-catalog/tsconfig.json` if missing or verify strict TypeScript config matches monorepo conventions

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Add shared Zod schemas, enums, and defaults in `@packride/shared-types` that all user stories depend on.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [X] T003 [P] Add `CombustionFuelTypeSchema`, `CombustionFuelType`, and `V1_UI_FUEL_TYPES` in `packages/shared-types/src/enums.ts` while preserving existing `FuelTypeSchema` for `data-model.md` `VehicleProfile.fuel_type` and `VehicleCatalogEntry.fuel_type`
- [X] T004 [P] Add `VehicleCatalogCategorySchema`, `VehicleCatalogEntrySchema`, `SnoozeIntervalMinSchema`, `UserPreferencesSchema`, and `DEFAULT_USER_PREFERENCES` in `packages/shared-types/src/vehicle.ts` matching `data-model.md` constrained fields (`VehicleCatalogEntry.id`, `VehicleCatalogEntry.brand`, `VehicleCatalogEntry.model_name`, `VehicleCatalogEntry.fuel_type`, `VehicleCatalogEntry.tank_capacity_l`, `VehicleCatalogEntry.avg_consumption_l_100km`, `VehicleCatalogEntry.category`, `UserPreferences.peer_map_opacity_pct`, `UserPreferences.top3_layout`, `UserPreferences.snooze_interval_min`, `UserPreferences.voice_enabled`, `UserPreferences.tts_feedback`)
- [X] T005 Re-export all new schemas, constants, and types (`CombustionFuelTypeSchema`, `V1_UI_FUEL_TYPES`, `VehicleCatalogCategorySchema`, `VehicleCatalogEntrySchema`, `SnoozeIntervalMinSchema`, `UserPreferencesSchema`, `DEFAULT_USER_PREFERENCES`, and corresponding types) from `packages/shared-types/src/index.ts` (depends on T003, T004)

**Checkpoint**: Foundation ready — `@packride/shared-types` exports all contracts needed for US1–US5.

---

## Phase 3: User Story 1 - Configurar el Vehículo desde el Catálogo Offline o Manualmente (Priority: P1) 🎯 MVP

**Goal**: Deliver the offline Spanish-market combustion motorcycle catalog, pure validation and `source` flip helpers, local-first single-active-vehicle CRUD in SQLite (working without `uid` or network, with anonymous `owner_id` backfill), Zustand store, and `P-02` vehicle configuration UI with delete confirmation.

**Independent Test**: Open `P-02` offline with no account, confirm `electrico` is absent, pick a catalog model, change `initial_fuel_pct`, save (`source = "catalog"`), edit `avg_consumption_l_100km`, save (`source = "manual"`), test invalid input rejection without overwriting previous data, and delete with confirmation back to `"No configurado"`.

### Implementation for User Story 1

- [X] T006 [P] [US1] Populate offline read-only `VEHICLE_CATALOG` (18 Spanish-market combustion motorcycles, sorted alphabetically by `brand` then `model_name`, validated with `VehicleCatalogEntrySchema`) and implement `searchVehicleCatalog` and `getCatalogEntryById` in `packages/vehicle-catalog/src/catalog-data.ts` (citing `data-model.md` `VehicleCatalogEntry.id`, `VehicleCatalogEntry.brand`, `VehicleCatalogEntry.model_name`, `VehicleCatalogEntry.fuel_type`, `VehicleCatalogEntry.tank_capacity_l`, `VehicleCatalogEntry.avg_consumption_l_100km`, `VehicleCatalogEntry.category`; zero `electrico` entries per `FR-013`)
- [X] T007 [US1] Export `VEHICLE_CATALOG`, `searchVehicleCatalog`, and `getCatalogEntryById` from `packages/vehicle-catalog/src/index.ts` (depends on T006)
- [X] T008 [US1] Implement `resolveVehicleSource`, `validateVehicleDraft`, and `VehicleService` (`getActiveVehicle`, `saveVehicle`, `deleteActiveVehicle`, `backfillOwnerId`) in `apps/mobile/src/features/vehicle/services/vehicle-service.ts` enforcing `data-model.md` `VehicleProfile.id`, `VehicleProfile.owner_id`, `VehicleProfile.is_active`, `VehicleProfile.source`, `VehicleProfile.model_name`, `VehicleProfile.fuel_type` (v1 UI narrowed to `CombustionFuelTypeSchema`), `VehicleProfile.tank_capacity_l`, `VehicleProfile.avg_consumption_l_100km`, `VehicleProfile.initial_fuel_pct`, and `VehicleProfile.updated_at`, plus the single-active-vehicle invariant via `LocalRepository`
- [X] T009 [US1] Create `useVehicleStore` Zustand store (state: `activeVehicle`, `isLoading`, `lastError`; actions: `loadVehicle`, `saveVehicle`, `deleteActiveVehicle`, `backfillOwnerId`) in `apps/mobile/src/features/vehicle/store/use-vehicle-store.ts` (depends on T008)
- [X] T010 [US1] Create `ProfileSettingsScreen.tsx` vehicle configuration UI (`P-02`: offline catalog search/picker, editable manual form restricted to `V1_UI_FUEL_TYPES`, inline field validation errors, confirmation dialog to delete active vehicle back to `"No configurado"`, and `source` tracking) in `apps/mobile/src/features/vehicle/components/ProfileSettingsScreen.tsx` (depends on T007, T008, T009)
- [X] T011 [US1] Wire `ProfileSettingsScreen` navigation entry and initial `useVehicleStore.loadVehicle()` + `backfillOwnerId` on anonymous identity acquisition in `apps/mobile/src/App.tsx` (depends on T009, T010)

### Tests for User Story 1

- [X] T012 [P] [US1] Add unit/contract tests for `VEHICLE_CATALOG` integrity (18 entries, Zod parse, zero `electrico`, alphabetical sort), `searchVehicleCatalog` (accent/case-insensitive, empty query), and `getCatalogEntryById` in `packages/vehicle-catalog/src/__tests__/catalog.test.ts`
- [X] T013 [P] [US1] Add unit tests for `resolveVehicleSource`, `validateVehicleDraft`, single-active-vehicle replacement, offline save with `owner_id = null`, invalid save preserving prior row, `backfillOwnerId`, and local `deleteActiveVehicle` in `apps/mobile/src/features/vehicle/__tests__/vehicle-service.test.ts`
- [X] T014 [P] [US1] Add unit tests for `useVehicleStore` vehicle actions and state transitions in `apps/mobile/src/features/vehicle/__tests__/use-vehicle-store.test.ts`

**Checkpoint**: User Story 1 (MVP) is complete and independently testable offline without account or network.

---

## Phase 4: User Story 2 - Calcular y Exponer la Autonomía Restante de Forma Determinista (Priority: P1)

**Goal**: Implement pure deterministic range math in `@packride/vehicle-catalog` (`calculateInitialRangeKm`, `calculateEstimatedRangeKm`) scoped to the active trip's ridden distance and wire dynamic `estimated_range_km` updates into `LocationService` telemetry broadcasts without triggering MapLibre re-renders.

**Independent Test**: Verify `calculateEstimatedRangeKm` returns exact deterministic values (`300`, `200`, `0`, `0` for `tank = 15 L`, `consumption = 5 L/100 km`, `initial_fuel_pct = 100%` at `0`, `100`, `300`, `350 km`), returns `null` when vehicle is `null`, and pushes updates via `LocationService.setEstimatedRangeKm`.

### Implementation for User Story 2

- [X] T015 [P] [US2] Implement pure deterministic `calculateInitialRangeKm` and `calculateEstimatedRangeKm` (0.1 km rounding, negative/non-finite clamping to `0`, `null` when no vehicle) in `packages/vehicle-catalog/src/range.ts` (citing `data-model.md` `VehicleProfile.tank_capacity_l`, `VehicleProfile.avg_consumption_l_100km`, `VehicleProfile.initial_fuel_pct`, `TelemetryFrameDTO.estimated_range_km`)
- [X] T016 [US2] Export `calculateInitialRangeKm` and `calculateEstimatedRangeKm` from `packages/vehicle-catalog/src/index.ts` (depends on T015)
- [X] T017 [US2] Add scalar `setEstimatedRangeKm(rangeKm: number | null): void` method to `LocationService` in `apps/mobile/src/features/driving/services/location-service.ts` so emitted `telemetry_frame` payloads carry updated `TelemetryFrameDTO.estimated_range_km` (`data-model.md`) without React/MapLibre re-renders
- [X] T018 [US2] Recompute `calculateEstimatedRangeKm(activeVehicle, ownProgressSM / 1000)` and push to `locationService.setEstimatedRangeKm(...)` when `activeVehicle` changes or trip progress advances in `apps/mobile/src/App.tsx` (depends on T016, T017, T011)

### Tests for User Story 2

- [X] T019 [P] [US2] Add unit tests for `calculateInitialRangeKm` and `calculateEstimatedRangeKm` (full/partial/empty tank, over-range clamping to `0`, negative/non-finite distance handling, `null` vehicle, determinism) in `packages/vehicle-catalog/src/__tests__/range.test.ts`
- [X] T020 [US2] Extend `apps/mobile/src/features/driving/__tests__/location-service.test.ts` to verify `setEstimatedRangeKm` updates emitted `telemetry_frame.estimated_range_km` dynamically and accepts `null`

**Checkpoint**: User Stories 1 and 2 work independently and together to emit deterministic live range telemetry.

---

## Phase 5: User Story 3 - Rodar y Participar en Grupo Sin Ficha Técnica Configurada (Priority: P1)

**Goal**: Confirm users without an active vehicle can join groups and ride normally, emitting `estimated_range_km: null` and displaying `"No configurado"` in group telemetry/lobby views with zero blocking errors.

**Independent Test**: Join a group and start a trip with `activeVehicle = null`; verify `avg_consumption_l_100km` / `estimated_range_km` render as `"No configurado"` while speed and distance work normally.

### Implementation for User Story 3

- [X] T021 [US3] Audit and update `apps/mobile/src/App.tsx` so starting or joining a group and entering driving mode proceed cleanly when `activeVehicle === null`, explicitly passing `estimatedRangeKm: null` to `LocationService` (depends on T018)
- [X] T022 [US3] Verify `"No configurado"` display fallback when vehicle/consumption/range is `null` in `apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx` (read-only check; update only if missing or inconsistent with `FR-009`)

**Checkpoint**: Users without a configured vehicle can ride and participate in groups without friction.

---

## Phase 6: User Story 4 - Configurar Preferencias Personales y Respetar la Seguridad Vial (Priority: P2)

**Goal**: Persist the 5 non-sensitive personal UI preferences in allowlisted MMKV storage and enforce the road-safety lock blocking `P-02` editing for drivers while `isDriving === true` (keeping Copilot unlocked).

**Independent Test**: Modify all 5 preferences offline, verify persistence across store re-hydration, set `isDriving = true` as driver (`P-02` blocked), and switch to `isCopilot = true` (`P-02` accessible and editable).

### Implementation for User Story 4

- [X] T023 [P] [US4] Extend `USER_UI_PREF_KEYS` with the 5 allowlisted preference keys, add `getNumber`/`setNumber` to `MmkvLike` and `createUiPrefsStore`, and implement Zod-validated `getUserPreferences()` and `saveUserPreferences(patch)` in `apps/mobile/src/shared/mmkv-prefs.ts` (citing `data-model.md` `UserPreferences.peer_map_opacity_pct`, `UserPreferences.top3_layout`, `UserPreferences.snooze_interval_min`, `UserPreferences.voice_enabled`, `UserPreferences.tts_feedback`)
- [X] T024 [P] [US4] Implement pure road-safety guard `canAccessProfileSettings({ isDriving, isCopilot }): boolean` in `apps/mobile/src/features/vehicle/services/vehicle-service.ts` per `FR-011` and `contracts/vehicle-profile-and-prefs.md`
- [X] T025 [US4] Extend `useVehicleStore` in `apps/mobile/src/features/vehicle/store/use-vehicle-store.ts` with `preferences` state, `loadPreferences`, and `updatePreferences(patch)` backed by `uiPrefs` (depends on T023, T009)
- [X] T026 [US4] Add personal preferences controls (`peer_map_opacity_pct` 25–100, `top3_layout` separated/unified, `snooze_interval_min` 5/10/15, `voice_enabled`, `tts_feedback`) and defense-in-depth read-only safety lock notice when `!canAccessProfileSettings(...)` to `apps/mobile/src/features/vehicle/components/ProfileSettingsScreen.tsx` (depends on T024, T025, T010)
- [X] T027 [US4] Gate `P-02` navigation button in `apps/mobile/src/App.tsx` using `canAccessProfileSettings({ isDriving, isCopilot })` so drivers cannot open `P-02` while driving while Copilots keep access (depends on T024, T026, T011)

### Tests for User Story 4

- [X] T028 [P] [US4] Add unit tests for `mmkv-prefs.ts` (default values, round-trip persistence for all 5 keys, invalid/corrupted value fallback, allowlist rejection for forbidden credential keys) in `apps/mobile/src/shared/__tests__/mmkv-prefs.test.ts`
- [X] T029 [P] [US4] Extend `apps/mobile/src/features/vehicle/__tests__/vehicle-service.test.ts` to test `canAccessProfileSettings` across all 4 `{ isDriving, isCopilot }` combinations
- [X] T030 [US4] Extend `apps/mobile/src/features/vehicle/__tests__/use-vehicle-store.test.ts` to cover `loadPreferences` and `updatePreferences` persistence and fallback behavior (depends on T025)

**Checkpoint**: User Story 4 is complete — preferences persist offline in MMKV and `P-02` respects road-safety locking.

---

## Phase 7: User Story 5 - Respaldo Opcional en la Nube para Usuarios Registrados (Priority: P2)

**Goal**: Conditionally enqueue async outbox `upsert` / `delete` events for registered users only (`!isAnonymous && ownerId !== null`), keep anonymous/offline users strictly local, and verify reuse of existing LWW sync and `Log In` conflict resolution (`resolveLoginConflict` + `ConflictResolutionModal`).

**Independent Test**: Save and delete a vehicle offline with a registered context (verify outbox events queued), repeat with anonymous/offline context (verify zero outbox events queued), and confirm `Log In` conflict path remains wired without silent overwrite.

### Implementation for User Story 5

- [X] T031 [US5] Add conditional outbox enqueueing (`entity_type: "vehicle"`, `operation: "upsert"` on save, `operation: "delete"` on delete, skipped when `isAnonymous || ownerId === null`) to `VehicleService` in `apps/mobile/src/features/vehicle/services/vehicle-service.ts` citing `data-model.md` `OutboxEvent` and `VehicleProfile.updated_at`
- [X] T032 [US5] Pass live auth context (`isRegistered`, `ownerId`) from `useAuthStore` into `useVehicleStore.saveVehicle` / `deleteActiveVehicle` calls in `apps/mobile/src/features/vehicle/components/ProfileSettingsScreen.tsx` and confirm `apps/mobile/src/App.tsx` triggers existing `resolveLoginConflict` / `ConflictResolutionModal` on `Log In` with local vehicle data (depends on T031, T026, T027)

### Tests for User Story 5

- [X] T033 [US5] Extend `apps/mobile/src/features/vehicle/__tests__/vehicle-service.test.ts` to verify registered users enqueue `upsert`/`delete` outbox events with UTC `updated_at`, while anonymous and `LocalOnly` users enqueue zero outbox events (depends on T031)

**Checkpoint**: All 5 user stories are implemented and independently testable.

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: Verify static gates, automated test suites, and end-to-end quickstart checks across all affected packages.

- [X] T034 Run Vitest suites with coverage for `@packride/shared-types`, `@packride/vehicle-catalog`, and `@packride/mobile` (`pnpm --filter @packride/shared-types test; pnpm --filter @packride/vehicle-catalog test; pnpm --filter @packride/mobile test -- --coverage`) and confirm 0 retries, 0 failures, and `≥ 70%` coverage on mobile vehicle store/service
- [X] T035 [P] Run monorepo static checks (`pnpm turbo run typecheck lint`) and resolve any strict TypeScript or ESLint issues in touched files
- [X] T036 Validate all scenarios (`A`–`E`) from `specs/006-vehicle-profile-range/quickstart.md` and confirm coverage meets `CONST-QA-002` (`≥ 70%` on mobile vehicle store/service)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Phase 1 — **blocks** all user stories.
- **US1 (Phase 3, P1)**: Depends on Phase 2 — MVP slice.
- **US2 (Phase 4, P1)**: Depends on Phase 2; `T018` wires into `App.tsx` after `T011` (US1).
- **US3 (Phase 5, P1)**: Depends on `T018` (US2) for explicit `estimatedRangeKm: null` audit.
- **US4 (Phase 6, P2)**: `T023`/`T024`/`T028`/`T029` can start right after Phase 2; `T025`–`T027` integrate with `useVehicleStore`, `ProfileSettingsScreen`, and `App.tsx` from US1.
- **US5 (Phase 7, P2)**: Depends on US1 (`VehicleService` & `ProfileSettingsScreen`).
- **Polish (Phase 8)**: Depends on all desired user stories being complete.

### Parallel Opportunities

- **Phase 2**: `T003` and `T004` run in parallel (different files in `packages/shared-types/src/`).
- **Phase 3 (US1)**: `T006` (catalog data) runs in parallel with tests design; `T012`, `T013`, `T014` run in parallel after implementation.
- **Phase 4 (US2)**: `T015` (`packages/vehicle-catalog/src/range.ts`) and `T017` (`location-service.ts`) run in parallel; `T019` and `T020` run in parallel.
- **Phase 6 (US4)**: `T023` (`mmkv-prefs.ts`), `T024` (`canAccessProfileSettings`), `T028` (`mmkv-prefs.test.ts`), and `T029` run in parallel.

---

## Parallel Example: Foundational & US2

```bash
# Phase 2 — parallel schema additions:
Task: "T003 Add CombustionFuelTypeSchema and V1_UI_FUEL_TYPES in packages/shared-types/src/enums.ts"
Task: "T004 Add VehicleCatalogEntrySchema and UserPreferencesSchema in packages/shared-types/src/vehicle.ts"

# Phase 4 (US2) — parallel range formula & LocationService setter:
Task: "T015 Implement calculateInitialRangeKm and calculateEstimatedRangeKm in packages/vehicle-catalog/src/range.ts"
Task: "T017 Add setEstimatedRangeKm to apps/mobile/src/features/driving/services/location-service.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 + User Story 2)

1. Complete Phase 1 (Setup) + Phase 2 (Foundational).
2. Complete Phase 3 (**US1**): offline catalog, validation, SQLite CRUD, `P-02` UI, and tests.
3. Validate US1 independently (offline catalog selection, `source` flip, manual validation, delete).
4. Complete Phase 4 (**US2**) + Phase 5 (**US3**) to expose deterministic `estimated_range_km` in live telemetry and confirm `"No configurado"` fallback.

### Incremental Delivery

1. Setup + Foundational → shared schemas ready.
2. US1 → offline vehicle configuration works end-to-end (MVP).
3. US2 + US3 → deterministic range telemetry & zero-friction unconfigured riding.
4. US4 → MMKV personal preferences & `isDriving` road-safety lock.
5. US5 → conditional outbox backup for registered users + `Log In` conflict preservation.
6. Polish → full Vitest, typecheck, lint, and quickstart verification.


## Phase 9: Convergence

- [X] T037 Trigger non-blocking `syncEngine.flush()` (when online and registered) after `VehicleService.saveVehicle` or `deleteActiveVehicle` enqueues an outbox event in `apps/mobile/src/App.tsx` and `apps/mobile/src/features/vehicle/store/use-vehicle-store.ts` per FR-012 / US5/AC1 (partial)
- [X] T038 Allow browsing all 18 entries of `VEHICLE_CATALOG` (remove unconditional `.slice(0, 6)` truncation or add a show-all toggle with match count) in `apps/mobile/src/features/vehicle/components/ProfileSettingsScreen.tsx` per FR-001 (partial)
- [X] T039 Reject blank `initialFuelPctText` as invalid (`NaN`) instead of coercing `""` to `0` in `ProfileSettingsScreen.handleSave` (`apps/mobile/src/features/vehicle/components/ProfileSettingsScreen.tsx`) per FR-003 (partial)
