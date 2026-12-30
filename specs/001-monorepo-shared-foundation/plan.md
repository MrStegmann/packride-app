# Implementation Plan: Monorepo y Fundación Compartida

**Branch**: `001-monorepo-shared-foundation` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-monorepo-shared-foundation/spec.md`

## Summary

Establecer la fundación estructural del monorepo de PackRide (`pnpm` workspaces + `Turborepo`) con:
- Cliente móvil base **React Native (Expo + Prebuild / Development Builds)** en `apps/mobile` con carpetas nativas `ios/` y `android/` bajo control de versiones.
- Cuatro paquetes compartidos puros en `packages/*` (`shared-types` con convenciones globales, catálogo de 10 errores y 10 enums/paleta base en Zod; `geo-core`, `voice-intents` y `vehicle-catalog` como esqueletos compilables vacíos con test de humo).
- Resolución dual TypeScript directa desde fuente entre **Metro** (`apps/mobile`) y **Deno** (`supabase/functions` vía `supabase/deno.json` + extensiones `.ts` relativas + `allowImportingTsExtensions`).
- Infraestructura de base de datos inicial (`supabase/migrations/20261230000000_init_extensions.sql` sin tablas de negocio + 1 prueba de humo `pgTAP`) y prueba de humo Deno.
- *Gates* bloqueantes en GitHub Actions (`quality`: ESLint, `tsc --noEmit`, Vitest con `retry: 0` y cobertura `≥ 85%` en `@packride/shared-types`; `deno-shared`; `supabase-db` efímero €0; `secret-scan` con `Gitleaks`).

## Technical Context

**Language/Version**: TypeScript `^5.8.0` (Node.js `22` LTS en CI / `>= 20.19`), Deno `2.x` (Edge Functions), SQL (PostgreSQL/PostGIS vía Supabase CLI `2.x`).

**Primary Dependencies**: `pnpm` workspaces, `Turborepo` (`turbo@^2.5.0`), `Expo` (SDK 53+ con Prebuild / New Architecture) + `React Native`, `zod@^3.24.0`, `eslint@^9.x` (flat config + `typescript-eslint`), `vitest@^3.1.0` + `@vitest/coverage-v8`, `Gitleaks` (action v2).

**Storage**: Migración SQL inicial con extensiones (`postgis`, `pgcrypto`) en esquema `extensions` sobre Supabase Postgres local efímero en CI (sin tablas de negocio en `FEAT-001`).

**Testing**: `Vitest` (`retry: 0`, cobertura v8; bloqueo `≥ 85%` líneas/ramas en `@packride/shared-types`), `Deno Test` (smoke importación dual), `pgTAP` (`supabase test db` smoke migración).

**Target Platform**: iOS y Android (proyectos nativos `ios/` y `android/` bajo control de versiones) + Supabase Edge Functions (Deno) + GitHub Actions CI (Linux runners, coste €0).

**Project Type**: Monorepo multiplataforma (mobile app + shared TS packages + serverless Supabase backend).

**Performance Goals**: Compilación y verificación incremental con caché de `Turborepo`; resolución dual sin paso de transpilación duplicado entre Metro y Deno.

**Constraints**: Coste €0 en CI/staging (sin entorno staging permanente); 0 dependencias nativas o de servidor en `packages/*`; 0 secretos o PII real en repo/fixtures; 0 reintentos en pruebas unitarias y de contrato.

**Scale/Scope**: Fundación para `FEAT-001` (sin pantallas de negocio ni lógica de `FEAT-002`–`FEAT-012`); 1 app móvil base, 4 paquetes compartidos, 1 migración base, 1 prueba `pgTAP`, 1 prueba Deno, 1 workflow CI.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Regla Constitucional | Estado Pre-Diseño | Estado Post-Diseño | Evidencia / Verificación en el Plan |
| :--- | :---: | :---: | :--- |
| `CONST-ARCH-001` (Monorepo y fuente única de verdad) | PASS | PASS | Estructura `apps/mobile`, `packages/*`, `supabase/` con `pnpm` + `Turborepo`; cero duplicación de contratos y resolución dual directa (`research.md §1`). |
| `CONST-CTR-001` (Validación estricta Zod compartida) | PASS | PASS | `@packride/shared-types` exporta esquemas Zod (`zod@^3.24.0` idéntico en pnpm y `supabase/deno.json`); regla de actualización de *fixtures*/*mocks* documentada (`contracts/shared-types-contract.md`). |
| `CONST-CTR-002` (Convenciones globales y errores) | PASS | PASS | `UuidV4`, `IsoUtcTimestamp`, `ErrorEnvelope` y catálogo de 10 códigos con HTTP canónico (`data-model.md §1–2`). |
| `CONST-SEC-003` (Sin secretos en cliente/repo) | PASS | PASS | `Gitleaks` bloqueante en CI (`contracts/ci-gates-contract.md`), sin secretos en `apps/mobile` ni en `supabase/config.toml`. |
| `CONST-SEC-004` (Sin PII/secretos en logs/fixtures) | PASS | PASS | Todos los *fixtures* de `FEAT-001` son 100% sintéticos y verificados por `Gitleaks`. |
| `CONST-QA-001` (Gates estáticos y migraciones limpias en PR) | PASS | PASS | Jobs `quality` (`ESLint` + `tsc --noEmit`) y `supabase-db` (`supabase db reset` desde cero) bloqueantes en CI. |
| `CONST-QA-002` (Suites, cobertura y 0 reintentos) | PASS | PASS | `Vitest` con `retry: 0` y cobertura `≥ 85%` bloqueante en `@packride/shared-types`; reporte en esqueletos según clarificación de `spec.md`. |
| `CONST-QA-003` (Revisión diferenciada por riesgo) | PASS | PASS | `.github/CODEOWNERS` y protección de rama con 1 aprobación general + revisión adicional para `supabase/migrations/**` y `supabase/functions/**`. |
| `CONST-QA-004` (Mocks deterministas TB-3 y aislamiento) | PASS | PASS | `FEAT-001` no ejecuta llamadas externas reales; `deno test --allow-none` garantiza 0 red. |

