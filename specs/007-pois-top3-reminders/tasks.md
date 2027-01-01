---

description: "Task list for feature implementation: POIs, Top 3 Anti-Desvío y Recordatorios"
---

# Tasks: POIs, Top 3 Anti-Desvío y Recordatorios

**Input**: Design documents from `/specs/007-pois-top3-reminders/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/pois-proxy.md](./contracts/pois-proxy.md), [quickstart.md](./quickstart.md)

**Tests**: Included as required by project governance (`CONST-QA-002` / `CONST-QA-004` in `.specify/memory/constitution.md`: coverage `>= 85%` in `@packride/geo-core` and `@packride/voice-intents`, `>= 70%` in `apps/mobile` stores/utilities, `Deno Test` with TB-3 mocks, 0 retries).

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (e.g., `US1`, `US2`, `US3`, `US4`)
- Exact file paths are included in every task description.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Create shared Zod contracts, local storage keys, and SQLite schema additions required across stories.

- [X] T001 Create Zod schemas and DTOs for `FuelPrices` (`FuelPrices.gasolina_95`, `FuelPrices.gasolina_98`, `FuelPrices.diesel`, `FuelPrices.updated_at`), `PoiDTO` (`PoiDTO.id`, `PoiDTO.category`, `PoiDTO.name`, `PoiDTO.lat`, `PoiDTO.lng`, `PoiDTO.exit_s_m`, `PoiDTO.detour_distance_m`, `PoiDTO.detour_duration_sec`, `PoiDTO.oneway_opposite`, `PoiDTO.fuel_prices`), `Top3CandidateDTO` (`Top3CandidateDTO.poi`, `Top3CandidateDTO.distance_to_exit_m`, `Top3CandidateDTO.formatted_distance`), and `PoiProxyResponseDTO` (`PoiProxyResponseDTO.pois`, `PoiProxyResponseDTO.source_cache`, `PoiProxyResponseDTO.prices_status`, `PoiProxyResponseDTO.cell_key`, `PoiProxyResponseDTO.fetched_at`) per [data-model.md](./data-model.md) in `packages/shared-types/src/pois.ts`
- [X] T002 Re-export all POI schemas and types from `packages/shared-types/src/pois.ts` in `packages/shared-types/src/index.ts`
- [X] T003 [P] Add Zod contract and edge-case unit tests for POI DTOs in `packages/shared-types/src/__tests__/pois.test.ts`
- [X] T004 [P] Add non-sensitive MMKV preference key helpers for per-group local category overrides (`pois.category_override.{groupId}`) and corridor cache (`pois.corridor_cache.{groupId}`, `± 2 km`) in `apps/mobile/src/shared/mmkv-prefs.ts`
- [X] T005 [P] Add `CREATE TABLE IF NOT EXISTS refuel_logs` for `RefuelLogLocal` (`RefuelLogLocal.id`, `RefuelLogLocal.vehicle_id`, `RefuelLogLocal.group_id`, `RefuelLogLocal.is_full_tank`, `RefuelLogLocal.liters`, `RefuelLogLocal.total_price_eur`, `RefuelLogLocal.station_poi_id`, `RefuelLogLocal.station_name`, `RefuelLogLocal.created_at`) per [data-model.md](./data-model.md) in `apps/mobile/src/features/sync/db/sqlite-schema.ts`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core pure algorithms, offline voice intent matcher, database migration, and Edge Function shared helpers that block user stories.

**⚠️ CRITICAL**: No user story work should start until this phase is complete.

- [X] T006 Implement pure helpers `isWithinSpainFuelCoverage`, `getOsmCellKey` (`0.1° × 0.1°`), `formatPoiDistance` (`< 975 m` rounded to `50 m`, `>= 975 m` to `0.1 km`, e.g. `"1.0 km"`), and `evaluateTop3Candidates` (anti-desvío `oneway_opposite`, `detour_distance_m <= 1500`, `detour_duration_sec <= 180`, eviction `userProgressM > exit_s_m + 30`, output shape `Top3Result` with `Top3Result.layout`, `Top3Result.fuel` max `3`, `Top3Result.other` max `3`, and `Top3Result.items` max `3` per [data-model.md](./data-model.md)) in `packages/geo-core/src/pois.ts`
- [X] T007 Re-export POI geo-core helpers from `packages/geo-core/src/pois.ts` in `packages/geo-core/src/index.ts`
- [X] T008 [P] Implement deterministic offline reminder voice-intent matcher `matchReminderIntent` (`Sí` / `No` / `Posponer` with accent normalization and `< 100 ms` execution) in `packages/voice-intents/src/index.ts`
- [X] T009 [P] Extend `buildCacheKey` endpoint union in `supabase/functions/_shared/proxy-utils.ts` to accept `'pois_osm' | 'pois_fuel_es'` while preserving `errorJson` compatibility
- [X] T010 Create additive SQL migration extending `endpoint` `CHECK` constraints on `public.proxy_cache` and `public.proxy_rate_limits` for `'pois'`, `'pois_osm'`, and `'pois_fuel_es'`, updating `public.check_and_increment_proxy_rate_limit` and `public.set_proxy_cache`, and adding `public.get_proxy_cache_allow_stale(p_cache_key text)` (restricted to `service_role`) in `supabase/migrations/20270101010000_pois_proxy_cache_endpoints.sql`
- [X] T011 Run `pnpm sync:edge-shared` to synchronize updated `@packride/shared-types` and `@packride/geo-core` artifacts into `supabase/functions/_shared/`
- [X] T012 [P] Add unit tests with coverage (`>= 85%`) for Spain coverage, Portugal exclusion, `0.1°` cell keys, anti-desvío filtering, distance formatting, `+30 m` eviction, and `separated`/`unified` layouts in `packages/geo-core/src/__tests__/pois.test.ts`
- [X] T013 [P] Add unit tests with coverage (`>= 85%`) and `< 100 ms` latency assertion for `matchReminderIntent` in `packages/voice-intents/src/__tests__/reminder-intents.test.ts`

**Checkpoint**: Foundation ready — shared contracts, pure geo-core/voice-intents modules, SQL migration, and Edge sync are complete.

---

## Phase 3: User Story 1 - Visualizar Capas de POIs y Destacar Gasolineras en Conducción (Priority: P1) 🎯 MVP

**Goal**: Show the 5 POI categories (`fuel`, `rest_area`, `lodging`, `restaurant`, `tourism`) on the driving map, inherit group defaults with local per-user override, and visually highlight gas stations (`1.25x` high contrast vs `0.85x` / `65%` opacity for other categories).

**Independent Test**: Open Driving Mode (`P-06`) with group `default_poi_categories`, apply a local category override without altering group settings, and verify `fuel` markers render at `1.25x` scale / full opacity while other active categories render at `0.85x` / `65%` opacity.

### Implementation for User Story 1

- [X] T014 [US1] Create `usePoisStore` Zustand store managing inherited group categories, local per-group category overrides via `mmkv-prefs.ts`, raw `PoiDTO[]` state, and active-category filtering selectors in `apps/mobile/src/features/pois/store/use-pois-store.ts`
- [X] T015 [P] [US1] Implement `PoiCategoryPicker` component allowing individual local override across the 5 categories (`fuel`, `rest_area`, `lodging`, `restaurant`, `tourism`) without mutating group settings in `apps/mobile/src/features/pois/components/PoiCategoryPicker.tsx`
- [X] T016 [P] [US1] Implement `PoiMapLayer` component using MapLibre `ShapeSource`/`SymbolLayer` with memoized GeoJSON updates (`fuel` at `1.25x` scale, `1.0` opacity, higher sort key; other categories at `0.85x` scale, `0.65` opacity) in `apps/mobile/src/features/pois/components/PoiMapLayer.tsx`
- [X] T017 [US1] Add unit tests verifying group inheritance, local override isolation, and active-category filtering in `apps/mobile/src/features/pois/__tests__/use-pois-store.test.ts`

**Checkpoint**: User Story 1 is functional and independently testable.

---

## Phase 4: User Story 2 - Consultar el Widget *Top 3* Anti-Desvío con Actualización en Marcha (Priority: P1)

**Goal**: Provide a compact *Top 3* widget (`separated` | `unified`) showing only valid forward-direction candidates (`!oneway_opposite`, `Δd <= 1.5 km`, `Δt <= 3 min`), formatted distances (`50 m` / `0.1 km`), and immediate eviction once `s_usuario > s_salida + 30 m`.

**Independent Test**: Feed synthetic candidates (one `oneway_opposite`, one `Δd > 1.5 km`, one `Δt > 3 min`, and four valid), verify only the top 3 valid appear with correct distance formatting, verify immediate eviction when advancing past `exit_s_m + 30 m`, and toggle between `separated` and `unified`.

### Implementation for User Story 2

- [X] T018 [US2] Wire `evaluateTop3Candidates` from `@packride/geo-core`, user longitudinal progress (`userProgressM`), and `Top3Layout` (`separated` | `unified`) selectors into `apps/mobile/src/features/pois/store/use-pois-store.ts`
- [X] T019 [US2] Implement `Top3Widget` component rendering `separated` (two sections: up to 3 `fuel` and up to 3 other active POIs) and `unified` (one mixed list of up to 3) with `formatted_distance` and stop-proposal tap callback in `apps/mobile/src/features/pois/components/Top3Widget.tsx`
- [X] T020 [US2] Add unit tests verifying anti-desvío projection, `+30 m` exit eviction, `0`/`1`/`2`/`3` candidate counts, and `separated`/`unified` switching in `apps/mobile/src/features/pois/__tests__/top3-integration.test.ts`

**Checkpoint**: User Stories 1 and 2 work independently and together.

---

## Phase 5: User Story 3 - Consultar Precios Oficiales de Combustible en España con Protección de Cuotas y Cobertura (Priority: P1)

**Goal**: Route all mobile POI and Spain official fuel price lookups exclusively through `GET /functions/v1/pois-proxy` with `7 d` OSM cell caching (`0.1° × 0.1°`), `12 h` national fuel prices caching, `15 req/min` rate limiting, `422 GEO_OUT_OF_COVERAGE` outside Spain, and graceful stale/local corridor cache fallbacks.

**Independent Test**: Call `pois-proxy` with TB-3 mocks verifying `7 d` / `12 h` cache reuse, `422 GEO_OUT_OF_COVERAGE` for out-of-Spain price requests, `429 RATE_LIMITED` on the 16th request/min, `stale_fallback` when the Ministry API fails, and offline corridor fallback (`± 2 km`) in `pois-proxy-client.ts`.

### Implementation for User Story 3

- [X] T021 [US3] Implement `GET /functions/v1/pois-proxy` per [contracts/pois-proxy.md](./contracts/pois-proxy.md) (JWT auth, rate limit `15 req/min`, Spain coverage check via `isWithinSpainFuelCoverage` returning `422 GEO_OUT_OF_COVERAGE`, `7 d` `pois_osm` cell cache `0.1° × 0.1°`, `12 h` `pois_fuel_es:national` cache, `stale_fallback` via `get_proxy_cache_allow_stale`, normalized `errorJson`, and PII-free logging) in `supabase/functions/pois-proxy/index.ts`
- [X] T022 [P] [US3] Add Deno unit/contract tests with TB-3 mocks covering cache hit/miss, `7 d` / `12 h` TTLs, `422 GEO_OUT_OF_COVERAGE`, `429 RATE_LIMITED` (16th req), `stale_fallback`, `401 UNAUTHORIZED`, and Zod response conformance in `supabase/functions/pois-proxy/pois-proxy.test.ts`
- [X] T023 [US3] Implement exclusive mobile proxy client calling only `GET /functions/v1/pois-proxy` with MMKV corridor cache (`± 2 km`) fallback on network/upstream errors (zero direct third-party URLs) in `apps/mobile/src/features/pois/services/pois-proxy-client.ts`
- [X] T024 [US3] Integrate `pois-proxy-client` into `apps/mobile/src/features/pois/store/use-pois-store.ts` and add unit tests covering successful fetch, `out_of_coverage` handling, and offline corridor cache fallback in `apps/mobile/src/features/pois/__tests__/pois-proxy-client.test.ts`

**Checkpoint**: User Stories 1, 2, and 3 are complete with strict external-provider isolation (`CONST-CTR-005`).

---

## Phase 6: User Story 4 - Recibir Recordatorios de Parada y Combustible con Aprobación Obligatoria y *Snooze* Limitado (Priority: P2)

**Goal**: Trigger visual + spoken stop/fuel reminders (`stop_frequency_km`, fuel `<= 20%` or `<= 50 km`, consolidated prioritizing fuel), enforce explicit **Sí** / **No** / **Posponer** with touch/offline-voice parity, `30 s` timeout without consuming snooze, strict max `3` snoozes (`+15 km` / `+15 min`), route **Sí** to the group stop-proposal flow (Top 1 valid candidate), exclude copilots from personal fuel/refuel alerts, and detect gas-station dwell (`<= 100 m`, `< 10 km/h`, `>= 15 s`) to show «¿Has repostado?» persisted local-first in SQLite.

**Independent Test**: Simulate reaching stop/fuel thresholds (including simultaneous trigger), verify consolidation, verify `30 s` timeout hides without incrementing snoozes, verify 3 snoozes disable the **Posponer** action, verify **No** resets cycle and `snoozes = 0`, verify **Sí** selects Top 1 valid candidate without editing `group_routes`, verify copilot exclusion, and simulate `<= 100 m` / `< 10 km/h` / `>= 15 s` dwell to trigger «¿Has repostado?» and persist `refuel_logs` locally.

### Implementation for User Story 4

- [X] T025 [US4] Implement pure reminder state machine managing `ReminderState` (`ReminderState.status`, `ReminderState.reason`, `ReminderState.snoozes`, `ReminderState.snooze_unit`, `ReminderState.next_trigger_km`, `ReminderState.next_trigger_at_ms`, `ReminderState.shown_at_ms`, `ReminderState.fuel_limit_dismissed`) per [data-model.md](./data-model.md) (consolidation prioritizing fuel, `<= 20%` / `<= 50 km` threshold, `stop_frequency_km`, `30 s` timeout without snooze increment, max `3` snoozes with `+15 km`/`+15 min`, **No** full cycle reset + `snoozes = 0`, **Sí** resets `snoozes = 0` + Top 1 candidate selection, copilot exclusion) in `apps/mobile/src/features/pois/services/reminder-engine.ts`
- [X] T026 [P] [US4] Implement stop/gas-station dwell detector (`<= 100 m` haversine distance, speed `< 10 km/h`, continuous `>= 15 s` after accepted stop: emits `stop_completed` for any accepted stop POI to reset `snoozes`, and `refuel_prompt` when near any `fuel` POI; `refuel_prompt` disabled for copilots) in `apps/mobile/src/features/pois/services/refuel-detector.ts`
- [X] T027 [P] [US4] Implement local-first SQLite repository persisting and reading `RefuelLogLocal` (`RefuelLogLocal.id`, `RefuelLogLocal.vehicle_id`, `RefuelLogLocal.group_id`, `RefuelLogLocal.is_full_tank`, `RefuelLogLocal.liters`, `RefuelLogLocal.total_price_eur`, `RefuelLogLocal.station_poi_id`, `RefuelLogLocal.station_name`, `RefuelLogLocal.created_at`) per [data-model.md](./data-model.md) in `apps/mobile/src/features/pois/services/refuel-repository.ts`
- [X] T028 [US4] Wire `reminder-engine`, `refuel-detector`, `refuel-repository`, `matchReminderIntent` (`@packride/voice-intents`), a decoupled `ReminderSpeaker` TTS port, and an injected `onProposeStop(poi: PoiDTO) => Promise<void>` callback port into `apps/mobile/src/features/pois/store/use-pois-store.ts` (including updating estimated vehicle fuel/autonomy when `tank_capacity_l` is known and resetting the fuel reminder cycle on refuel confirmation)
- [X] T029 [P] [US4] Implement `ReminderBanner` component with touch/voice parity (**Sí** / **No** / **Posponer**; disabling **Posponer** after `3` snoozes) and stop-proposal routing on **Sí** in `apps/mobile/src/features/pois/components/ReminderBanner.tsx`
- [X] T030 [P] [US4] Implement `RefuelPromptModal` component («¿Has repostado?» with **Tanque lleno**, manual **Litros** text input normalizing `,`/`.` with `> 0` validation, and optional **Precio total** field `>= 0`) reusable in both Driving Mode alert and Lobby; if `tank_capacity_l` / `vehicle_id` is absent, still save `RefuelLogLocal` and reset the fuel cycle without updating autonomy % in `apps/mobile/src/features/pois/components/RefuelPromptModal.tsx`
- [X] T031 [US4] Add unit tests covering reminder transitions, consolidation, `30 s` timeout, snooze cap (`3`), **No**/**Sí** resets, voice-intent parity, copilot exclusion, dwell detection, and SQLite refuel persistence in `apps/mobile/src/features/pois/__tests__/reminder-engine.test.ts` and `apps/mobile/src/features/pois/__tests__/refuel.test.ts`

**Checkpoint**: All 4 user stories are implemented and independently testable.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Screen integration, static/security compliance checks, and full validation against [quickstart.md](./quickstart.md).

- [X] T032 Integrate `PoiMapLayer`, `PoiCategoryPicker`, `Top3Widget`, `ReminderBanner`, and `RefuelPromptModal` into `apps/mobile/src/features/driving/components/DrivingScreen.tsx` and `RefuelPromptModal` into `apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx`, wiring `onProposeStop` to the group stop-proposal flow and enforcing copilot restrictions (no personal fuel alerts, no voting/direct edits to `group_routes`)
- [X] T033 Audit `apps/mobile/` for zero direct external POI/Overpass/Ministry URLs (`CONST-CTR-005`), run `pnpm sync:edge-shared:check`, `pnpm typecheck`, `pnpm lint`, and Vitest coverage gates (`>= 85%` in `@packride/geo-core` and `@packride/voice-intents`, `>= 70%` in `@packride/mobile`)
- [X] T034 Run `deno test --allow-env --allow-net supabase/functions/pois-proxy/pois-proxy.test.ts` and validate all end-to-end scenarios in [quickstart.md](./quickstart.md)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: No dependencies — start immediately.
- **Phase 2 (Foundational)**: Depends on Phase 1 completion (`T001`–`T002` required for `T006`, `T009`, `T011`). Blocks all user stories.
- **Phase 3 (US1)**: Depends on Phase 2.
- **Phase 4 (US2)**: Depends on Phase 2 and shares `use-pois-store.ts` with US1 (sequence `T018` after `T014`).
- **Phase 5 (US3)**: Depends on Phase 2. `T021`–`T022` (Edge Function) can run in parallel with US1/US2; `T024` integrates into `use-pois-store.ts`.
- **Phase 6 (US4)**: Depends on Phase 2 (`T005`, `T008`). `T025`–`T027` and `T029`–`T030` can run in parallel; `T028` integrates into `use-pois-store.ts`.
- **Phase 7 (Polish)**: Depends on completion of US1–US4.

### User Story Dependencies

- **US1 (P1)**: Independent after Foundational — delivers MVP map layer + local category override + fuel highlight.
- **US2 (P1)**: Independently testable after Foundational; extends `usePoisStore` with `Top3Widget`.
- **US3 (P1)**: Independently testable via `Deno Test` and `pois-proxy-client` tests after Foundational.
- **US4 (P2)**: Independently testable via `reminder-engine`, `refuel-detector`, and `refuel-repository` unit tests; uses Top 1 candidate from US2 when responding **Sí**.

### Parallel Opportunities

- Phase 1: `T003`, `T004`, `T005` in parallel once `T001`–`T002` finish.
- Phase 2: `T008` and `T009` in parallel with `T006`–`T007`; `T012` and `T013` in parallel after implementation.
- Phase 3 (US1): `T015` and `T016` in parallel with `T014`.
- Phase 5 (US3): `T022` in parallel with `T023` once `T021` contract is ready.
- Phase 6 (US4): `T025`, `T026`, `T027`, `T029`, and `T030` can all be authored in parallel before wiring in `T028`.

---

## Parallel Example: User Story 4

```text
# Author independent US4 services and UI components in parallel:
T025: apps/mobile/src/features/pois/services/reminder-engine.ts
T026: apps/mobile/src/features/pois/services/refuel-detector.ts
T027: apps/mobile/src/features/pois/services/refuel-repository.ts
T029: apps/mobile/src/features/pois/components/ReminderBanner.tsx
T030: apps/mobile/src/features/pois/components/RefuelPromptModal.tsx

