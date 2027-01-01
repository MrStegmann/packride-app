# Implementation Plan: Perfil de Vehículo y Cálculo de Autonomía

**Branch**: `006-vehicle-profile-range` | **Date**: 2027-01-01 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/006-vehicle-profile-range/spec.md`

## Summary

Implement `P-02` (Perfil y Configuración), the offline combustion-only motorcycle catalog and pure deterministic range calculator in `@packride/vehicle-catalog`, personal UI preferences in allowlisted MMKV storage, single-active-vehicle offline-first CRUD via existing SQLite `LocalRepository` (with async outbox sync and LWW/Log-In conflict resolution only for registered users), road-safety locking for drivers while `isDriving === true` (Copilot unlocked), and live `estimated_range_km` updates in `LocationService` telemetry broadcasts.

No new Supabase database migration or Edge Function is required: `public.vehicles` (with strict RLS and `vehicles_one_active_per_owner_idx`), SQLite `vehicles` + `outbox`, `TelemetryFrameDTOSchema.estimated_range_km`, and `resolveLoginConflict` already exist from FEAT-002 and FEAT-005.

## Technical Context

**Language/Version**: TypeScript (strict mode) on Node.js / pnpm monorepo; React Native (Expo) for `apps/mobile`.

**Primary Dependencies**: `zod` (`@packride/shared-types`), `zustand` (`useVehicleStore`), `react-native-mmkv` (`mmkv-prefs.ts`), `expo-sqlite` (`LocalRepository`), `@packride/vehicle-catalog` (zero runtime dependencies).

**Storage**:
- Local SQLite (`vehicles`, `outbox` tables already defined in `sqlite-schema.ts`).
- Local MMKV (`packride-ui-prefs` allowlist in `apps/mobile/src/shared/mmkv-prefs.ts` for non-sensitive preferences only).
- Remote PostgreSQL (`public.vehicles` already migrated in `20261230010000_auth_profiles_local_sync.sql` with RLS).

**Testing**: `Vitest` (unit & contract tests for `@packride/shared-types`, `@packride/vehicle-catalog`, `mmkv-prefs`, `vehicle-service`, `use-vehicle-store`, `location-service`). Existing `pgTAP` RLS suite already covers `public.vehicles`.

**Target Platform**: iOS & Android (`apps/mobile` via Expo / React Native) + shared TS packages.

**Project Type**: Turborepo / pnpm monorepo (`packages/*` + `apps/mobile`).

**Performance Goals**:
- Offline catalog search & selection `< 16 ms` in-memory over ~18 entries.
- Pure range calculation `< 1 ms`, zero allocations or side effects.
- Local vehicle/preference writes synchronous (MMKV) or serialized SQLite queue (`< 50 ms`).
- Zero React tree re-renders on MapLibre when `estimated_range_km` updates in `LocationService`.

**Constraints**:
- 100% offline creation, reading, updating, and deletion of vehicle profile (no `uid` or network required).
- v1 single active vehicle per user (`GAP-05` / `FR-004`).
- v1 hides `electrico` in `P-02` and excludes electric motorcycles from the offline catalog (`FR-013`).
- `isDriving === true` blocks `P-02` editing for drivers; Copilots retain full access (`FR-011`).
- No PII or secrets in MMKV or logs (`CONST-SEC-003`, `CONST-SEC-004`).

**Scale/Scope**: 1 new feature module (`apps/mobile/src/features/vehicle`), 1 populated workspace package (`packages/vehicle-catalog`), small additive extensions to `@packride/shared-types`, `mmkv-prefs.ts`, `location-service.ts`, and `App.tsx`.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Rule | Status | Verification / Compliance Note |
| :--- | :--- | :--- |
| **`CONST-ARCH-001`** Monorepo & single source of truth | **PASS** | Catalog dataset & pure range math live in `packages/vehicle-catalog`; Zod schemas live in `packages/shared-types`. Zero duplication in `apps/mobile`. |
| **`CONST-ARCH-002`** Map decoupling & segmented Zustand stores | **PASS** | New `useVehicleStore` inside `apps/mobile/src/features/vehicle/store/`. High-frequency GNSS updates stay in `LocationService` refs via scalar `setEstimatedRangeKm`. |
| **`CONST-ARCH-003`** *Local-First* without silent overwrite | **PASS** | Full CRUD in SQLite/MMKV without `uid` or network. Outbox queued only for registered users; continuous sync uses LWW (`updated_at` UTC); Log In conflicts reuse `resolveLoginConflict` + `ConflictResolutionModal` requiring explicit choice. |
| **`CONST-ARCH-004`** Dual realtime traffic separation | **PASS** | `estimated_range_km` travels over ephemeral Realtime Broadcast (`telemetry_frame`); zero DB writes per telemetry packet. |
| **`CONST-ARCH-005`** Server-side quorum & critical transitions | **N/A** | Feature does not touch `stop-proposals` or `stop-votes` (exposes `estimated_range_km` for future consumption). |
| **`CONST-AI-001`** Deterministic offline voice | **PASS** | No LLM/STT cloud calls. Stores `voice_enabled` & `tts_feedback` booleans locally and exposes deterministic `estimated_range_km` for `@packride/voice-intents`. |
| **`CONST-CTR-001`** Strict Zod boundary validation | **PASS** | All DTOs, catalog entries, and user preferences validated with Zod schemas exported by `@packride/shared-types`. |
| **`CONST-CTR-002`** UUID v4 & ISO-8601 UTC | **PASS** | `VehicleProfileDTOSchema` enforces UUID v4 `id`/`owner_id` and ISO-8601 UTC `updated_at`. |
| **`CONST-CTR-003`** Idempotency on critical mutations | **PASS** | Outbox `upsert` uses `onConflict: "id"`; `delete` by `id` is naturally idempotent. |
| **`CONST-CTR-004`** Domain invariants & road safety | **PASS** | `canAccessProfileSettings` enforces `P-02` lock for drivers when `isDriving === true`, leaving Copilot unlocked. Users without a vehicle can still join groups and ride. |
| **`CONST-CTR-005`** External provider isolation | **PASS** | Offline catalog has zero network calls; no third-party APIs called from `apps/mobile`. |
| **`CONST-SEC-001`** *Anonymous-First* without blocking login | **PASS** | No login wall; `LocalOnly` vehicles backfill `owner_id` when anonymous identity arrives. |
| **`CONST-SEC-002`** Strict RLS isolation | **PASS** | Reuses `public.vehicles` with existing `vehicles_*_own` RLS policies (`auth.uid() = owner_id`). |
| **`CONST-SEC-003`** Secure storage / no secrets in MMKV or bundle | **PASS** | MMKV stores only the 5 allowlisted non-sensitive UI preference keys (`assertSafePreferenceKey`). No secrets added. |
| **`CONST-SEC-004`** No PII/secrets in logs or fixtures | **PASS** | All catalog/test fixtures are synthetic; `safeLogger` used for warnings/errors. |
| **`CONST-SEC-005`** GDPR / EU region / data lifecycle | **PASS** | Existing `account-delete` cascades `public.vehicles` and `clearPersonalData()` clears local `vehicles`. |
| **`CONST-SEC-006`** External input isolation | **N/A** | No deep links or web browser navigation added. |
| **`CONST-QA-001`** Static & build gates | **PASS** | Plan keeps strict TS, ESLint, and existing migrations untouched. |
| **`CONST-QA-002`** Automated suites & coverage | **PASS** | Unit & contract tests planned in Vitest for `@packride/vehicle-catalog`, `@packride/shared-types`, `mmkv-prefs`, `vehicle-service`, `use-vehicle-store`, and `location-service` (0 retries, `≥ 70%` mobile store/service coverage). |

**Post-Design Re-Check**: All gates PASS with zero violations or waivers needed.

## Project Structure

### Documentation (this feature)

```text
specs/006-vehicle-profile-range/
├── plan.md              # This file (/speckit-plan output)
├── research.md          # Phase 0 findings & decisions
├── data-model.md        # Phase 1 entities, schemas, validation & state transitions
├── quickstart.md        # Phase 1 end-to-end validation guide
└── contracts/           # Phase 1 interface contracts
    ├── vehicle-catalog-api.md
    └── vehicle-profile-and-prefs.md
```

### Source Code (repository root)

```text
packages/shared-types/src/
├── enums.ts                         # Existing FuelTypeSchema + add CombustionFuelTypeSchema, V1_UI_FUEL_TYPES
├── vehicle.ts                       # Existing VehicleProfileDTOSchema + add VehicleCatalogEntrySchema, SnoozeIntervalMinSchema, UserPreferencesSchema, DEFAULT_USER_PREFERENCES
└── index.ts                         # Re-export new schemas & types

packages/vehicle-catalog/src/
├── catalog-data.ts                  # Offline read-only combustion motorcycle catalog (18 Spanish-market models)
├── range.ts                         # Pure deterministic calculateInitialRangeKm / calculateEstimatedRangeKm
├── index.ts                         # Public exports: catalog data, search/filter helpers, range math
└── __tests__/
    ├── catalog.test.ts              # Catalog integrity, Zod validation, zero 'electrico', search/filter tests
    └── range.test.ts                # Deterministic range, clamping to 0, edge cases

apps/mobile/src/
├── shared/
│   ├── mmkv-prefs.ts                # Extend USER_UI_PREF_KEYS + getNumber/setNumber + typed user preferences helpers
│   └── __tests__/
│       └── mmkv-prefs.test.ts       # Defaults, round-trip persistence, validation fallback, allowlist enforcement
├── features/
│   ├── vehicle/
│   │   ├── __tests__/
│   │   │   ├── vehicle-service.test.ts
│   │   │   └── use-vehicle-store.test.ts
│   │   ├── services/
│   │   │   └── vehicle-service.ts   # Local-first CRUD, single active vehicle, source flip logic, conditional outbox enqueue, road-safety guard
│   │   ├── store/
│   │   │   └── use-vehicle-store.ts # Zustand store: activeVehicle, preferences, actions
│   │   └── components/
│   │       └── ProfileSettingsScreen.tsx  # P-02 UI: catalog picker, manual form, validation, delete confirmation, preferences, driving lock
│   └── driving/
│       └── services/
│           └── location-service.ts  # Add setEstimatedRangeKm(rangeKm: number | null)
└── App.tsx                          # Wire P-02 navigation with safety guard & dynamic estimatedRangeKm updates
```

**Structure Decision**: Follows the existing PackRide monorepo layout (`packages/shared-types`, `packages/vehicle-catalog`, `apps/mobile/src/features/*`). No new packages or database migrations are introduced.

## Complexity Tracking

> No Constitution Check violations. Table intentionally empty.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| None | N/A | N/A |