*Nota*: Las reglas específicas de *features* funcionales (`CONST-ARCH-002`–`005`, `CONST-AI-001`, `CONST-CTR-003`–`005`, `CONST-SEC-001`–`002`, `CONST-SEC-005`–`006`, `CONST-QA-005`) no se implementan en `FEAT-001` y aplican a `FEAT-002+` sin conflictos con este diseño.

## Project Structure

### Documentation (this feature)

```text
specs/001-monorepo-shared-foundation/
├── plan.md              # Este archivo
├── research.md          # Phase 0 output: toolchain y resolución dual Metro/Deno
├── data-model.md        # Phase 1 output: convenciones, errores, enums y migración base
├── quickstart.md        # Phase 1 output: guía de validación reproducible
└── contracts/
    ├── shared-types-contract.md
    └── ci-gates-contract.md
```

### Source Code (repository root)

```text
.
├── .github/
│   ├── CODEOWNERS
│   └── workflows/
│       └── ci.yml
├── .gitleaks.toml
├── .nvmrc
├── eslint.config.mjs
├── package.json
├── pnpm-lock.yaml
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── turbo.json
├── vitest.config.ts
├── apps/
│   └── mobile/
│       ├── app.json
│       ├── metro.config.js
│       ├── package.json
│       ├── tsconfig.json
│       ├── ios/                  # Generado por Expo Prebuild (bajo VCS)
│       ├── android/              # Generado por Expo Prebuild (bajo VCS)
│       └── src/
│           └── App.tsx           # Pantalla base mínima de verificación
├── packages/
│   ├── shared-types/
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── vitest.config.ts      # Umbral bloqueante >= 85% líneas y ramas
│   │   └── src/
│   │       ├── index.ts
│   │       ├── conventions.ts    # UuidV4, IsoUtcTimestamp
│   │       ├── errors.ts         # ErrorCode, ERROR_HTTP_STATUS, ErrorResponseSchema, helpers
│   │       ├── enums.ts          # 9 enums + MARKER_COLOR_PALETTE
│   │       └── __tests__/
│   │           └── shared-types.test.ts
│   ├── geo-core/
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── index.ts          # Esqueleto mínimo
│   │       └── __tests__/
│   │           └── smoke.test.ts
│   ├── voice-intents/
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── index.ts          # Esqueleto mínimo
│   │       └── __tests__/
│   │           └── smoke.test.ts
│   └── vehicle-catalog/
│       ├── package.json
│       ├── tsconfig.json
│       └── src/
│           ├── index.ts          # Esqueleto mínimo
│           └── __tests__/
│               └── smoke.test.ts
└── supabase/
    ├── config.toml
    ├── deno.json                 # Import map hacia ../packages/*/src/index.ts y npm:zod
    ├── migrations/
    │   └── 20261230000000_init_extensions.sql
    ├── tests/
    │   └── database/
    │       └── 000_init_extensions.test.sql
    └── functions/
        └── _shared/
            └── smoke.test.ts     # Valida import dual de @packride/shared-types en Deno
```

**Structure Decision**: Se selecciona la arquitectura de monorepo definida en `ADR-001` (`pnpm` workspaces + `Turborepo`) con aplicación móvil React Native Expo Prebuild (`apps/mobile`), cuatro paquetes compartidos puros (`packages/*`) y backend/base de datos (`supabase/`). No existen apps web ni de escritorio en v1.

## Complexity Tracking

No hay violaciones constitucionales que justificar. Todas las puertas de `Constitution Check` pasan en pre-diseño y post-diseño.
