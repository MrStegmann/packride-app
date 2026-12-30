---

description: "Task list for feature 004-route-planning-proxies"
---

# Tasks: Planificación de Rutas y Proxies Externos

**Input**: Design documents from `/specs/004-route-planning-proxies/`

**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/edge-functions.md`, `quickstart.md`

**Tests**: Included — `plan.md` and the constitution (`CONST-QA-001`, `CONST-QA-002`, `CONST-QA-004`) require `Vitest` (≥ 85% coverage in `@packride/geo-core`, ≥ 70% in mobile stores), `Deno Test` (TB-3 mocks for Edge Functions), and `pgTAP` RLS tests.

**Organization**: Tasks are grouped by user story so each story can be implemented, tested, and delivered incrementally.

## Format: `[ID] [P?] [Story?] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Which user story this task belongs to (`[US1]`, `[US2]`, `[US3]`, `[US4]`)
- Include exact file paths in descriptions

## Path Conventions

- Shared packages: `packages/shared-types/src/`, `packages/geo-core/src/`
- Backend (Supabase): `supabase/migrations/`, `supabase/functions/`, `supabase/tests/database/`
- Mobile app: `apps/mobile/src/`

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Dependencies, error code registration, and log-redaction foundation shared by all stories

- [X] T001 Add `@maplibre/maplibre-react-native` and `@packride/geo-core` (`workspace:*`) dependencies to `apps/mobile/package.json`
- [X] T002 [P] Add `RATE_LIMITED: 429` to `ERROR_HTTP_STATUS` and `ErrorCodeSchema` in `packages/shared-types/src/errors.ts`
- [X] T003 [P] Add `q` and `query` to `SENSITIVE_KEY_NAMES` in `supabase/functions/_shared/safe-logger.ts` so free-text search queries are structurally redacted (`CONST-SEC-004`)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core shared DTOs, geometry helpers, PostgreSQL schema/RLS/triggers/RPCs, and Edge proxy utilities that MUST be complete before user stories

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

- [X] T004 [P] Create Zod DTOs and proxy schemas (`RouteOptionsSchema`, `RoutePointSchema`, `RouteWaypointDTOSchema`, `RoutingProviderSchema`, `ExclusionKeySchema`, `GroupRouteDTOSchema`, `RoutingProxyRequestSchema`, `RoutingProxyResponseSchema`, `GeocodingProxyQuerySchema`, `GeocodingSuggestionSchema`, `GeocodingProxyResponseSchema`) in `packages/shared-types/src/route.ts` citing `data-model.md` (`public.group_routes.options`, `public.group_routes.origin`, `public.group_routes.destination`, `public.group_routes.waypoints`, `public.group_routes.polyline`, `public.group_routes.distance_m`, `public.group_routes.eta_sec`, `public.group_routes.degraded`, `public.group_routes.unapplied_exclusions`, `public.group_routes.provider`, `public.group_routes.status`)
- [X] T005 Re-export all new route and proxy schemas/types from `packages/shared-types/src/index.ts` (depends on T004)
- [X] T006 [P] Implement `encodePolyline6` and `decodePolyline6` in `packages/geo-core/src/polyline.ts`
- [X] T007 [P] Implement `computeCorridorBounds` (`± 2000 m` segmented corridor bounding boxes for MapLibre offline packs) in `packages/geo-core/src/corridor.ts`
- [X] T008 Export `encodePolyline6`, `decodePolyline6`, and `computeCorridorBounds` from `packages/geo-core/src/index.ts` (depends on T006, T007)
- [X] T009 [P] Create unit and contract tests for route/proxy Zod schemas in `packages/shared-types/src/__tests__/route-schemas.test.ts` (depends on T004)
- [X] T010 [P] Create Vitest suite for polyline6 encoding/decoding and `computeCorridorBounds` (targeting ≥ 85% line/branch coverage per `CONST-QA-002`) in `packages/geo-core/src/__tests__/corridor.test.ts` (depends on T008)
- [X] T011 Create migration `supabase/migrations/20261230030000_route_planning_proxies.sql` defining `public.group_routes`, `public.proxy_cache`, and `public.proxy_rate_limits` with all indexes, RLS policies, Realtime publication entry, trigger `trg_group_routes_before_write`, atomic RPCs (`start_group_route`, `check_and_increment_proxy_rate_limit`, `get_proxy_cache`, `set_proxy_cache`), and `pg_cron` cleanup jobs per `data-model.md` (`public.group_routes.id`, `public.group_routes.group_id`, `public.group_routes.status`, `public.group_routes.options`, `public.group_routes.origin`, `public.group_routes.destination`, `public.group_routes.waypoints`, `public.group_routes.polyline`, `public.group_routes.distance_m`, `public.group_routes.eta_sec`, `public.group_routes.degraded`, `public.group_routes.unapplied_exclusions`, `public.group_routes.provider`, `public.group_routes.updated_by`, `public.group_routes.created_at`, `public.group_routes.updated_at`, `public.proxy_cache.cache_key`, `public.proxy_cache.endpoint`, `public.proxy_cache.payload`, `public.proxy_cache.expires_at`, `public.proxy_cache.created_at`, `public.proxy_rate_limits.user_id`, `public.proxy_rate_limits.endpoint`, `public.proxy_rate_limits.window_start`, `public.proxy_rate_limits.request_count`)
- [X] T012 [P] Create shared Edge Function utilities (deterministic SHA-256 cache key builder without plain `q`, `fetchWithTimeout`, JWT user extraction, normalized JSON error response helper) in `supabase/functions/_shared/proxy-utils.ts`

