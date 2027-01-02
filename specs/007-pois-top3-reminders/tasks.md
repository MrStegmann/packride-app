---

description: "Task list for feature implementation: POIs, Próxima Parada Más Cercana Anti-Desvío y Recordatorios"
---

# Tasks: POIs, Próxima Parada Más Cercana Anti-Desvío y Recordatorios

**Input**: Design documents from `/specs/007-pois-top3-reminders/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/pois-proxy.md](./contracts/pois-proxy.md), [quickstart.md](./quickstart.md)

**Tests**: Included as required by project governance (`CONST-QA-002` / `CONST-QA-004` in `.specify/memory/constitution.md`: coverage `>= 85%` in `@packride/geo-core` and `@packride/voice-intents`, `>= 70%` in `apps/mobile` stores/utilities, `Deno Test` with TB-3 mocks, 0 retries).

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each story.

> **Migration note (2027-01-02)**: An earlier *Top 3* implementation exists in the repo. Tasks below update/refactor existing modules to the **Próxima Parada Más Cercana** model (`NearestStopCandidateDTO`, `NearestStopsResult`, `evaluateNearestStops`, `NearestStopsWidget`, `next_fuel` `5.0 km` / `4 min` threshold + hysteresis, `<= 250 m` unification, `matchNearestStopIntent` 1:1 offline voice parity) and close remaining gaps.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (e.g., `US1`, `US2`, `US3`, `US4`)
- Exact file paths are included in every task description.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Align shared Zod contracts, local storage keys, and SQLite schema with [data-model.md](./data-model.md) and [contracts/pois-proxy.md](./contracts/pois-proxy.md).

- [X] T001 Update Zod schemas and DTOs in `packages/shared-types/src/pois.ts`: replace `Top3CandidateDTOSchema` / `Top3CandidateDTO` with `NearestStopCandidateDTOSchema` / `NearestStopCandidateDTO` (`NearestStopCandidateDTO.poi`, `NearestStopCandidateDTO.combined_categories`, `NearestStopCandidateDTO.distance_to_exit_m`, `NearestStopCandidateDTO.formatted_distance`, `NearestStopCandidateDTO.exceeds_remaining_range`), keep `FuelPrices` (`FuelPrices.gasolina_95`, `FuelPrices.gasolina_98`, `FuelPrices.diesel`, `FuelPrices.updated_at`), `PoiDTO` (`PoiDTO.id`, `PoiDTO.category`, `PoiDTO.name`, `PoiDTO.lat`, `PoiDTO.lng`, `PoiDTO.exit_s_m`, `PoiDTO.detour_distance_m`, `PoiDTO.detour_duration_sec`, `PoiDTO.oneway_opposite`, `PoiDTO.fuel_prices`), `PoiProxyResponseDTO` (`PoiProxyResponseDTO.pois`, `PoiProxyResponseDTO.source_cache`, `PoiProxyResponseDTO.prices_status`, `PoiProxyResponseDTO.cell_key`, `PoiProxyResponseDTO.fetched_at`), and `RefuelLogLocal` (`RefuelLogLocal.id`, `RefuelLogLocal.vehicle_id`, `RefuelLogLocal.group_id`, `RefuelLogLocal.is_full_tank`, `RefuelLogLocal.liters`, `RefuelLogLocal.total_price_eur`, `RefuelLogLocal.station_poi_id`, `RefuelLogLocal.station_name`, `RefuelLogLocal.created_at`) per [data-model.md](./data-model.md), and align `PoiProxyPricesStatusSchema` with [contracts/pois-proxy.md](./contracts/pois-proxy.md)
- [X] T002 Re-export `NearestStopCandidateDTOSchema` and `NearestStopCandidateDTO` and remove `Top3CandidateDTOSchema` / `Top3CandidateDTO` in `packages/shared-types/src/index.ts`; check/deprecate obsolete `Top3LayoutSchema` / `Top3Layout` references in `packages/shared-types/src/enums.ts`, `packages/shared-types/src/vehicle.ts`, and `packages/shared-types/src/__tests__/shared-types.test.ts`
- [X] T003 [P] Update Zod contract and edge-case tests in `packages/shared-types/src/__tests__/pois.test.ts` covering `FuelPrices`, `PoiDTO`, `NearestStopCandidateDTO` (`combined_categories`, `exceeds_remaining_range`), `PoiProxyResponseDTO`, and `RefuelLogLocal`
- [X] T004 [P] Verify non-sensitive MMKV preference helpers (`pois.category_override.{groupId}` and `pois.corridor_cache.{groupId}` `± 2 km`), remove obsolete `top3Layout` read/write paths in `apps/mobile/src/shared/mmkv-prefs.ts`, and update `apps/mobile/src/shared/__tests__/mmkv-prefs.test.ts`
- [X] T005 [P] Verify `CREATE TABLE IF NOT EXISTS refuel_logs` in `apps/mobile/src/features/sync/db/sqlite-schema.ts` matches every `RefuelLogLocal` column constraint (`RefuelLogLocal.id`, `RefuelLogLocal.vehicle_id`, `RefuelLogLocal.group_id`, `RefuelLogLocal.is_full_tank`, `RefuelLogLocal.liters`, `RefuelLogLocal.total_price_eur`, `RefuelLogLocal.station_poi_id`, `RefuelLogLocal.station_name`, `RefuelLogLocal.created_at`) per [data-model.md](./data-model.md)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core pure algorithms, offline voice intent matchers, DB migration check, and Edge Function sync required by all user stories.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [X] T006 Refactor `packages/geo-core/src/pois.ts`: remove `Top3Layout`, `Top3Result`, and `evaluateTop3Candidates`; implement `evaluateNearestStops` returning `NearestStopsResult` (`NearestStopsResult.fuel`, `NearestStopsResult.next_fuel`, `NearestStopsResult.restaurant`, `NearestStopsResult.rest_area`) per [data-model.md](./data-model.md) with anti-desvío (`!oneway_opposite`, `detour_distance_m <= 1500`, `detour_duration_sec <= 180`), eviction (`userProgressM > exit_s_m + 30`), widget-only categories (`fuel`, `restaurant`, `rest_area`; excluding `lodging`/`tourism`), unification when distance `<= 250 m` or shared `exit_s_m` (priority `fuel` > `restaurant` > `rest_area`, populating `combined_categories`), `rest_area` active only when purely rest, `next_fuel` visible at `<= 5000 m` or `ETA <= 240 s` (hysteresis hide at `> 5500 m` and `ETA > 270 s`, pre-warm at `<= 6000 m`), and `exceeds_remaining_range` set when `remainingRangeKm` is known and `distance_to_exit_m > remainingRangeKm * 1000`; keep `isWithinSpainFuelCoverage`, `getOsmCellKey` (`0.1° × 0.1°`), `formatPoiDistance`, and `projectPoisOntoRoute`
- [X] T007 Update re-exports in `packages/geo-core/src/index.ts` to expose `evaluateNearestStops`, `NearestStopsResult`, and remove `evaluateTop3Candidates`, `Top3Result`, and `Top3Layout`
- [X] T008 [P] Extend `packages/voice-intents/src/index.ts` with deterministic offline `matchNearestStopIntent` (`PROPOSE_FUEL`, `PROPOSE_NEXT_FUEL`, `PROPOSE_RESTAURANT`, `PROPOSE_REST_AREA`) alongside `matchReminderIntent` (`VOTE_YES`, `VOTE_NO`, `SNOOZE_REMINDER`) with accent normalization and `< 100 ms` execution (`CONST-AI-001`)
- [X] T009 [P] Verify `buildCacheKey` endpoint union (`'pois_osm' | 'pois_fuel_es'`) in `supabase/functions/_shared/proxy-utils.ts` and additive SQL migration (`'pois'`, `'pois_osm'`, `'pois_fuel_es'`, `get_proxy_cache_allow_stale`, closed RLS) in `supabase/migrations/20270101010000_pois_proxy_cache_endpoints.sql`
- [X] T010 Run `pnpm sync:edge-shared` to synchronize updated `@packride/shared-types` and `@packride/geo-core` artifacts into `supabase/functions/_shared/`
- [X] T011 [P] Update unit and coverage tests (`>= 85%`) in `packages/geo-core/src/__tests__/pois.test.ts` covering `evaluateNearestStops` (anti-desvío, `+30 m` eviction, `<= 250 m`/shared-exit unification and priority, pure `rest_area`, `lodging`/`tourism` exclusion, `next_fuel` `5.0 km`/`4 min` trigger, `5.5 km`/`4.5 min` hysteresis, `6.0 km` pre-warm, `exceeds_remaining_range`, Spain coverage, Portugal exclusion, `0.1°` cell key, and distance formatting)
- [X] T012 [P] Update unit and coverage tests (`>= 85%`) in `packages/voice-intents/src/__tests__/reminder-intents.test.ts` covering `matchReminderIntent` and `matchNearestStopIntent` with `< 100 ms` p95 latency assertions

**Checkpoint**: Foundation ready — shared contracts, pure `evaluateNearestStops`, offline voice matchers, SQL migration, and Edge sync are ready.

---

## Phase 3: User Story 1 - Visualizar Capas de POIs y Destacar Gasolineras en Conducción (Priority: P1) 🎯 MVP

**Goal**: Display all 5 POI categories (`fuel`, `rest_area`, `lodging`, `restaurant`, `tourism`) on the driving map, inherit group defaults with local per-user override, and visually highlight gas stations (`1.25x` high contrast vs `0.85x` / `65%` opacity for other categories).

**Independent Test**: Open Driving Mode (`P-06`) with group `default_poi_categories`, apply a local category override without altering group settings, and verify `fuel` markers render at `1.25x` / `1.0` opacity while other active categories (including map-only `lodging`/`tourism`) render at `0.85x` / `0.65` opacity.

### Implementation for User Story 1

- [X] T013 [US1] Verify and clean `apps/mobile/src/features/pois/store/use-pois-store.ts` for group `default_poi_categories` inheritance, local per-group category overrides via `mmkv-prefs.ts`, and active-category filtering across all 5 categories
- [X] T014 [P] [US1] Verify `apps/mobile/src/features/pois/components/PoiCategoryPicker.tsx` allows individual local override across `fuel`, `rest_area`, `lodging`, `restaurant`, and `tourism` without mutating group settings
- [X] T015 [P] [US1] Verify `apps/mobile/src/features/pois/components/PoiMapLayer.tsx` renders MapLibre `ShapeSource`/`SymbolLayer` with memoized GeoJSON (`fuel` `1.25x` / `1.0` opacity vs other categories `0.85x` / `0.65` opacity) and tap selection for map-only `lodging`/`tourism` markers
- [X] T016 [US1] Verify and update unit tests for group inheritance, local override isolation, and map-layer styling in `apps/mobile/src/features/pois/__tests__/use-pois-store.test.ts` and `apps/mobile/src/features/pois/__tests__/poi-map-layer.test.ts`

**Checkpoint**: User Story 1 is independently functional and testable.

---

## Phase 4: User Story 2 - Consultar la Próxima Parada Más Cercana Anti-Desvío con Umbral de 5 km para Gasolineras (Priority: P1)

**Goal**: Replace *Top 3* (`separated` | `unified`) with the **Próxima Parada Más Cercana** widget showing 1 closest valid stop per active type (`fuel`, `restaurant`, pure `rest_area`), unified multi-icon buttons when `<= 250 m` or same exit (`fuel` > `restaurant` > `rest_area`), `lodging`/`tourism` map-only, and a 2nd `next_fuel` button at `<= 5.0 km` / `<= 4 min` (hysteresis `> 5.5 km` & `ETA > 4.5 min`, pre-warm `<= 6.0 km`, amber highlight if `distance > remainingRangeKm`), with 1:1 offline voice parity.

**Independent Test**: Feed synthetic candidates (one `oneway_opposite`, one `Δd > 1.5 km`, one `Δt > 3 min`, nearby `fuel` + `rest_area` `<= 250 m`, `lodging`/`tourism`, and 2 valid gas stations). Verify only 1 stop per type appears, unified icons propose the highest-priority POI, `next_fuel` appears at `<= 5.0 km` with absolute distance and amber highlight when exceeding `remainingRangeKm`, hysteresis holds until `> 5.5 km` & `ETA > 4.5 min`, exits evict after `+30 m`, and voice intents match all 4 widget buttons.

### Implementation for User Story 2

- [X] T017 [US2] Refactor `apps/mobile/src/features/pois/store/use-pois-store.ts` to replace `top3Layout` / `setTop3Layout` / `getTop3` with `evaluateNearestStops`, persist `wasNextFuelVisible` hysteresis state, expose `getNearestStops(remainingRangeKm?)` and `shouldPrewarmNextFuel()`, and add `handleNearestStopVoice(utterance)` wired to `matchNearestStopIntent` (1:1 parity for `fuel`, `next_fuel`, `restaurant`, `rest_area`)
- [X] T018 [US2] Implement `apps/mobile/src/features/pois/components/NearestStopsWidget.tsx` replacing `Top3Widget.tsx`: render 1 closest stop per active type (`fuel`, `restaurant`, pure `rest_area`), render combined icons when `combined_categories.length > 1`, render `next_fuel` second button with absolute `formatted_distance` and mandatory amber highlight when `exceeds_remaining_range === true`, and invoke stop-proposal callback on tap
- [X] T019 [US2] Wire `NearestStopsWidget`, `remainingRangeKm`, and `onProposePoiStop` into `apps/mobile/src/features/driving/components/DrivingScreen.tsx`
- [X] T020 [US2] Replace `apps/mobile/src/features/pois/__tests__/top3-integration.test.ts` with `apps/mobile/src/features/pois/__tests__/nearest-stops-integration.test.ts` covering anti-desvío, `+30 m` eviction, `<= 250 m`/shared-exit unification, pure `rest_area`, `lodging`/`tourism` exclusion, `next_fuel` threshold/hysteresis/pre-warm/amber highlight, and 1:1 `matchNearestStopIntent` voice parity

**Checkpoint**: User Stories 1 and 2 work independently and together.

---

## Phase 5: User Story 3 - Consultar Precios Oficiales de Combustible en España con Protección de Cuotas y Cobertura (Priority: P1)

**Goal**: Route all mobile POI and Spain official fuel price lookups exclusively through `GET /functions/v1/pois-proxy` with `7 d` OSM cell caching (`0.1° × 0.1°`), `12 h` national fuel prices caching, `15 req/min` rate limiting, `422 GEO_OUT_OF_COVERAGE` for `prices_only=true` outside Spain, `200 OK` with `prices_status: "out_of_coverage"` for mixed queries outside Spain, and graceful stale/corridor cache fallbacks.

**Independent Test**: Run `pois-proxy.test.ts` with TB-3 mocks verifying `7 d` / `12 h` cache reuse, `422 GEO_OUT_OF_COVERAGE` on `prices_only=true`, `200 OK` with `out_of_coverage` on mixed queries, `429 RATE_LIMITED` on the 16th request/min, `stale_fallback` when the Ministry API fails, and offline corridor cache fallback (`± 2 km`) in `pois-proxy-client.ts`.

### Implementation for User Story 3

- [X] T021 [US3] Verify and align `supabase/functions/pois-proxy/index.ts` with [contracts/pois-proxy.md](./contracts/pois-proxy.md) (JWT `401`, rate limit `15 req/min` `429`, `prices_only=true` outside Spain → `422 GEO_OUT_OF_COVERAGE`, mixed query outside Spain → `200 OK` with `prices_status: 'out_of_coverage'` and `fuel_prices: null`, `7 d` `pois_osm` cell cache `0.1° × 0.1°`, `12 h` `pois_fuel_es:national` cache, `stale_fallback` via `get_proxy_cache_allow_stale`, `road_heading_deg` for `oneway="yes"`, and PII-free logging)
- [X] T022 [P] [US3] Verify and update Deno unit/contract tests with TB-3 mocks in `supabase/functions/pois-proxy/pois-proxy.test.ts` covering cache hit/miss, `7 d` / `12 h` TTLs, `422 GEO_OUT_OF_COVERAGE` (`prices_only=true`), `200` `out_of_coverage` (mixed query), `429 RATE_LIMITED` (16th req), `stale_fallback`, `401 UNAUTHORIZED`, and Zod response conformance
- [X] T023 [P] [US3] Verify `apps/mobile/src/features/pois/services/pois-proxy-client.ts` calls only `GET /functions/v1/pois-proxy` (zero direct third-party URLs) with MMKV corridor cache (`± 2 km`) fallback on network/upstream errors
- [X] T024 [US3] Verify and update unit tests in `apps/mobile/src/features/pois/__tests__/pois-proxy-client.test.ts` covering successful fetch, `out_of_coverage` handling, `stale_fallback`, and offline corridor cache fallback

**Checkpoint**: User Stories 1, 2, and 3 are complete with strict external-provider isolation (`CONST-CTR-005`).

---

## Phase 6: User Story 4 - Recibir Recordatorios de Parada y Combustible con Aprobación Obligatoria y *Snooze* Limitado (Priority: P2)

**Goal**: Trigger visual + spoken stop/fuel reminders (`stop_frequency_km`, fuel `<= 20%` or `<= 50 km`, consolidated prioritizing fuel), enforce explicit **Sí** / **No** / **Posponer** with touch/offline-voice parity, `30 s` timeout without consuming snooze, strict max `3` snoozes (`+15 km` / `+15 min`), route **Sí** to the primary valid candidate (never `next_fuel` automatically), exclude copilots from personal fuel/refuel alerts, detect gas-station dwell (`<= 100 m`, `< 10 km/h`, `>= 15 s`) to show «¿Has repostado?» persisted local-first in SQLite, and avoid modifying `remainingRangeKm` when vehicle capacity/consumption are unconfigured.

**Independent Test**: Simulate stop/fuel thresholds (including simultaneous trigger), verify consolidation, `30 s` timeout without snooze increment, 3 snoozes disabling **Posponer**, **No** resetting cycle and `snoozes = 0`, **Sí** proposing `nearestStops.fuel.poi` (never `next_fuel`), copilot exclusion, offline voice input parity, and dwell `<= 100 m` / `< 10 km/h` / `>= 15 s` saving `RefuelLogLocal` both with and without configured capacity/consumption.

### Implementation for User Story 4

- [X] T025 [US4] Update `apps/mobile/src/features/pois/services/reminder-engine.ts` to replace `Top3Result` selection with `NearestStopsResult` while preserving `ReminderState` (`ReminderState.status`, `ReminderState.reason`, `ReminderState.snoozes`, `ReminderState.snooze_unit`, `ReminderState.next_trigger_km`, `ReminderState.next_trigger_at_ms`, `ReminderState.shown_at_ms`, `ReminderState.fuel_limit_dismissed`) per [data-model.md](./data-model.md), ensuring **Sí** selects `nearestStops.fuel.poi` (never `next_fuel` automatically) for `fuel_limit`/`consolidated` reminders and primary valid candidate for `stop_interval`
- [X] T026 [P] [US4] Verify dwell detection (`<= 100 m`, `< 10 km/h`, `>= 15 s` after accepted stop; `refuel_prompt` disabled for copilots) in `apps/mobile/src/features/pois/services/refuel-detector.ts` and SQLite local-first persistence (`RefuelLogLocal`) in `apps/mobile/src/features/pois/services/refuel-repository.ts`
- [X] T027 [US4] Update `confirmRefuel` in `apps/mobile/src/features/pois/store/use-pois-store.ts` so manual liters and optional price always persist in `refuel_logs` and reset the fuel cycle, updating `remainingRangeKm` / fuel % **only** when both `tank_capacity_l` and `avg_consumption_l_100km` are configured
- [X] T028 [P] [US4] Verify `apps/mobile/src/features/pois/components/ReminderBanner.tsx` (touch/voice parity for **Sí** / **No** / **Posponer**; disabling **Posponer** after `3` snoozes) and `apps/mobile/src/features/pois/components/RefuelPromptModal.tsx` («¿Has repostado?» with **Tanque lleno**, manual **Litros** `,`/`.`, and optional **Precio total €**)
- [X] T029 [US4] Wire a decoupled offline voice-input adapter/hook feeding `usePoisStore.getState().handleReminderVoice` and `handleNearestStopVoice` in `apps/mobile/src/App.tsx` and `apps/mobile/src/features/driving/components/DrivingScreen.tsx` (keeping `expo-speech` TTS wired and deferring native mic/BT HFP capture pipeline to `FEAT-009` as decided in `research.md` §7) per `CONST-AI-001`
- [X] T030 [US4] Update `apps/mobile/src/features/pois/__tests__/reminder-engine.test.ts` and `apps/mobile/src/features/pois/__tests__/refuel.test.ts` to cover `NearestStopsResult` selection (never auto-proposing `next_fuel`), refuel without configured capacity/consumption (saves log without changing `remainingRangeKm`), consolidation, `30 s` timeout, max `3` snoozes, **No**/**Sí** resets, copilot exclusion, and dwell detection

**Checkpoint**: All 4 user stories are independently functional and testable.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Final app wiring, dead-code removal, security/static checks, and full validation against [quickstart.md](./quickstart.md).

- [X] T031 Update `apps/mobile/src/App.tsx` and `apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx` to remove obsolete `top3Layout` / `Top3Widget` props, pass `remainingRangeKm` and vehicle capacity/consumption presence into driving and lobby refuel flows, and wire `submitPoiStopProposal` through a typed proposal-gateway adapter (calling `POST /functions/v1/stop-proposals` if present in repo, otherwise retaining a single explicit stub behind that adapter with no direct `group_routes` mutation)
- [X] T032 [P] Remove obsolete `apps/mobile/src/features/pois/components/Top3Widget.tsx` and any dead `Top3` / `top3Layout` UI or imports across `apps/mobile/` (including `apps/mobile/src/features/vehicle/components/PreferencesSettingsScreen.tsx`) and `packages/`
- [X] T033 Audit `apps/mobile/` for zero direct external POI/Overpass/Ministry URLs (`CONST-CTR-005`), run `pnpm sync:edge-shared:check`, `pnpm typecheck`, `pnpm lint`, and Vitest coverage gates (`>= 85%` in `@packride/geo-core` and `@packride/voice-intents`, `>= 70%` in `@packride/mobile`)
- [X] T034 Run `deno test --allow-env --allow-net supabase/functions/pois-proxy/pois-proxy.test.ts` and validate all end-to-end scenarios in [quickstart.md](./quickstart.md)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: No dependencies — start immediately.
- **Phase 2 (Foundational)**: Depends on Phase 1 completion (`T001`–`T002` required for `T006`, `T010`). Blocks all user stories.
- **Phase 3 (US1)**: Depends on Phase 2.
- **Phase 4 (US2)**: Depends on Phase 2 and shares `use-pois-store.ts` with US1 (sequence `T017` after `T013`).
- **Phase 5 (US3)**: Depends on Phase 2. `T021`–`T022` (Edge Function) can run in parallel with US1/US2.
- **Phase 6 (US4)**: Depends on Phase 2 (`T005`, `T008`) and US2's `NearestStopsResult` wiring (`T017`). `T026` and `T028` can run in parallel with `T025`.
- **Phase 7 (Polish)**: Depends on completion of US1–US4.

### User Story Dependencies

- **US1 (P1)**: Independent after Foundational — delivers MVP map layer, local category override, and `1.25x` fuel highlighting.
- **US2 (P1)**: Independently testable after Foundational; replaces *Top 3* with `NearestStopsWidget` and `next_fuel` logic.
- **US3 (P1)**: Independently testable via `Deno Test` and `pois-proxy-client` tests after Foundational.
- **US4 (P2)**: Independently testable via `reminder-engine`, `refuel-detector`, and `refuel-repository` tests; uses `NearestStopsResult` from US2 when responding **Sí**.

### Parallel Opportunities

- Phase 1: `T003`, `T004`, `T005` in parallel once `T001`–`T002` complete.
- Phase 2: `T008` and `T009` in parallel with `T006`–`T007`; `T011` and `T012` in parallel after `T010`.
- Phase 3 (US1): `T014` and `T015` in parallel with `T013`.
- Phase 5 (US3): `T022` and `T023` in parallel after `T021`.
- Phase 6 (US4): `T026` and `T028` in parallel with `T025`.
- Phase 7 (Polish): `T032` in parallel with `T031`.

---

## Parallel Example: User Story 2

```text
# After T017 updates use-pois-store.ts with evaluateNearestStops:
T018: apps/mobile/src/features/pois/components/NearestStopsWidget.tsx
T020: apps/mobile/src/features/pois/__tests__/nearest-stops-integration.test.ts
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup (`T001`–`T005`)
2. Complete Phase 2: Foundational (`T006`–`T012`)
3. Complete Phase 3: User Story 1 (`T013`–`T016`)
4. **STOP and VALIDATE**: Confirm map layers, local category override, and `1.25x` fuel highlighting work independently.

