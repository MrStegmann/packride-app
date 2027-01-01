# Research: Perfil de Vehículo y Cálculo de Autonomía (`006-vehicle-profile-range`)

**Date**: 2027-01-01 | **Branch**: `006-vehicle-profile-range`

## Phase 0 Findings & Decisions

### 1. Placement of Offline Motorcycle Catalog & Deterministic Range Formula

- **Decision**: Implement the offline catalog dataset, search helpers, and pure range calculation formula inside the existing workspace package `packages/vehicle-catalog` (`@packride/vehicle-catalog`), exporting Zod schemas from `packages/shared-types` (`@packride/shared-types`).
- **Rationale**:
  - `CONST-ARCH-001` explicitly mandates `packages/vehicle-catalog` as the single source of truth for vehicle catalog data and pure domain logic so neither `apps/mobile` nor `supabase/functions` duplicates it.
  - `packages/vehicle-catalog/src/index.ts` is currently a stub (`VEHICLE_CATALOG_PACKAGE`), ready to be populated without adding new packages or altering monorepo topology.
  - Keeping the range formula pure in `@packride/vehicle-catalog` guarantees 100% deterministic unit testing via Vitest with zero React Native or SQLite dependencies.
- **Alternatives considered**:
  - Putting the formula in `packages/geo-core`: rejected because range math is vehicle-domain logic rather than geospatial/GNSS math, and `CONST-ARCH-001` already reserves `packages/vehicle-catalog`.
  - Putting the catalog JSON directly in `apps/mobile/src/features/vehicle/`: rejected because it violates `CONST-ARCH-001` and prevents reuse by future backend/voice features.

### 2. Deterministic Remaining Range Formula (FR-007)

- **Decision**:
  ```text
  remaining_liters = (tank_capacity_l * (initial_fuel_pct / 100)) - ((distance_ridden_km * avg_consumption_l_100km) / 100)
  estimated_range_km = max(0, round((remaining_liters / avg_consumption_l_100km) * 100, 1))
  ```
  Equivalently:
  ```text
  initial_range_km = (tank_capacity_l * (initial_fuel_pct / 100) / avg_consumption_l_100km) * 100
  estimated_range_km = Math.max(0, Number((initial_range_km - Math.max(0, distance_ridden_km)).toFixed(1)))
  ```
  Guarding against non-finite or non-positive inputs: if `distance_ridden_km < 0`, treat as `0`; `tank_capacity_l > 0`, `avg_consumption_l_100km > 0`, and `0 <= initial_fuel_pct <= 100` are enforced by `VehicleProfileDTOSchema`.
- **Rationale**:
  - Matches the clarification in `spec.md`: only kilometers ridden in the **current active trip** (`ownProgressSM / 1000` or tracked trip distance) are subtracted from the range derived from `initial_fuel_pct`.
  - Rounding to `0.1 km` (1 decimal place) avoids floating-point noise (e.g., `199.99999999999997`) while keeping deterministic exact equality in tests and clean display in HUD/voice.
  - Lower-bounding to `0` guarantees no negative values or `NaN` when the tank is empty (`initial_fuel_pct = 0`) or ridden distance exceeds tank range.
- **Alternatives considered**:
  - Cumulative odometer across multiple trips: explicitly rejected in spec clarification (Session 2027-01-01).
  - Integer floor rounding: acceptable, but `0.1 km` precision preserves smooth updates during short test rides and matches `TripSummaryPanel.formatTripDistance` (`toFixed(1) km`).

### 3. v1 Combustion-Only Fuel Handling vs. Shared Schema Compatibility (FR-002, FR-013)

- **Decision**:
  - Keep `FuelTypeSchema` in `packages/shared-types/src/enums.ts` unchanged (`gasolina_95`, `gasolina_98`, `diesel`, `electrico`) to preserve backwards compatibility with existing SQLite/PostgreSQL CHECK constraints and v2 roadmap.
  - Export a new `CombustionFuelTypeSchema = z.enum(["gasolina_95", "gasolina_98", "diesel"])` and `V1_UI_FUEL_TYPES` in `packages/shared-types` for `P-02` UI rendering and catalog entry validation.
  - Exclude all electric motorcycles from `@packride/vehicle-catalog` in v1.