**Checkpoint**: Shared contracts, geometry helpers, database schema, and Edge utilities ready — user story implementation can proceed

---

## Phase 3: User Story 1 - Planificación de Ruta Pre-Viaje por el Líder (Priority: P1) 🎯 MVP

**Goal**: Enable the group Leader in the map view (`P-05`) to search destinations with autocomplete (`300 ms` debounce) or long-press context menu (*Fijar origen*, *Fijar destino*, *Añadir parada*), toggle road exclusions (default `false`), manage/reorder waypoints, preview the polyline/distance/ETA, and auto-save/sync every successful calculation to all group members.

**Independent Test**: Open `P-05` as Leader, search a destination or long-press the map, toggle road exclusions, add/reorder waypoints, and verify polyline, `distance_m`, `eta_sec`, and automatic sync to `group_routes` on another member device; verify empty `q` or `limit > 10` returns `422 VALIDATION_ERROR`.

### Tests for User Story 1

- [X] T013 [P] [US1] Create unit tests for `useRouteStore` (default `false` exclusions, waypoint add/remove/reorder, auto-save trigger state, degraded banner state; ≥ 70% coverage) in `apps/mobile/src/features/route-planning/__tests__/use-route-store.test.ts`
- [X] T014 [P] [US1] Create unit tests for `route-proxy-client` (Zod response validation, `422`/`429`/`502`/`504` normalized error handling, abort on new query) in `apps/mobile/src/features/route-planning/__tests__/route-proxy-client.test.ts`

### Implementation for User Story 1