### Incremental Delivery

1. Setup + Foundational → Shared types, pure `evaluateNearestStops`, offline voice matchers, DB migration check, Edge sync ready.
2. Add US1 → Visual layers & fuel highlight (MVP).
3. Add US2 → **Próxima Parada Más Cercana** widget (`<= 250 m` unification, `next_fuel` `5.0 km`/`4 min` + hysteresis + amber highlight, 1:1 offline voice parity).
4. Add US3 → Secure `pois-proxy` Edge Function + Spain fuel prices + corridor cache fallback.
5. Add US4 → Consolidated stop/fuel reminders, voice/touch parity, snooze cap `3`, and «¿Has repostado?» local-first logging.
6. Phase 7 → Final wiring, cleanup of obsolete `Top3Widget`, and full CI/constitution validation gates.

---

## Notes

- `[P]` tasks target different files with no incomplete dependencies.
- `[Story]` label maps each task to its user story for traceability (`US1`–`US4`).
- Stop at any checkpoint to validate a story independently.

## Phase 8: Convergence

- [X] T035 Restore `REFUEL_DWELL_DEFAULTS.radiusM` to `100` (from `25`) and trigger `refuel_prompt` when dwelling `<= 100 m` at `< 10 km/h` for `>= 15 s` near any `fuel` POI in `knownPois` (even when `acceptedStopPoi.category !== "fuel"`, still excluding copilots) in `apps/mobile/src/features/pois/services/refuel-detector.ts` and update `apps/mobile/src/features/pois/__tests__/refuel.test.ts` per FR-017, FR-014, SC-008 (contradicts)
- [X] T036 Align `POI_LAYER_VISUAL_STYLE` in `apps/mobile/src/features/pois/components/poi-map-utils.ts` with the spec values (`fuelScale: 1.25`, `fuelOpacity: 1.0`, `otherScale: 0.85`, `otherOpacity: 0.65`) and update `apps/mobile/src/features/pois/__tests__/poi-map-layer.test.ts` per FR-003, US1/AC3 (contradicts)
- [X] T037 Wire a decoupled offline voice-input adapter/hook in `apps/mobile/src/App.tsx` and `apps/mobile/src/features/driving/components/DrivingScreen.tsx` that feeds both `handleReminderVoice` (passing `effectiveRemainingRangeKm`) and `handleNearestStopVoice`, and wire or remove the unused `onVoiceCommand` prop in `apps/mobile/src/features/pois/components/ReminderBanner.tsx` per FR-013, FR-015, CONST-AI-001 (partial)
- [X] T038 Rename obsolete `canShowTop3Filters` identifier in `apps/mobile/src/features/driving/components/DrivingScreen.tsx` to `canShowNearestStopFilters` per T032 (partial)
- [X] T039 Clean up the unreachable `poi.oneway_tag === "-1"` check inside `hasHeadingCheck` in `projectPoisOntoRoute` in `packages/geo-core/src/pois.ts` per FR-005 (partial)