# Then wire together in store:
T028: apps/mobile/src/features/pois/store/use-pois-store.ts
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup (`T001`–`T005`)
2. Complete Phase 2: Foundational (`T006`–`T013`)
3. Complete Phase 3: User Story 1 (`T014`–`T017`)
4. **STOP and VALIDATE**: Confirm map layers, local category override, and `1.25x` fuel highlighting work independently.

### Incremental Delivery

1. Setup + Foundational → Shared types, pure geo-core, voice matcher, DB migration, Edge sync ready.
2. Add US1 → Visual layers & fuel highlight (MVP!).
3. Add US2 → *Top 3* anti-desvío widget with `+30 m` eviction.
4. Add US3 → Secure `pois-proxy` Edge Function + Spain fuel prices + corridor cache fallback.
5. Add US4 → Consolidated stop/fuel reminders, voice/touch parity, snooze cap `3`, and «¿Has repostado?» local-first logging.
6. Phase 7 → Screen integration + full CI/constitution validation gates.

---

## Phase 8: Convergence

- [X] T035 Fix `evaluateReminderTick` in `apps/mobile/src/features/pois/services/reminder-engine.ts` so `status === "snoozed"` suppresses `fuel_limit`/`consolidated` re-triggers until `next_trigger_km` or `next_trigger_at_ms` is reached, and add regression tests in `apps/mobile/src/features/pois/__tests__/reminder-engine.test.ts` per FR-014 / US4/AC3 (partial)
- [X] T036 Instantiate `createPoisStore` with concrete dependencies (`uiPrefs`, `createPoisProxyClient`, `createRefuelRepository`, `ReminderSpeaker`, `onProposeStop`, `onUpdateVehicleFuel`) and wire `usePoisStore`, `isCopilot`, `onProposePoiStop`, `currentDistanceKm`, `stopFrequencyKm` into `<DrivingScreen>` and refuel prompt props into `<GroupLobbyScreen>` in `apps/mobile/src/App.tsx` per FR-002..FR-017 / T032 (missing)
- [X] T037 Add route-projection/enrichment step between `pois-proxy` responses (which return `null` for `exit_s_m`, `detour_distance_m`, `detour_duration_sec`) and `evaluateTop3Candidates` in `@packride/geo-core` / `apps/mobile/src/features/pois/store/use-pois-store.ts` so live POIs populate the Top 3 widget per FR-004, FR-005, FR-007 / SC-001 (missing)
- [X] T038 Wire live telemetry/interval hooks in `apps/mobile/src/App.tsx` or `apps/mobile/src/features/driving/components/DrivingScreen.tsx` to call `tickReminder`, `processDwellSample`, spoken `ReminderSpeaker` TTS feedback, and offline voice `handleReminderVoice` per FR-012, FR-013, FR-017 / CONST-AI-001 (partial)
- [X] T039 Pass active `vehicleId`, `tankCapacityL`, and `currentFuelPct` into `poisState.confirmRefuel` from `apps/mobile/src/features/driving/components/DrivingScreen.tsx` (and `apps/mobile/src/App.tsx` for Lobby) so confirming a refuel persists `vehicle_id` and updates vehicle autonomy % per FR-017 / SC-008 (partial)
- [X] T040 Update `evaluateReminderTick` in `apps/mobile/src/features/pois/services/reminder-engine.ts` so the `30 s` auto-hide timeout suppresses immediate re-trigger on the next tick without consuming a snooze per FR-013 / US4/AC2 (partial)
- [X] T041 Review/update `apps/mobile/src/features/pois/components/PoiMapLayer.tsx` to use category-distinct `SymbolLayer` icons (or document `CircleLayer` as final design) while preserving `fuel` `1.25x` / `1.0` opacity vs `0.85x` / `0.65` opacity per FR-003 / plan: PoiMapLayer (partial)
- [X] T042 Handle the case where the Ministry fuel API fails and no stale cache exists in `supabase/functions/pois-proxy/index.ts` so `prices_status` accurately reflects unavailable vs served stale snapshot per FR-011 / contracts/pois-proxy.md (partial)