- [X] T015 [P] [US1] Implement `POST /functions/v1/routing-proxy` Edge Function (JWT auth, Zod validation per `contracts/edge-functions.md`, Valhalla primary routing with `4000 ms` timeout, `planning` and `detour_check` modes, `polyline6` output) in `supabase/functions/routing-proxy/index.ts` (depends on T004, T011, T012)
- [X] T016 [P] [US1] Implement `GET /functions/v1/geocoding-proxy` Edge Function (JWT auth, Zod validation for `q`/`lat`/`lng`/`limit`, `422 VALIDATION_ERROR`, Photon upstream with `3000 ms` timeout returning `504 UPSTREAM_TIMEOUT`, zero-log `q`) in `supabase/functions/geocoding-proxy/index.ts` (depends on T003, T004, T011, T012)
- [X] T017 [P] [US1] Create typed proxy client invoking `routing-proxy` and `geocoding-proxy` with user JWT and `AbortSignal` (zero external provider URLs) in `apps/mobile/src/features/route-planning/services/route-proxy-client.ts` (depends on T005)
- [X] T018 [P] [US1] Create `group-route-service.ts` for loading the active group route and auto-saving (`POST`/`PATCH`) every successful planning calculation to `public.group_routes` (citing `data-model.md` `public.group_routes.status`, `public.group_routes.options`, `public.group_routes.waypoints`, `public.group_routes.updated_by`) in `apps/mobile/src/features/route-planning/services/group-route-service.ts` (depends on T005, T011)
- [X] T019 [P] [US1] Create `group-route-realtime.ts` subscribing exclusively via Supabase Realtime **Postgres Changes** filtered by `group_id=eq.{id}` (`CONST-ARCH-004`) in `apps/mobile/src/features/route-planning/services/group-route-realtime.ts` (depends on T005, T011)
- [X] T020 [US1] Implement Zustand store `useRouteStore` (exclusions initialized to `false`, origin/destination/waypoints CRUD & reorder, preview metrics, auto-save wiring, `degraded` & `unapplied_exclusions` state, preserving last valid route on `502`) in `apps/mobile/src/features/route-planning/store/use-route-store.ts` (depends on T017, T018, T019)
- [X] T021 [P] [US1] Build `PlaceSearchBar.tsx` with `300 ms` debounce, in-flight request cancellation, recoverable `504` timeout feedback, and suggestion selection in `apps/mobile/src/features/route-planning/components/PlaceSearchBar.tsx` (depends on T017, T020)
- [X] T022 [P] [US1] Build `LongPressContextMenu.tsx` presenting the three actions (*Fijar origen*, *Fijar destino*, *Añadir parada*) in `apps/mobile/src/features/route-planning/components/LongPressContextMenu.tsx` (depends on T020)
- [X] T023 [P] [US1] Build `RouteOptionsPanel.tsx` with toggles for `avoid_tolls`/`avoid_highways`/`avoid_expressways`, waypoint list with delete and reorder controls, distance/ETA summary, and visible warning banner for `degraded`/`unapplied_exclusions` in `apps/mobile/src/features/route-planning/components/RouteOptionsPanel.tsx` (depends on T020)
- [X] T024 [US1] Build `RoutePlanningScreen.tsx` (`P-05`) rendering MapLibre GL Native with GeoJSON route layer updated via decoded `polyline6`, origin/destination/waypoint markers, OpenFreeMap primary style, and composition of `PlaceSearchBar`, `LongPressContextMenu`, and `RouteOptionsPanel` in `apps/mobile/src/features/route-planning/components/RoutePlanningScreen.tsx` (depends on T008, T020, T021, T022, T023)
- [X] T025 [US1] Replace the `screen.name === "map"` placeholder in `apps/mobile/src/App.tsx` with `RoutePlanningScreen` passing active group context and navigation callback (depends on T024)

**Checkpoint**: User Story 1 is fully functional and independently testable (MVP ready)

---

## Phase 4: User Story 2 - Autoridad Exclusiva del Líder y Vista de Solo Lectura (Priority: P1)

**Goal**: Enforce leader-only write authority on both UI (`member` and `copilot` see read-only map and synced route) and backend (`403 FORBIDDEN_NOT_LEADER` and cross-group RLS denial).

**Independent Test**: Open `P-05` as `member` and `copilot` verifying no edit/start controls are enabled; run `pgTAP` suite verifying `UPDATE`/`INSERT` by non-leader returns `403 FORBIDDEN_NOT_LEADER` and non-members cannot read or mutate `group_routes`.

### Tests for User Story 2

