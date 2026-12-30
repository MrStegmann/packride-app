---

description: "Actionable, dependency-ordered task list for FEAT-001: Monorepo y Fundación Compartida"
---

# Tasks: Monorepo y Fundación Compartida

**Input**: Design documents from `/specs/001-monorepo-shared-foundation/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/shared-types-contract.md](./contracts/shared-types-contract.md), [contracts/ci-gates-contract.md](./contracts/ci-gates-contract.md), [quickstart.md](./quickstart.md)

**Tests**: Unit/contract tests (`Vitest`, `retry: 0`), skeleton smoke tests, Deno dual-resolution smoke test, and `pgTAP` smoke test are explicitly required by `spec.md` (`FR-012`, `FR-013`, `SC-002`, `SC-005`) and included in their respective user story phases.

**Organization**: Tasks are grouped by user story (`US1`, `US2`, `US3`) to enable independent implementation and verification of each increment.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Which user story this task belongs to (`US1`, `US2`, `US3`)
- All descriptions include exact repository-relative file paths.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Initialize root monorepo configuration, workspace boundaries, and reproducible toolchain settings.

- [X] T001 Create root `package.json` with `"packageManager": "pnpm@10.11.0"`, `engines.node >= 20.19`, workspace scripts (`build`, `lint`, `typecheck`, `test`, `test:coverage`), and root devDependencies (`turbo@^2.5.0`, `typescript@^5.8.0`, `eslint@^9.x`, `typescript-eslint`, `vitest@^3.1.0`, `@vitest/coverage-v8`)
- [X] T002 [P] Create `pnpm-workspace.yaml` declaring `apps/*` and `packages/*` workspaces
- [X] T003 [P] Create `.nvmrc` pinning Node.js `22` LTS and root `.gitignore` ignoring `node_modules`, `.turbo`, coverage outputs, and local env files while keeping `apps/mobile/ios/` and `apps/mobile/android/` tracked
- [X] T004 [P] Create `turbo.json` defining incremental task pipelines (`build`, `lint`, `typecheck`, `test`, `test:coverage`) where `build` validates source packages via `tsc --noEmit` (with `outputs: []` since `noEmit: true` and Metro/Deno consume `./src/index.ts` directly) and `test:coverage` caches `coverage/**`
- [X] T005 [P] Create `tsconfig.base.json` with `strict: true`, `noUncheckedIndexedAccess: true`, `target: "ES2022"`, `moduleResolution: "bundler"`, `allowImportingTsExtensions: true`, and `noEmit: true`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Shared static enforcement, test runner defaults, and Deno dual-runtime import mapping that block all user stories.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [X] T006 Create root `eslint.config.mjs` (flat config with `typescript-eslint`) enforcing `no-restricted-imports` (`react-native`, `expo-*`, `node:*`, `@supabase/supabase-js`) and `no-restricted-globals` (`Deno`) on `packages/*/src/**/*.{ts,tsx}`
- [X] T007 [P] Create root `vitest.config.ts` enforcing `test.retry: 0` and `@vitest/coverage-v8` with `text`, `lcov`, and `json-summary` reporters (report-only at root; strict thresholds configured per package)
- [X] T008 [P] Create `supabase/deno.json` mapping `@packride/shared-types`, `@packride/geo-core`, `@packride/voice-intents`, and `@packride/vehicle-catalog` to `../packages/*/src/index.ts` and `zod` to `npm:zod@^3.24.0`

**Checkpoint**: Foundation ready — user story implementation can now proceed in parallel.

---

## Phase 3: User Story 1 - Setup Reproducible del Espacio de Trabajo y Paquetes Compartidos (Priority: P1) 🎯 MVP

**Goal**: Provide a reproducible `pnpm` + `Turborepo` workspace with three compilable skeleton packages (`geo-core`, `voice-intents`, `vehicle-catalog`) and a base React Native Expo Prebuild mobile app (`apps/mobile`) with tracked `ios/` and `android/` native directories.

**Independent Test**: From a clean checkout, `pnpm install --frozen-lockfile`, `pnpm typecheck`, and `pnpm build` succeed across the workspace; skeleton packages contain zero native/server dependencies and pass their smoke tests; `apps/mobile/ios/` and `apps/mobile/android/` are present under version control.

### Implementation for User Story 1

- [X] T009 [P] [US1] Scaffold `@packride/geo-core` skeleton package with `packages/geo-core/package.json` (`"type": "module"`, `"exports"` → `./src/index.ts`, scripts: `build`/`typecheck` → `tsc --noEmit`, `test` → `vitest run`, `test:coverage` → `vitest run --coverage`), `packages/geo-core/tsconfig.json` (`lib: ["ES2022"]`), and minimal export in `packages/geo-core/src/index.ts`
- [X] T010 [P] [US1] Scaffold `@packride/voice-intents` skeleton package with `packages/voice-intents/package.json` (`"type": "module"`, `"exports"` → `./src/index.ts`, scripts: `build`/`typecheck` → `tsc --noEmit`, `test` → `vitest run`, `test:coverage` → `vitest run --coverage`), `packages/voice-intents/tsconfig.json` (`lib: ["ES2022"]`), and minimal export in `packages/voice-intents/src/index.ts`
- [X] T011 [P] [US1] Scaffold `@packride/vehicle-catalog` skeleton package with `packages/vehicle-catalog/package.json` (`"type": "module"`, `"exports"` → `./src/index.ts`, scripts: `build`/`typecheck` → `tsc --noEmit`, `test` → `vitest run`, `test:coverage` → `vitest run --coverage`), `packages/vehicle-catalog/tsconfig.json` (`lib: ["ES2022"]`), and minimal export in `packages/vehicle-catalog/src/index.ts`
- [X] T012 [P] [US1] Create smoke test in `packages/geo-core/src/__tests__/smoke.test.ts` verifying the root export of `@packride/geo-core`
- [X] T013 [P] [US1] Create smoke test in `packages/voice-intents/src/__tests__/smoke.test.ts` verifying the root export of `@packride/voice-intents`
- [X] T014 [P] [US1] Create smoke test in `packages/vehicle-catalog/src/__tests__/smoke.test.ts` verifying the root export of `@packride/vehicle-catalog`
- [X] T015 [US1] Initialize base Expo (SDK 53+, New Architecture) React Native app in `apps/mobile/package.json` (with scripts `build`/`typecheck` → `tsc --noEmit`), `apps/mobile/app.json`, `apps/mobile/tsconfig.json`, and minimal placeholder screen in `apps/mobile/src/App.tsx` (no business logic)
- [X] T016 [US1] Configure `apps/mobile/metro.config.js` with `watchFolders` targeting the monorepo root, `resolver.nodeModulesPaths` (root + app `node_modules`), and `unstable_enablePackageExports = true`
- [x] T017 [US1] Generate native projects in `apps/mobile/ios/` and `apps/mobile/android/` via Expo Prebuild and ensure both directories remain tracked by Git *(partial on Windows: `apps/mobile/android/` generated; Expo CLI skipped `apps/mobile/ios/` — run `expo prebuild --no-install --platform ios` on macOS/Linux)*
- [X] T018 [US1] Run `pnpm install` to produce committed `pnpm-lock.yaml`, then verify `pnpm lint`, `pnpm typecheck`, `pnpm test`, and incremental `pnpm build` succeed for `apps/mobile` and the three skeleton packages

**Checkpoint**: User Story 1 is complete and independently verifiable as the monorepo MVP.

---

## Phase 4: User Story 2 - Contratos Compartidos, Catálogo de Errores y Enums Validables (Priority: P1)

**Goal**: Deliver `@packride/shared-types` as the single source of truth for global conventions (`UuidV4`, `IsoUtcTimestamp`, `ErrorEnvelope`), the 10-code error catalog with canonical HTTP statuses, and the 10 domain enums/palette, validated identically in both `Vitest` (Node/Metro) and `Deno Test` (Supabase Edge Functions).

**Independent Test**: `pnpm --filter @packride/shared-types test:coverage` passes with `retry: 0` and `>= 85%` coverage on lines and branches; `deno test --allow-none --config supabase/deno.json supabase/functions/_shared/` resolves and validates `@packride/shared-types` directly from TypeScript source without transpilation.

### Implementation for User Story 2

- [X] T019 [P] [US2] Scaffold `@packride/shared-types` with `packages/shared-types/package.json` (`"type": "module"`, `"exports"` → `./src/index.ts`, dependency `zod@^3.24.0`, scripts: `build`/`typecheck` → `tsc --noEmit`, `test` → `vitest run`, `test:coverage` → `vitest run --coverage`), `packages/shared-types/tsconfig.json` (`lib: ["ES2022"]`, `allowImportingTsExtensions: true`), and `packages/shared-types/vitest.config.ts` enforcing `retry: 0` and `thresholds: { lines: 85, branches: 85 }`
- [X] T020 [P] [US2] Implement `UuidV4Schema` / `UuidV4` (per `data-model.md` §1 `UuidV4`) and `IsoUtcTimestampSchema` / `IsoUtcTimestamp` (per `data-model.md` §1 `IsoUtcTimestamp`, using explicit strict UTC regex + `Date.parse` refine accepting `Z` and `+00:00` only) in `packages/shared-types/src/conventions.ts` per `contracts/shared-types-contract.md` §1
- [X] T021 [P] [US2] Implement `ErrorCodeSchema`, `ERROR_HTTP_STATUS`, `ErrorResponseSchema`, `createErrorResponse`, and `getErrorHttpStatus` in `packages/shared-types/src/errors.ts` enforcing `data-model.md` §2 (`ErrorEnvelope.error.code`, `ErrorEnvelope.error.message`, `ErrorEnvelope.error.details`, and the 10 canonical `ErrorCode` → HTTP mappings) per `contracts/shared-types-contract.md` §2
- [X] T022 [P] [US2] Implement domain enums and color palette in `packages/shared-types/src/enums.ts` enforcing `data-model.md` §3 (`PoiCategory`, `MemberRole`, `ClaimStatus`, `FuelType`, `MARKER_COLOR_PALETTE`, `MarkerColorId`, `MarkerColorHex`, `Top3Layout`, `TripStatus`, `ProposalStatus`, `VoteValue`, `VoiceIntent`) per `contracts/shared-types-contract.md` §3
- [X] T023 [US2] Create barrel export `packages/shared-types/src/index.ts` re-exporting `./conventions.ts`, `./errors.ts`, and `./enums.ts` using explicit `.ts` relative extensions for dual Metro/Deno resolution (depends on T020, T021, T022)
- [X] T024 [US2] Create contract test suite in `packages/shared-types/src/__tests__/shared-types.test.ts` using 100% synthetic Spain-scoped fixtures to validate accept/reject behavior for `UuidV4`, `IsoUtcTimestamp`, `ErrorEnvelope` (all 10 codes and canonical HTTP statuses), helper functions, and all 10 enums/`MARKER_COLOR_PALETTE` (depends on T023)
- [X] T025 [US2] Create Deno dual-resolution smoke test in `supabase/functions/_shared/smoke.test.ts` importing `@packride/shared-types` via `supabase/deno.json` and validating a normalized `ErrorResponse` and `FuelType` enum with `npm:zod` (depends on T008, T023)
- [X] T026 [US2] Update `pnpm-lock.yaml` via `pnpm install`, then verify `@packride/shared-types` passes `pnpm lint`, `pnpm typecheck`, and `pnpm test:coverage` with `>= 85%` lines and branches coverage (depends on T019, T024)

**Checkpoint**: User Stories 1 and 2 are both complete and independently testable across Node/Metro and Deno.

---

## Phase 5: User Story 3 - Gates Automatizados de Calidad, Base de Datos Efímera y Seguridad en CI (Priority: P2)

**Goal**: Activate blocking CI gates on Pull Requests to `main` covering workspace quality (`lint`, `typecheck`, `test:coverage`), Deno dual resolution, ephemeral €0 local Supabase migrations + `pgTAP` smoke test, `Gitleaks` secret scanning, and risk-based peer review rules.

**Independent Test**: On a Pull Request to `main`, `.github/workflows/ci.yml` executes all 4 blocking jobs (`quality`, `deno-shared`, `supabase-db`, `secret-scan`): clean PRs pass, while induced lint/type/SQL errors or synthetic secrets fail and block merge.

### Implementation for User Story 3

- [X] T027 [P] [US3] Initialize minimal local Supabase configuration in `supabase/config.toml` for ephemeral Postgres/PostGIS testing with zero real secrets
- [X] T028 [P] [US3] Create idempotent base migration in `supabase/migrations/20261230000000_init_extensions.sql` enabling `postgis` and `pgcrypto` in schema `extensions` with no business tables (per `data-model.md` §5)
- [X] T029 [P] [US3] Create `pgTAP` smoke test in `supabase/tests/database/000_init_extensions.test.sql` with `plan(2)` verifying the `postgis` extension exists and `postgis_version()` succeeds (per `data-model.md` §5)
- [X] T030 [P] [US3] Create `.gitleaks.toml` configuring open-source secret scanning rules without insecure exclusions (per `contracts/ci-gates-contract.md` and `GOV-04`)
- [X] T031 [P] [US3] Create `.github/CODEOWNERS` defining default review ownership (`*`) and additional backend/security ownership for `supabase/migrations/**` and `supabase/functions/**` (per `FR-016` and `CONST-QA-003`)
- [X] T032 [US3] Create `.github/workflows/ci.yml` implementing the 4 blocking jobs (`quality`, `deno-shared`, `supabase-db`, `secret-scan`) triggered on `pull_request` and `push` to `main` per `contracts/ci-gates-contract.md` (depends on T025, T027, T028, T029, T030)

**Checkpoint**: All three user stories are complete and CI gates enforce quality, dual resolution, clean DB migrations, and secret scanning.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Documentation and end-to-end validation across the full foundation.

- [X] T033 [P] Create root `README.md` documenting monorepo layout, workspace commands (`pnpm install --frozen-lockfile`, `build`, `lint`, `typecheck`, `test:coverage`), optional local prerequisites (`deno`, `supabase`, `gitleaks`), and GitHub branch protection setup for the 4 CI jobs and `CODEOWNERS`
- [X] T034 Run end-to-end validation following `specs/001-monorepo-shared-foundation/quickstart.md` (reproducible install, `pnpm lint`, `pnpm typecheck`, `pnpm test:coverage`, second-run `pnpm build` cache hit, and local `deno`/`supabase`/`gitleaks` checks where installed)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: No dependencies — starts immediately.
- **Phase 2 (Foundational)**: Depends on Phase 1 completion — blocks all user stories.
- **Phase 3 (US1 - P1)**: Depends on Phase 2 completion. No dependencies on US2 or US3.
- **Phase 4 (US2 - P1)**: Depends on Phase 2 completion (uses `tsconfig.base.json`, `eslint.config.mjs`, `vitest.config.ts`, `supabase/deno.json`). Can run in parallel with US1 (note: run `pnpm install` sequentially if updating `pnpm-lock.yaml`).
- **Phase 5 (US3 - P2)**: `T027`–`T031` depend only on Phase 1–2 and can run in parallel with US1/US2; `T032` (`ci.yml`) integrates with `T025` (`deno-shared` smoke test) and `T027`–`T030`.
- **Phase 6 (Polish)**: Depends on US1, US2, and US3 completion.

### Parallel Opportunities

- **Setup**: `T002`, `T003`, `T004`, `T005` in parallel after `T001`.
- **Foundational**: `T007`, `T008` in parallel with `T006`.
- **US1**: `T009`, `T010`, `T011`, `T012`, `T013`, `T014` in parallel; `T015`–`T017` sequential for Expo app → Metro config → Prebuild.
- **US2**: `T019`, `T020`, `T021`, `T022` in parallel → `T023` → `T024` & `T025` in parallel → `T026`.
- **US3**: `T027`, `T028`, `T029`, `T030`, `T031` all in parallel → `T032`.

---

## Parallel Example: User Story 2

```text
# Implement shared-types config and modules in parallel:
Task: T019 Scaffold @packride/shared-types config in packages/shared-types/
Task: T020 Implement UuidV4 & IsoUtcTimestamp in packages/shared-types/src/conventions.ts
Task: T021 Implement ErrorCode catalog & helpers in packages/shared-types/src/errors.ts
Task: T022 Implement 10 enums & palette in packages/shared-types/src/enums.ts

# After T023 (index.ts), run Vitest and Deno smoke tests in parallel:
Task: T024 Contract tests in packages/shared-types/src/__tests__/shared-types.test.ts
Task: T025 Deno smoke test in supabase/functions/_shared/smoke.test.ts
```

---

## Implementation Strategy

### MVP First (User Story 1 + User Story 2)

1. Complete Phase 1 (Setup) and Phase 2 (Foundational).
2. Complete Phase 3 (US1) → reproducible monorepo, 3 skeleton packages, Expo app with `ios/` & `android/`.
3. Complete Phase 4 (US2) → `@packride/shared-types` with strict Zod validation and dual Metro/Deno resolution.
4. **Checkpoint**: Validate `pnpm lint`, `pnpm typecheck`, `pnpm test:coverage` (`>= 85%` in `@packride/shared-types`), and `deno test` before wiring CI.

### Full FEAT-001 Delivery

5. Complete Phase 5 (US3) → ephemeral `supabase/` migration + `pgTAP`, `Gitleaks`, `CODEOWNERS`, and `.github/workflows/ci.yml`.
6. Complete Phase 6 (Polish) → `README.md` and `quickstart.md` validation.

---

## Notes

- Zero business logic or DTOs from `FEAT-002`–`FEAT-012` belong in `FEAT-001`.
- All test fixtures must be 100% synthetic, Spain-scoped, and free of PII or real credentials (`CONST-SEC-004`).
- `packages/*` must never import `react-native`, `expo-*`, `node:*`, `@supabase/supabase-js`, or `Deno` globals (`FR-005`, `SC-003`).
- Any breaking change to `@packride/shared-types` must update associated fixtures/mocks in the same PR (`FR-010`, `CONST-CTR-001`).

## Phase 7: Convergence

- [x] T035 Generate and track the native iOS project in `apps/mobile/ios/` via `npx expo prebuild --no-install --platform ios` (run on macOS/Linux) and ensure it stays tracked by Git per FR-003 (partial)
