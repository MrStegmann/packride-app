# Contract: Vehicle Service, Preferences & `P-02` UI (`006-vehicle-profile-range`)

## 1. Vehicle Input Validation & Source Determination

### `resolveVehicleSource(input, selectedCatalogEntry): "catalog" | "manual"`
- Returns `"catalog"` **only** when `selectedCatalogEntry !== null` AND:
  - `input.model_name.trim() === selectedCatalogEntry.model_name`
  - `input.fuel_type === selectedCatalogEntry.fuel_type`
  - `input.tank_capacity_l === selectedCatalogEntry.tank_capacity_l`
  - `input.avg_consumption_l_100km === selectedCatalogEntry.avg_consumption_l_100km`
- Changing `initial_fuel_pct` alone preserves `"catalog"`.
- Modifying any of the four catalog fields above (or having no catalog selection) returns `"manual"`.

### `validateVehicleDraft(draft): ValidationResult`
- Enforces `VehicleProfileDTOSchema` constraints plus v1 UI combustion fuel check (`CombustionFuelTypeSchema`).
- Returns `{ ok: true, value }` or `{ ok: false, fieldErrors: Partial<Record<VehicleField, string>> }`.
- Invalid saves MUST NOT mutate SQLite or overwrite the previously active vehicle (`FR-003`, `SC-002`).

## 2. `VehicleService` (`apps/mobile/src/features/vehicle/services/vehicle-service.ts`)

| Method | Behavior |
| :--- | :--- |
| `getActiveVehicle()` | Reads SQLite `vehicles`, returns the active `VehicleProfileDTO` or `null`. Works offline without `uid`. |
| `saveVehicle(draft, context)` | Validates input; enforces single active vehicle in v1 (replaces/reuses existing active row inside SQLite); persists locally with `updated_at = nowUtcIso`; enqueues `outbox` `upsert` **only if** `context.isRegistered && context.ownerId !== null`. |
| `deleteActiveVehicle(context)` | Removes active vehicle from SQLite; enqueues `outbox` `delete` **only if** `context.isRegistered && context.ownerId !== null`. Returns app state to `"No configurado"`. |
| `backfillOwnerId(uid)` | Delegates to `LocalRepository.backfillOwnerId(uid)` so `LocalOnly` vehicles bind to the new anonymous `uid` without duplication. |

## 3. Personal Preferences (`apps/mobile/src/shared/mmkv-prefs.ts`)

| Method | Behavior |
| :--- | :--- |
| `getUserPreferences()` | Synchronously reads the 5 allowlisted keys from MMKV, validates via `UserPreferencesSchema`, and returns defaults for any missing/invalid field. |
| `saveUserPreferences(patch)` | Merges `patch` with current preferences, validates with `UserPreferencesSchema`, persists each field to its allowlisted MMKV key, and returns the saved `UserPreferences`. |

Defaults (`FR-010`):
- `peer_map_opacity_pct`: `75` (valid `25..100`)
- `top3_layout`: `"separated"` (`"separated" | "unified"`)
- `snooze_interval_min`: `10` (`5 | 10 | 15`)
- `voice_enabled`: `true`
- `tts_feedback`: `true`

## 4. Road-Safety Guard (`FR-011`)

### `canAccessProfileSettings({ isDriving, isCopilot }): boolean`
- Returns `false` when `isDriving && !isCopilot`.
- Returns `true` otherwise.

When blocked:
- Entry point to `P-02` is disabled during active driving for drivers.
- If `isDriving` becomes `true` while a driver already has `P-02` open, `ProfileSettingsScreen` replaces editable controls with a read-only road-safety lock notice.

## 5. `LocationService` Extension (`FR-008`)

### `setEstimatedRangeKm(rangeKm: number | null): void`
- Updates the scalar `estimatedRangeKm` ref on `LocationService` without triggering React/MapLibre re-renders.
- Emitted in subsequent `telemetry_frame` Broadcast payloads.
- Passed as `null` when no active vehicle is configured.