- [X] T026 [P] [US2] Create `pgTAP` database test suite covering `group_routes` RLS (member `SELECT`, non-member denial, non-leader/copilot `INSERT`/`UPDATE` rejection with `403 FORBIDDEN_NOT_LEADER`), zero client access to `proxy_cache` and `proxy_rate_limits`, active-route uniqueness, and `409 INVALID_ROUTE_TRANSITION` rules in `supabase/tests/database/003_group_routes_rls.test.sql` (depends on T011)

### Implementation for User Story 2

- [X] T027 [US2] Enforce role-based read-only mode in `apps/mobile/src/features/route-planning/components/RoutePlanningScreen.tsx` and `apps/mobile/src/features/route-planning/components/RouteOptionsPanel.tsx` (hide/disable search, long-press menu, exclusion toggles, waypoint editing, and *"Iniciar viaje"* for `member` and `copilot`) (depends on T023, T024)
- [X] T028 [US2] Handle `403 FORBIDDEN_NOT_LEADER` defensively in `apps/mobile/src/features/route-planning/services/group-route-service.ts` and `apps/mobile/src/features/route-planning/store/use-route-store.ts` without corrupting local synced route state (depends on T018, T020)

**Checkpoint**: Leader exclusivity and read-only group view verified across UI and PostgreSQL RLS

---

## Phase 5: User Story 3 - Inicio del Viaje y Preparación Offline del Corredor (Priority: P1)

**Goal**: Allow the Leader to tap *"Iniciar viaje"* on a `planning` route, atomically transition to `driving` via `start_group_route`, propagate to connected members in `< 3 s`, reject invalid state transitions (`409 INVALID_ROUTE_TRANSITION`), and kick off non-blocking background offline corridor tile download (`± 2 km`, `minZoom: 10`, `maxZoom: 15`).

**Independent Test**: Tap *"Iniciar viaje"* as Leader on a `planning` route, verify `status = 'driving'` syncs to other members and `offlineManager.createPack` starts in background without blocking UI; verify `driving -> planning`, `completed -> driving`, and duplicate active route creation are rejected with `409 INVALID_ROUTE_TRANSITION`.

### Implementation for User Story 3

- [X] T029 [P] [US3] Implement `startGroupRoute(routeId)` RPC caller in `apps/mobile/src/features/route-planning/services/group-route-service.ts` surfacing `403 FORBIDDEN_NOT_LEADER` and `409 INVALID_ROUTE_TRANSITION` (depends on T011, T018)
- [X] T030 [P] [US3] Implement `offline-corridor.ts` background downloader using MapLibre `offlineManager.createPack` with `minZoom: 10`, `maxZoom: 15` over `computeCorridorBounds(polyline, 2000)` that swallows/logs non-fatal network errors without blocking or reverting `driving` state in `apps/mobile/src/features/route-planning/services/offline-corridor.ts` (depends on T008)
- [X] T031 [US3] Wire the *"Iniciar viaje"* action in `apps/mobile/src/features/route-planning/store/use-route-store.ts` and `apps/mobile/src/features/route-planning/components/RoutePlanningScreen.tsx` to invoke `startGroupRoute`, sync `driving` state, and trigger `downloadCorridorOffline` in the background (depends on T020, T024, T029, T030)

**Checkpoint**: Trip start, real-time propagation, transition guards, and background offline corridor download complete

---

## Phase 6: User Story 4 - Intermediación Segura, Caché, Límites de Uso y Resiliencia ante Fallos (Priority: P2)

**Goal**: Complete server-side resilience: Valhalla -> OSRM automatic fallback with `degraded`/`unapplied_exclusions`, shared `15 min` PostgreSQL cache (`X-Cache: HIT | MISS`), per-user rate limiting (`10 req/min` routing, `20 req/min` geocoding -> `429 RATE_LIMITED`), `3 s` geocoding timeout (`504 UPSTREAM_TIMEOUT`), and `map-tile-proxy` MapTiler fallback with `MAPTILER_API_KEY` solely in server secrets (`GOV-01`).

