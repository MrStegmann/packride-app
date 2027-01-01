# Data Model: Perfil de Vehículo y Cálculo de Autonomía (`006-vehicle-profile-range`)

**Date**: 2027-01-01 | **Branch**: `006-vehicle-profile-range`

## 1. Existing Entities Reused (No New Migrations)

### `VehicleProfile` (`VehicleProfileDTOSchema` in `packages/shared-types/src/vehicle.ts`)

Stored locally in SQLite table `vehicles` and optionally synced to PostgreSQL `public.vehicles` (`20261230010000_auth_profiles_local_sync.sql`) for registered users only.

| Field | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `string` (UUID v4) | PK, client-generated | Preserved on update; unique per vehicle |
| `owner_id` | `string \| null` (UUID v4) | Nullable locally; `NOT NULL` in Postgres | `null` in `LocalOnly` offline mode; backfilled via `LocalRepository.backfillOwnerId(uid)` |
| `is_active` | `boolean` | Default `true` | v1 invariant: at most **1** active vehicle per user (`vehicles_one_active_per_owner_idx`) |
| `source` | `"catalog" \| "manual"` | Required enum | `catalog` if selected from offline catalog with only `initial_fuel_pct` changed; `manual` otherwise |
| `model_name` | `string` | `min(1)` | Display name of the motorcycle |
| `fuel_type` | `FuelType` | `"gasolina_95" \| "gasolina_98" \| "diesel" \| "electrico"` | Global enum preserved for v2; `P-02` v1 UI & catalog restrict to combustion (`gasolina_95`, `gasolina_98`, `diesel`) |
| `tank_capacity_l` | `number` | `> 0` | Tank capacity in liters (`L`) |
| `avg_consumption_l_100km` | `number` | `> 0` | Average fuel consumption in `L/100 km` |
| `initial_fuel_pct` | `number` | `0 <= x <= 100` | User-provided starting fuel level for the trip |
| `updated_at` | `string` (ISO-8601 UTC) | Required | Used for LWW conflict resolution in background sync |

### `OutboxEvent` (`outbox` table in SQLite)

Used when `isRegistered` (`!isAnonymous && owner_id !== null`):
- Create/Update: `{ entity_type: "vehicle", entity_id: vehicle.id, operation: "upsert", payload: { ...vehicle } }`
- Delete: `{ entity_type: "vehicle", entity_id: vehicle.id, operation: "delete", payload: { id: vehicle.id } }`
- Anonymous/offline (`isAnonymous || owner_id === null`): **no outbox event created**.

### `TelemetryFrameDTO.estimated_range_km`

Already present in `packages/shared-types/src/telemetry.ts`:
- `estimated_range_km: z.number().finite().min(0).nullable().optional()`
- `null` when user has no active vehicle configured (triggers `"No configurado"` display in group panels).
- Non-negative number (km, rounded to `0.1 km`) when active vehicle is configured.

---

## 2. New Shared Schemas (`@packride/shared-types`)

### `CombustionFuelType` (v1 UI & Catalog Subset)

```text
CombustionFuelType = "gasolina_95" | "gasolina_98" | "diesel"
V1_UI_FUEL_TYPES = ["gasolina_95", "gasolina_98", "diesel"] as const
```

### `VehicleCatalogEntry` (Read-Only Offline Catalog)

| Field | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `string` | `min(1)`, kebab-case slug | Stable catalog identifier (e.g. `"yamaha-mt-07"`) |
| `brand` | `string` | `min(1)` | Manufacturer name (e.g. `"Yamaha"`) |
| `model_name` | `string` | `min(1)` | Full display label (e.g. `"Yamaha MT-07"`) |
| `fuel_type` | `CombustionFuelType` | Excludes `"electrico"` in v1 | Combustion fuel type |
| `tank_capacity_l` | `number` | `> 0` | Reference capacity in `L` |
| `avg_consumption_l_100km` | `number` | `> 0` | Reference combined consumption in `L/100 km` |
| `category` | `"naked" \| "trail" \| "touring" \| "scooter" \| "sport"` | Required enum | Optional filter badge in `P-02` |

### `UserPreferences` (Non-Sensitive MMKV Storage)

Stored under allowlisted keys in `apps/mobile/src/shared/mmkv-prefs.ts` (`packride-ui-prefs`).

| Field | MMKV Key | Type | Valid Range / Enum | Default |
| :--- | :--- | :--- | :--- | :--- |
| `peer_map_opacity_pct` | `ui.peer_map_opacity_pct` | `number` (integer) | `25` – `100` | `75` |
| `top3_layout` | `ui.top3_layout` | `Top3Layout` | `"separated" \| "unified"` | `"separated"` |
| `snooze_interval_min` | `ui.snooze_interval_min` | `number` literal | `5 \| 10 \| 15` | `10` |
| `voice_enabled` | `ui.voice_enabled` | `boolean` | `true \| false` | `true` |
| `tts_feedback` | `ui.tts_feedback` | `boolean` | `true \| false` | `true` |

---

## 3. Derived Values & State Transitions

### `estimated_range_km` (Pure Derivation)

Given active `VehicleProfile` and `distanceRiddenKm` (current active trip only, `max(0, distanceRiddenKm)`):

```text
initial_range_km   = (tank_capacity_l * (initial_fuel_pct / 100) / avg_consumption_l_100km) * 100
estimated_range_km = max(0, round((initial_range_km - max(0, distanceRiddenKm)) * 10) / 10)
```

- When `activeVehicle === null` → `null` (rendered as `"No configurado"` in group panels).
- When `initial_fuel_pct === 0` or ridden distance ≥ `initial_range_km` → `0`.

### Vehicle Configuration Lifecycle

```text
[No configurado (activeVehicle = null)]
   │  saveVehicle(catalog or manual valid input)
   ▼
[Configurado (1 active VehicleProfile in SQLite)]
   ├── edit & save (valid) ──► updates existing row (single active invariant)
   │                             ├─ only initial_fuel_pct changed → source stays "catalog"
   │                             └─ fuel/capacity/consumption/model changed → source = "manual"
   ├── edit & save (invalid) ─► rejected with field errors; previous row untouched
   ├── backfillOwnerId(uid) ──► binds owner_id on null row (no duplicate)
   └── deleteVehicle (confirmed) ─► deletes local row (+ queues cloud delete if registered)
                                    returns to [No configurado]
```

### `P-02` Access State (Road-Safety Guard)

```text
canAccess = !isDriving || isCopilot
```

- Driver (`isCopilot = false`) + `isDriving = true` → **BLOCKED** (entry disabled; read-only safety notice if already open).
- Driver + `isDriving = false` → **ALLOWED**.
- Copilot (`isCopilot = true`) + any `isDriving` → **ALLOWED**.