- **Rationale**:
  - Satisfies FR-002 (global closed enum retained) and FR-013 (`electrico` hidden in `P-02` and excluded from catalog in v1) without requiring a destructive SQL migration.
- **Alternatives considered**:
  - Removing `electrico` from `FuelTypeSchema` and DB CHECK constraint: rejected because it would break v2 readiness and violate existing migration `20261230010000_auth_profiles_local_sync.sql`.

### 4. Catalog-to-Manual `source` Flip Semantics (FR-001)

- **Decision**:
  - Track the selected catalog entry snapshot (`selectedCatalogEntry`) in the `P-02` form state.
  - On save, compute `source`:
    - If a catalog entry was selected AND `fuel_type`, `tank_capacity_l`, and `avg_consumption_l_100km` match the catalog entry (ignoring `initial_fuel_pct` changes and whitespace around `model_name`), save `source: "catalog"`.
    - Otherwise (no catalog entry selected, or any of `model_name`, `fuel_type`, `tank_capacity_l`, or `avg_consumption_l_100km` was modified), save `source: "manual"`.
- **Rationale**: Directly implements the Session 2027-01-01 clarification ("Editable; flips `source` to `manual`").
- **Alternatives considered**:
  - Making catalog fields read-only: rejected in clarification.

### 5. Local-First Storage & Outbox Synchronization (FR-004, FR-005, FR-006, FR-012)

- **Decision**:
  - Reuse the existing `LocalRepository` (`apps/mobile/src/features/sync/db/local-repository.ts`) and `vehicles` table in SQLite (`sqlite-schema.ts`).
  - Reuse the existing `public.vehicles` table in Supabase (`20261230010000_auth_profiles_local_sync.sql`) — **no new SQL migration is required**.
  - Enforce the single-active-vehicle invariant (FR-004) in `VehicleService.saveVehicle`: when saving a vehicle, reuse the existing active vehicle's `id` (or replace it inside a transaction so only 1 active row exists locally and remotely under `vehicles_one_active_per_owner_idx`).
  - For **delete** (FR-005): remove the active vehicle from SQLite `vehicles`. If the user is registered (`!isAnonymous && ownerId !== null`), enqueue `{ entity_type: "vehicle", entity_id: vehicle.id, operation: "delete", payload: { id: vehicle.id } }` in `outbox`.
  - For **anonymous / offline users**: persist locally ONLY (`owner_id: null` when no uid exists yet, or `owner_id: uid` when anonymous) and do **NOT** enqueue outbox events.
  - When a `LocalOnly` user later obtains an anonymous `uid`, existing `LocalRepository.backfillOwnerId(uid)` already binds `owner_id` on `vehicles WHERE owner_id IS NULL` without duplicating rows (FR-006).
  - For **Log In conflict resolution** (FR-012): reuse the existing `resolveLoginConflict` (`apps/mobile/src/features/auth/services/conflict-resolver.ts`) and `ConflictResolutionModal.tsx`, which already enforce explicit choice (*Restaurar nube* / *Fusionar* / *Mantener local*) and LWW thereafter.
- **Rationale**: Maximizes reuse of FEAT-002's proven, RLS-tested infrastructure and guarantees zero duplicate sync engines or migrations.
- **Alternatives considered**:
  - Creating a separate `vehicle_sync_service` or new Postgres table: rejected as unnecessary duplication.

### 6. Personal Preferences Storage in MMKV (FR-010, CONST-SEC-003)