**Independent Test**: Run `Deno Test` suites with TB-3 mocks verifying Valhalla->OSRM fallback, `degraded`/`unapplied_exclusions`, dual failure `502`, cache hits within `15 min`, `429` above `10`/`20 req/min`, Photon `3 s` timeout `504`, zero `q` in logs, and `map-tile-proxy` rewriting style URLs without leaking `MAPTILER_API_KEY`.

### Tests for User Story 4

- [X] T032 [P] [US4] Create `Deno Test` suite with TB-3 mocks for `routing-proxy` (Valhalla success, `5xx`/timeout `> 4 s` fallback to OSRM with `degraded: true` and `unapplied_exclusions`, dual failure `502 UPSTREAM_ROUTING_ERROR`, cache `HIT`/`MISS`, rate limit `429 RATE_LIMITED` at `> 10 req/min`) in `supabase/functions/routing-proxy/routing-proxy.test.ts` (depends on T015)
- [X] T033 [P] [US4] Create `Deno Test` suite with TB-3 mocks for `geocoding-proxy` (`422 VALIDATION_ERROR` on empty `q` or `limit > 10`, `504 UPSTREAM_TIMEOUT` at `> 3 s`, cache `HIT`/`MISS`, rate limit `429 RATE_LIMITED` at `> 20 req/min`, zero appearance of `q` in captured logs) in `supabase/functions/geocoding-proxy/geocoding-proxy.test.ts` (depends on T016)
- [X] T034 [P] [US4] Create `Deno Test` suite with TB-3 mocks for `map-tile-proxy` (auth `401`, `/style` URL rewrite with zero API key leak, `/tiles/{z}/{x}/{y}.pbf` forwarding, `/resource` allowlist SSRF guard) in `supabase/functions/map-tile-proxy/map-tile-proxy.test.ts` (depends on T036)

### Implementation for User Story 4

- [X] T035 [US4] Add OSRM automatic fallback (timeout `4000 ms`, `degraded: true`, `unapplied_exclusions` calculation), dual-failure `502 UPSTREAM_ROUTING_ERROR`, PostgreSQL TTL `15 min` cache (`get_proxy_cache`/`set_proxy_cache` + `X-Cache` header), and `10 req/min` rate limiting (`check_and_increment_proxy_rate_limit` + `429` + `Retry-After`) to `supabase/functions/routing-proxy/index.ts` (depends on T015)
- [X] T036 [US4] Implement `GET /functions/v1/map-tile-proxy` Edge Function (`/style` URL rewriting, `/tiles/{z}/{x}/{y}.pbf` with `Cache-Control: public, max-age=86400`, SSRF-safe `/resource` allowlist for `api.maptiler.com`, reading `MAPTILER_API_KEY` exclusively from `Deno.env`) in `supabase/functions/map-tile-proxy/index.ts` (depends on T012)
- [X] T037 [US4] Add PostgreSQL TTL `15 min` cache (`X-Cache` header) and `20 req/min` rate limiting (`429 RATE_LIMITED` + `Retry-After`) to `supabase/functions/geocoding-proxy/index.ts` (depends on T016)
- [X] T038 [US4] Wire OpenFreeMap -> `map-tile-proxy/style` automatic fallback on map style load error in `apps/mobile/src/features/route-planning/components/RoutePlanningScreen.tsx` (injecting/refreshing `Authorization: Bearer <JWT>` via `MapLibreGL.addCustomHeader` only while the fallback style is active and clearing it when restoring OpenFreeMap) with zero third-party API keys in client code (depends on T024, T036)

**Checkpoint**: All proxy resilience, caching, rate-limiting, privacy, and secret-free map fallback requirements verified

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Verification gates across the whole monorepo and alignment with `quickstart.md`