---

## Phase 9: Convergence

- [X] T043 Connect `reminderSpeaker.speak` to a real local TTS engine (respecting `preferences.tts_feedback`) and wire an offline voice listener/entry point calling `usePoisStore.getState().handleReminderVoice` in `apps/mobile/src/App.tsx` / `apps/mobile/src/features/driving/components/DrivingScreen.tsx` per FR-013 / US4/AC1 / CONST-AI-001 (partial)
- [X] T044 Replace direct leader `addWaypoint` mutation and non-leader `Alert.alert` stub in `onProposeStop` / `onProposePoiStop` (`apps/mobile/src/App.tsx`) with integration to the group `stop-proposals` flow (without unilaterally editing `group_routes`) once available, and keep `acceptedStopPoi` synced with accepted proposals per FR-015 / US4/AC2 / CONST-CTR-004 (partial)
- [X] T045 Refine `oneway_opposite` detection so `tags.oneway === "yes"` is evaluated against the user's travel direction (not only static `tags.oneway === "-1"`) in `supabase/functions/pois-proxy/index.ts` and/or `projectPoisOntoRoute` in `packages/geo-core/src/pois.ts` per FR-005 / US2/AC1 (partial)
- [X] T046 Trigger `usePoisStore.getState().fetchPoisForLocation` when the driving rider enters a new `0.1° × 0.1°` cell (`getOsmCellKey`) along the route rather than only once from `activeRouteOrigin` in `apps/mobile/src/App.tsx` per FR-011 / US3/AC1 (partial)