- **Decision**:
  - Extend `USER_UI_PREF_KEYS` in `apps/mobile/src/shared/mmkv-prefs.ts` with 5 strictly non-sensitive keys:
    - `peerMapOpacityPct: "ui.peer_map_opacity_pct"` (number, `25`–`100`, default `75`)
    - `top3Layout: "ui.top3_layout"` (`"separated" | "unified"`, default `"separated"`)
    - `snoozeIntervalMin: "ui.snooze_interval_min"` (`5 | 10 | 15`, default `10`)
    - `voiceEnabled: "ui.voice_enabled"` (boolean, default `true`)
    - `ttsFeedback: "ui.tts_feedback"` (boolean, default `true`)
  - Add `getNumber` and `setNumber` to the `MmkvLike` interface and validate reads/writes through `UserPreferencesSchema` from `@packride/shared-types`, falling back safely to defaults if a stored value is missing or corrupted.
- **Rationale**: `CONST-SEC-003` explicitly restricts MMKV to non-sensitive UI preferences. Existing allowlist enforcement (`assertSafePreferenceKey`) keeps forbidden credential keys out.
- **Alternatives considered**:
  - Storing UI preferences in SQLite: rejected because synchronous MMKV reads are faster for UI startup and match `CONST-SEC-003` and existing `mmkv-prefs.ts` conventions.

### 7. Road-Safety Lock for `P-02` (FR-011)

- **Decision**:
  - Gate `P-02` edit access using a pure guard helper `canAccessProfileSettings({ isDriving, isCopilot })`: returns `true` when `!isDriving || isCopilot`, and `false` when `isDriving && !isCopilot`.
  - Apply the guard both at navigation entry (e.g., disabling/blocking the button to open `P-02` from the driving view with clear feedback) and inside `ProfileSettingsScreen` itself as defense-in-depth (rendering a read-only safety lock notice if `isDriving` flips `true` while a driver has `P-02` open).
- **Rationale**: Prevents driver distraction during active driving while keeping full access for the Copilot, matching FR-011 and `CONST-CTR-004`.
- **Alternatives considered**:
  - Checking only on the navigation button: rejected because `isDriving` can transition from `false` to `true` via GNSS hysteresis while the user already has `P-02` open.

### 8. Dynamic Telemetry Emission & `"No configurado"` Fallback (FR-008, FR-009)

- **Decision**:
  - Add `setEstimatedRangeKm(rangeKm: number | null): void` to `LocationService` (`apps/mobile/src/features/driving/services/location-service.ts`).
  - Whenever `activeVehicle` changes or `ownProgressSM` advances during an active trip, recompute `estimated_range_km = calculateEstimatedRangeKm(activeVehicle, ownProgressSM / 1000)` (or `null` if no vehicle is configured) and push it to `LocationService.setEstimatedRangeKm(...)`.
  - Keep `GroupLobbyScreen` showing `"No configurado"` whenever `avg_consumption_l_100km === null`, and never block trip participation without a vehicle.
- **Rationale**: `LocationService` and `TelemetryFrameDTOSchema` already include `estimated_range_km`, so wiring this setter is minimal and avoids touching the wire contract or Realtime Broadcast channel.
- **Alternatives considered**:
  - Passing `vehicle` into `LocationService`: rejected to keep `LocationService` decoupled from vehicle storage/store; passing the scalar `estimatedRangeKm: number | null` matches the existing constructor option.

### 9. Offline Catalog Contents (Spain Market v1)

- **Decision**: Seed `@packride/vehicle-catalog` with a curated, representative set of **18 popular combustion motorcycles** in the Spanish market across common touring/naked/trail/scooter/sport categories (all `gasolina_95` or `gasolina_98`, zero `electrico`), sorted alphabetically by brand and model:
  - BMW (R 1250 GS, F 900 XR, F 850 GS)
  - Honda (CB650R, Africa Twin CRF1100L, NC750X, Forza 350)
  - Yamaha (MT-07, Tracer 9 GT, Ténéré 700, XMAX 300)
  - Kawasaki (Z900, Versys 650)
  - Suzuki (V-Strom 650, GSX-8S)
  - Ducati (Multistrada V2)
  - Triumph (Tiger 900 GT)
  - KTM (890 Adventure)
- **Rationale**: Covers the most frequent models on Spanish group rides with realistic manufacturer-range tank capacities (`L`) and combined consumption (`L/100 km`), zero network cost, and easy future expansion.