- [X] T039 [P] Verify zero direct calls to Valhalla/OSRM/Photon and zero `EXPO_PUBLIC_MAPTILER_API_KEY` references across `apps/mobile/src/`
- [X] T040 Run `quickstart.md` validation commands (`pnpm --filter @packride/shared-types test:coverage`, `pnpm --filter @packride/geo-core test:coverage`, `pnpm --filter @packride/mobile test:coverage`, `deno test --allow-env --allow-net supabase/functions/`, `supabase db reset`, `supabase test db`, `pnpm typecheck`, `pnpm lint`)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: No dependencies — start immediately.
- **Phase 2 (Foundational)**: Depends on Phase 1 — **blocks all user stories**.
- **Phase 3 (US1 - P1 MVP)**: Depends on Phase 2.
- **Phase 4 (US2 - P1)**: Depends on Phase 2 and US1 UI components (T023, T024) for UI read-only enforcement; `pgTAP` suite (T026) can run as soon as Phase 2 (T011) finishes.
- **Phase 5 (US3 - P1)**: Depends on Phase 2 (`computeCorridorBounds`, `start_group_route` RPC) and US1 store/screen (T020, T024).
- **Phase 6 (US4 - P2)**: Depends on Phase 2 (`proxy-utils.ts`, DB RPCs) and US1 Edge Functions (T015, T016); `map-tile-proxy` (T036) can start immediately after Phase 2.
- **Phase 7 (Polish)**: Depends on all desired user stories being complete.

### Parallel Opportunities

- **Phase 1**: T002 and T003 run in parallel alongside T001.
- **Phase 2**: T004, T006, T007, T011, and T012 run in parallel; T009 and T010 run in parallel once their targets exist.
- **Phase 3 (US1)**: T015, T016, T017, T018, T019 run in parallel; T021, T022, T023 run in parallel after T020; tests T013 and T014 run in parallel.
- **Phase 5 (US3)**: T029 and T030 run in parallel.
- **Phase 6 (US4)**: T032, T033, T034 (tests) and T036 (`map-tile-proxy`) run in parallel.

---

## Parallel Example: Foundational + US1 Core

