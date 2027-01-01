# Contract: `@packride/vehicle-catalog` Public API

**Package**: `@packride/vehicle-catalog` (`packages/vehicle-catalog/src/index.ts`)  
**Consumers**: `apps/mobile` (`features/vehicle`, `features/driving`), future voice/edge consumers.

## Constants & Data

### `VEHICLE_CATALOG: readonly VehicleCatalogEntry[]`
- Read-only, embedded offline array of **18 popular Spanish-market combustion motorcycles**.
- Every entry MUST pass `VehicleCatalogEntrySchema.parse(entry)`.
- Zero entries may have `fuel_type === "electrico"` in v1 (`FR-013`).
- Sorted alphabetically by `brand`, then `model_name`.

## Pure Functions

### `searchVehicleCatalog(query: string): VehicleCatalogEntry[]`
- Case-insensitive, accent-insensitive substring match against `brand`, `model_name`, and `category`.
- Trimmed empty query returns the full `VEHICLE_CATALOG` array (shallow copy).
- Zero network calls; `< 1 ms` runtime.

### `getCatalogEntryById(id: string): VehicleCatalogEntry | null`
- Returns the matching `VehicleCatalogEntry` or `null` if not found.

### `calculateInitialRangeKm(vehicle: Pick<VehicleProfileDTO, "tank_capacity_l" | "avg_consumption_l_100km" | "initial_fuel_pct">): number`
- Computes `(tank_capacity_l * (initial_fuel_pct / 100) / avg_consumption_l_100km) * 100`.
- Rounded deterministically to `0.1 km`.
- Returns `0` for `initial_fuel_pct === 0` or invalid non-positive/non-finite numeric inputs.

### `calculateEstimatedRangeKm(vehicle: Pick<VehicleProfileDTO, "tank_capacity_l" | "avg_consumption_l_100km" | "initial_fuel_pct"> | null, distanceRiddenKm: number): number | null`
- If `vehicle === null`, returns `null`.
- Clamps negative or non-finite `distanceRiddenKm` to `0`.
- Computes `max(0, round((initialRangeKm - safeDistanceKm) * 10) / 10)`.
- 100% pure and deterministic (`FR-007`, `SC-003`).
- Never returns negative values, `NaN`, or `Infinity`.
