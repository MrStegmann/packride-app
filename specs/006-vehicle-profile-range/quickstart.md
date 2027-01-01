# Quickstart Validation Guide: Perfil de Vehículo y Cálculo de Autonomía

**Feature**: `006-vehicle-profile-range` | **Date**: 2027-01-01  
**References**: [spec.md](spec.md) · [data-model.md](data-model.md) · [vehicle-catalog-api.md](contracts/vehicle-catalog-api.md) · [vehicle-profile-and-prefs.md](contracts/vehicle-profile-and-prefs.md)

## Prerequisites

- Node.js & `pnpm` installed at repository root.
- Existing monorepo dependencies installed (`pnpm install`).
- No Supabase remote connection required for unit, contract, or offline persistence validation.

## 1. Automated Verification Commands

Run all package and mobile tests + type-checking from repo root:

```powershell
pnpm --filter @packride/shared-types test
pnpm --filter @packride/vehicle-catalog test
pnpm --filter @packride/mobile test -- --coverage
pnpm turbo run typecheck lint
```

Expected outcome:
- All Vitest suites pass with **0 retries** and **0 failures**.
- TypeScript strict check (`tsc --noEmit`) and ESLint pass across affected packages.

## 2. End-to-End Validation Scenarios

### Scenario A — Offline Catalog Selection & Source Flip (US1, FR-001, FR-013)
1. Open `P-02` with network disabled and no signed-in account (`owner_id = null`).
2. Confirm `electrico` does **not** appear in fuel type options or catalog entries.
3. Select a catalog motorcycle (e.g., *Yamaha MT-07*), change only `initial_fuel_pct` to `80`, and save.
4. Expected: saved locally with `source = "catalog"`, `is_active = true`, UTC `updated_at`, and zero outbox entries created.
5. Re-open edit, change `avg_consumption_l_100km`, and save.
6. Expected: same single active vehicle updated with `source = "manual"`.

### Scenario B — Manual Validation & Delete to *"No configurado"* (US1, US3, FR-003, FR-004, FR-005)
1. Enter invalid values (`tank_capacity_l = 0`, `avg_consumption_l_100km = -2`, `initial_fuel_pct = 120`, or empty `model_name`) and attempt save.
2. Expected: inline field errors displayed; previous valid vehicle remains intact.
3. Tap *Eliminar vehículo* and confirm.
4. Expected: local row deleted, UI shows *"No configurado"*, and group participation remains unblocked with consumption/range shown as *"No configurado"*.

### Scenario C — Deterministic Range Calculation & Live Telemetry (US2, FR-007, FR-008)
1. With active vehicle (`tank = 15 L`, `consumption = 5 L/100 km`, `initial_fuel_pct = 100%`), compute range at `0 km`, `100 km`, `300 km`, and `350 km` ridden in the active trip.
2. Expected: `300 km`, `200 km`, `0 km`, and `0 km` respectively (never negative).
3. Verify `LocationService.setEstimatedRangeKm` pushes the updated value into emitted `telemetry_frame` payloads without triggering MapLibre tree re-renders.

### Scenario D — Personal Preferences & Road-Safety Lock (US4, FR-010, FR-011)
1. Update `peer_map_opacity_pct` (`25..100`), `top3_layout` (`separated`/`unified`), `snooze_interval_min` (`5`/`10`/`15`), `voice_enabled`, and `tts_feedback` offline, then restart the app.
2. Expected: all 5 preferences persist intact via MMKV.
3. Activate `isDriving = true` as driver (`isCopilot = false`).
4. Expected: `P-02` editing is blocked.
5. Switch to Copilot (`isCopilot = true`) while `isDriving = true`.
6. Expected: `P-02` remains accessible and editable.

### Scenario E — Registered User Cloud Backup & Log In Conflict (US5, FR-012)
1. Save or delete a vehicle offline while registered (`!isAnonymous && owner_id !== null`).
2. Expected: corresponding `upsert` or `delete` event is enqueued in SQLite `outbox`.
3. Verify background sync uses LWW (`updated_at` UTC) and `Log In` with both local and cloud vehicles prompts explicit user choice (*Restaurar nube* / *Fusionar* / *Mantener local*) via existing `ConflictResolutionModal`.