---

## Phase 10: Convergence

- [X] T047 Remove the `if (self?.is_copilot) return;` guard in `submitPoiStopProposal` (`apps/mobile/src/App.tsx`) so copilots (`is_copilot = true`) can send stop proposals from Top 3/map taps while keeping votes, direct `group_routes` edits, and personal fuel/refuel alerts blocked per FR-015 (contradicts)
- [ ] T048 Add `expo-speech` (or another linked local TTS dependency) to `apps/mobile/package.json` so `createReminderSpeaker` (`apps/mobile/src/features/pois/services/reminder-speaker.ts`) actually speaks reminders on iOS/Android instead of silently returning `null`, and wire a real offline microphone/STT input feeding `handleReminderVoice` (beyond the touch-only chips in `ReminderBanner.tsx`) per FR-013 / US4/AC1 / CONST-AI-001 (partial)
- [X] T049 Populate `road_heading_deg` for `oneway="yes"` POIs in `supabase/functions/pois-proxy/index.ts` (or compute direction from Overpass way geometry) so the `angularDifferenceDeg` opposite-direction check in `projectPoisOntoRoute` (`packages/geo-core/src/pois.ts`) executes for live OSM data instead of remaining dead code per FR-005 / US2/AC1 (partial)
- [ ] T050 Replace the `Alert.alert` stub in `submitPoiStopProposal` (`apps/mobile/src/App.tsx`) with a real client call to the group `stop-proposals` Edge Function once that function is implemented, keeping `acceptedStopPoi` synced with accepted group proposals per FR-015 / US4/AC2 (partial)

---

## Phase 11: Convergence

- [ ] T051 Wire a real offline microphone/STT input feeding `usePoisStore.getState().handleReminderVoice` in `apps/mobile/src/App.tsx` / `apps/mobile/src/features/driving/components/DrivingScreen.tsx` (beyond the simulated touch chips in `apps/mobile/src/features/pois/components/ReminderBanner.tsx`); note that local TTS via `expo-speech` (`~13.1.7`) is already installed in `apps/mobile/package.json` per FR-013 / US4/AC1 / CONST-AI-001 (partial)
- [ ] T052 Replace the `Alert.alert` stub and immediate local `setAcceptedStopPoi(poi)` call in `submitPoiStopProposal` (`apps/mobile/src/App.tsx`) with a real client call to the group `stop-proposals` Edge Function (not yet present under `supabase/functions/`) and sync `acceptedStopPoi` from accepted group proposals per FR-015 / US4/AC2 / CONST-CTR-004 (partial)