```bash
# Phase 2 parallel batch:
T004 packages/shared-types/src/route.ts
T006 packages/geo-core/src/polyline.ts
T007 packages/geo-core/src/corridor.ts
T011 supabase/migrations/20261230030000_route_planning_proxies.sql
T012 supabase/functions/_shared/proxy-utils.ts

# Phase 3 (US1) parallel batch after Phase 2:
T015 supabase/functions/routing-proxy/index.ts
T016 supabase/functions/geocoding-proxy/index.ts
T017 apps/mobile/src/features/route-planning/services/route-proxy-client.ts
T018 apps/mobile/src/features/route-planning/services/group-route-service.ts
T019 apps/mobile/src/features/route-planning/services/group-route-realtime.ts
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup (`T001`–`T003`)
2. Complete Phase 2: Foundational (`T004`–`T012`)
3. Complete Phase 3: User Story 1 (`T013`–`T025`)
4. **STOP and VALIDATE**: Confirm Leader can search/long-press, toggle exclusions, manage waypoints, view polyline/distance/ETA, and auto-sync to `group_routes`.

> **Note (`CONST-CTR-005`)**: This Phase 3 checkpoint is for **local/dev validation only**. Do not deploy or expose `routing-proxy` / `geocoding-proxy` to staging/production until Phase 6 (`T035`, `T037`) enables caching and per-`uid` rate limiting.

### Incremental Delivery

1. Setup + Foundational → Shared contracts, geometry, DB schema & RLS ready
2. **US1 (P1)** → Route planning MVP in `P-05`
3. **US2 (P1)** → Verified leader-only write authority & read-only view (`pgTAP` + UI)
4. **US3 (P1)** → Trip start (`planning -> driving`), transition guards, and background `± 2 km` offline corridor download
5. **US4 (P2)** → OSRM fallback with `degraded`/`unapplied_exclusions`, PostgreSQL cache/rate-limiting, `504` timeout, zero-log `q`, and `map-tile-proxy`
6. **Polish** → Full `quickstart.md` verification and static checks

---

## Notes

- `[P]` tasks touch different files and have no unmet dependencies.
- All constrained database fields are cited explicitly to `data-model.md` (`Entity.field`) instead of duplicating constraint prose.
- Follow-up outside this feature: update `docs/runbook_plan_de_despliegue_y_observabilidad_packride_v1_1.md` to align `EXPO_PUBLIC_MAPTILER_API_KEY` with server-only `MAPTILER_API_KEY`.

---

## Phase 8: Convergence

- [X] T041 Stitch all Valhalla `trip.legs[*].shape` segments (deduplicating shared waypoint vertices) in `supabase/functions/routing-proxy/index.ts` and add a multi-waypoint test in `supabase/functions/routing-proxy/routing-proxy.test.ts` per FR-003 (partial)
- [X] T042 Add `supabase/functions/deno.json` (or import map resolving `@packride/shared-types` and `npm:@supabase/supabase-js@^2.49.0`) so `deno test --allow-env --allow-net supabase/functions/` passes with TB-3 mocks per CONST-QA-002 (partial)
- [X] T043 Run `supabase db reset` and `supabase test db` (including `supabase/tests/database/003_group_routes_rls.test.sql`) and confirm green execution after `deno test` is fixed per T040 (missing)
- [X] T044 Add `src/features/route-planning/store/**/*.ts` and `src/features/route-planning/services/route-proxy-client.ts` to `coverage.include` in `apps/mobile/vitest.config.ts` and confirm `≥ 70%` line/branch coverage per CONST-QA-002 (partial)
- [X] T045 Replace `useGroupStore.getState()` with a reactive `useGroupStore((s) => ...)` selector when computing `isLeader` for `RoutePlanningScreen` in `apps/mobile/src/App.tsx` per US2/AC1 (partial)

---

## Phase 9: Convergence

- [X] T046 CRITICAL: Fix `supabase/functions/deno.json` npm package resolution (`Could not find a matching package for 'npm:@supabase/supabase-js@^2.49.0' in the node_modules directory`) and verify `deno test --allow-env --allow-net supabase/functions/` passes with TB-3 mocks per CONST-QA-002 (partial)
- [X] T047 CRITICAL: Apply migration `supabase/migrations/20261230030000_route_planning_proxies.sql` via `supabase db reset` and run `supabase test db` so `003_group_routes_rls.test.sql` passes (currently fails with `relation "public.group_routes" does not exist`) per CONST-QA-001 (missing)
- [X] T048 CRITICAL: Add unit tests in `apps/mobile/src/features/route-planning/__tests__/route-proxy-client.test.ts` covering missing branches (non-JSON error responses, missing JWT `401`, optional `lat`/`lng`/`limit` query params) so `route-proxy-client.ts` reaches `≥ 70%` branch coverage (currently `63.15%`) per CONST-QA-002 (partial)


---

## Phase 10: Convergence

- [X] T049 Update `quickstart.md` verification command (or add root Deno configuration / script) so `deno test --allow-env --allow-net supabase/functions/` succeeds without requiring an undocumented `--config supabase/functions/deno.json` flag (currently fails with `Could not find a matching package for 'npm:@supabase/supabase-js@^2.49.0' in the node_modules directory`) per CONST-QA-002 (partial)

---

## Phase 11: Convergence

- [X] T050 Await `client.auth.getSession()` and set `MapLibreGL.addCustomHeader("Authorization", ...)` before calling `setStyleURL(fallbackUrl)` in `handleMapLoadError` inside `apps/mobile/src/features/route-planning/components/RoutePlanningScreen.tsx` so the initial fallback request to `map-tile-proxy/style` does not race ahead of the JWT header and fail with `401 UNAUTHORIZED` per FR-016 (partial)
