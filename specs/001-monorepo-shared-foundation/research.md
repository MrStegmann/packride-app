# Research & Technical Decisions — FEAT-001: Monorepo y Fundación Compartida

**Feature Branch**: `001-monorepo-shared-foundation`  
**Date**: 2026-12-30  
**Scope**: Resolución de decisiones técnicas abiertas (`[TBD]` en `FEAT-001` y `spec.md`) para el esqueleto del monorepo, contratos compartidos y *gates* de CI.

---

## 1. Estrategia de resolución dual de módulos TypeScript entre Metro (`apps/mobile`) y Deno (`supabase/functions`)

- **Decision**: Usar paquetes ESM/TypeScript puros bajo `packages/*` con:
  1. `package.json` en cada paquete declarando `"type": "module"`, `"exports"` apuntando a `src/index.ts` (o `dist/` para tooling) y `"name": "@packride/<pkg>"`.
  2. Un único `supabase/deno.json` con `"imports"` que mapee directamente los especificadores `@packride/<pkg>` a `../packages/<pkg>/src/index.ts` y `zod` a `npm:zod@^3.24.0` (compatible con Node/Metro y Deno), más `"nodeModulesDir": "auto"` cuando sea necesario.
  3. **Convención de importaciones internas en `packages/*`**: Sin extensiones relativas para compatibilidad Metro + Vitest + tsc (`moduleResolution: "bundler"`), **o** importaciones relativas con extensión `.ts` + `allowImportingTsExtensions: true` en `tsconfig.base.json` (solo con `noEmit: true` / bundler). Se adopta **importaciones relativas con extensión `.ts`** y `"allowImportingTsExtensions": true` + `"noEmit": true` en la verificación de tipos, con compilación de declaraciones/artefactos opcional o consumo fuente directa (`main`/`exports` → `./src/index.ts`) en Metro y Deno.
  4. En `apps/mobile/metro.config.js`, configurar `watchFolders` hacia la raíz del monorepo y `resolver.nodeModulesPaths` (raíz + `apps/mobile/node_modules`) junto con `unstable_enablePackageExports = true`.
- **Rationale**:
  - Deno requiere extensiones `.ts` explícitas en importaciones relativas cuando importa archivos TypeScript fuente directamente.
  - TypeScript 5.x + `moduleResolution: "bundler"` + `allowImportingTsExtensions: true` soporta `.ts` en relativo de forma nativa sin romper Metro ni Vitest.
  - Evita mantener un paso de *transpile* intermedio en desarrollo para `supabase/functions` o divergencia entre `src/` y `dist/`, garantizando la fuente única de verdad (`CONST-ARCH-001`).
  - Usar `npm:zod` en Deno (misma versión mayor que en `pnpm-workspace`) garantiza comportamiento idéntico de esquemas y errores Zod en cliente y servidor (`CONST-CTR-001`).
- **Alternatives considered**:
  - *Build ESM separado (`tsup`/`tsc`) a `dist/` consumido por Deno y Metro*: descartado porque añade latencia de rebuild en iteración local, complica el *stack trace* y puede producir desincronización si se olvida recompilar `dist/` antes de ejecutar `deno test`.
  - *Publicar paquetes internos en JSR o registro privado*: descartado en v1 por complejidad operativa y coste/overhead innecesario frente a imports locales en monorepo.
  - *Importaciones sin extensión + bundler intermedio para Edge Functions*: descartado por ir en contra del flujo estándar soportado por Supabase CLI (`supabase functions serve/deploy`).

---

## 2. Versiones exactas del Toolchain (reproducible y coste €0)

- **Decision**: Fijar el *toolchain* mediante `.nvmrc` / `engines` / `packageManager` / versiones en GitHub Actions:
  - **Node.js**: `22.x` LTS (fijado en `.nvmrc` como `22` y en CI `node-version: '22'`; rango `engines.node >= 20.19`). *Nota del entorno local*: el equipo de desarrollo actual dispone de `Node v26.13.1`, que cumple `>= 20.19`; en CI se fija `22` LTS para máxima compatibilidad con Expo/React Native/Metro.
  - **pnpm**: fijado a `pnpm@10.11.0` en `package.json#packageManager` (el equipo actual tiene `pnpm 12.30.1`, por lo que `corepack` / `pnpm/action-setup` usará exactamente `10.11.0` en CI y entornos compatibles).
  - **Turborepo**: `turbo@^2.5.0`.
  - **TypeScript**: `typescript@^5.8.0` con `strict: true`, `noUncheckedIndexedAccess: true` y `moduleResolution: "bundler"`.
  - **Expo / React Native**: `expo` (SDK 53+ con New Architecture habilitada) y `react-native` gestionados mediante `expo install` (Prebuild / Development Builds generando `apps/mobile/ios` y `apps/mobile/android` bajo control de versiones, según `ADR-002`).
  - **Zod**: `zod@^3.24.0` (fijado de forma idéntica en `packages/shared-types/package.json` y `supabase/deno.json`).
  - **Vitest**: `vitest@^3.1.0` + `@vitest/coverage-v8` (`retry: 0` obligatorio).
  - **ESLint**: `eslint@^9.x` (*flat config* `eslint.config.mjs`) con `typescript-eslint` + reglas `no-restricted-imports` para impedir APIs nativas de React Native o APIs exclusivas de Deno dentro de `packages/*`.
  - **Deno**: `2.x` (usado por `supabase/functions` y `deno test` en CI vía `denoland/setup-deno@v2`).
  - **Supabase CLI**: `2.x` (instalado en CI vía `supabase/setup-cli@v1` para levantar Postgres/PostGIS local efímero y ejecutar `supabase db reset` + `supabase test db`).
  - **Gitleaks**: `gitleaks/gitleaks-action@v2` (escaneo *open source* bloqueante en PR según `GOV-04` y clarificación de `spec.md`).
- **Rationale**:
  - Permite instalaciones deterministas con `pnpm install --frozen-lockfile`.
  - Aísla la versión de Node/Expo en CI frente a variaciones locales del desarrollador.
  - Garantiza coste €0 total en herramientas y CI (todo *open source* o *tier* gratuito de GitHub Actions).
- **Alternatives considered**:
  - *Versiones flotantes (`latest`)*: rechazado por romper reproducibilidad (`SC-001`).
  - *Yarn/npm workspaces*: rechazado porque `ADR-001` y la Constitución (`CONST-ARCH-001`) fijan `pnpm` + `Turborepo`.
  - *Jest en lugar de Vitest*: rechazado porque la Estrategia de Pruebas (`TBD-QA-02`) fija `Vitest` para paquetes compartidos y utilidades puras.

---

## 3. Frontera de plataforma y aislamiento estático en `packages/*`

- **Decision**: Aplicar una doble barrera en `packages/*`:
  1. `tsconfig.json` de cada paquete compartido usa `lib: ["ES2022"]` (sin `DOM`, sin tipos de `react-native`, sin `@types/node` ni tipos de `Deno`).
  2. `eslint.config.mjs` aplica `no-restricted-imports` sobre `packages/*/src/**/*.{ts,tsx}` bloqueando `react-native`, `expo-*`, `node:*`, `@supabase/supabase-js` y globales `Deno` (`no-restricted-globals`).
- **Rationale**:
  - Cumple `FR-005` y `SC-003` de forma automática y determinista en `ESLint` + `tsc --noEmit`, no solo por revisión humana.
- **Alternatives considered**:
  - *Solo revisión manual en PR*: descartado por propenso a errores humanos.

---

## 4. Configuración de cobertura en `Vitest` durante `FEAT-001`

- **Decision**:
  - `vitest.config.ts` en raíz/por paquete con `test.retry: 0` (0 reintentos obligatorios, `CONST-QA-002` / `SC-005`).
  - `coverage.provider: 'v8'` con reportes `text`, `lcov` y `json-summary` en todo el monorepo.
  - **Umbral bloqueante activo en `FEAT-001`**: `@packride/shared-types` exige `thresholds: { lines: 85, branches: 85 }`.
  - **Esqueletos `geo-core`, `voice-intents`, `vehicle-catalog`**: emiten reporte de cobertura en CI pero sin bloqueo de umbral en `FEAT-001`; cada paquete activará su umbral constitucional (`≥ 85%` líneas/ramas en `geo-core` y `voice-intents`; `≥ 70%` en utilidades/stores de `apps/mobile`) al incorporar lógica real en `FEAT-002+`.
- **Rationale**:
  - Respeta exactamente la clarificación registrada en `spec.md` (`Session 2026-12-30`) y evita falsos fallos sobre esqueletos vacíos.
- **Alternatives considered**:
  - *Exigir ≥ 85% en esqueletos vacíos*: innecesario y sin valor real hasta `FEAT-002+`.
  - *Omitir cobertura en `shared-types`*: debilitaría la validación contractual de `FEAT-001`.

---

## 5. Base de datos efímera (`supabase/`), migración inicial y prueba `pgTAP`

- **Decision**:
  - Inicializar `supabase/config.toml` con configuración local mínima (Postgres 15/17 con PostGIS habilitado en local, sin secretos reales).
  - Crear una única migración base `supabase/migrations/20261230000000_init_extensions.sql` que habilite de forma idempotente las extensiones base necesarias (`CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA extensions;` y `CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;` para UUID v4 si se requiere en `FEAT-002+`), **sin tablas de negocio**.
  - Crear una prueba de humo `supabase/tests/database/000_init_extensions.test.sql` en formato `pgTAP` que verifique: `plan(2)`, existencia de extensión `postgis` y ausencia de errores al consultar `postgis_version()`.
  - Crear una prueba de humo Deno `supabase/functions/_shared/smoke.test.ts` que importe `@packride/shared-types` vía `supabase/deno.json` y valide un error normalizado y un enum base (`FuelType`) usando Zod en tiempo de ejecución Deno.
- **Rationale**:
  - Cumple `FR-013`, `SC-006` y las clarificaciones de `spec.md`.
  - Valida extremo a extremo la cadena **Supabase CLI → migración desde cero → pgTAP** y la cadena **Deno → import map → `@packride/shared-types` → Zod** desde el primer PR.
- **Alternatives considered**:
  - *Crear ya las tablas de negocio (`profiles`, `groups`, etc.) en `FEAT-001`*: descartado explícitamente por `spec.md` (`Session 2026-12-30`) — pertenecen a `FEAT-002+`.
  - *No incluir ninguna prueba `pgTAP` en `FEAT-001`*: descartado porque no demostraría que el gate de base de datos efímera funciona en CI.

---

## 6. Escaneo automatizado de secretos (`Gitleaks`) y protección de rama

- **Decision**:
  - Añadir `.github/workflows/ci.yml` con jobs paralelos/orquestados para:
    1. `quality`: `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm test:coverage` (con `turbo`).
    2. `deno-shared`: `deno test --allow-none` sobre `supabase/functions/_shared/` validando imports duales hacia `packages/*`.
    3. `supabase-db`: `supabase start` (local efímero en runner), `supabase db reset` (migraciones desde cero) y `supabase test db` (`pgTAP`).
    4. `secret-scan`: `gitleaks/gitleaks-action@v2` escaneando el rango del PR / repositorio con `.gitleaks.toml` (sin exclusiones inseguras; solo rutas de lockfile/artefactos binarios si aplica).
  - Documentar en `quickstart.md` / `.github/CODEOWNERS` la regla de revisión diferenciada por riesgo (`FR-016` / `CONST-QA-003`): 1 aprobación mínima general y revisión adicional obligatoria de seguridad/backend para `supabase/migrations/**` y `supabase/functions/**`.
- **Rationale**:
  - Cumple `FR-013`–`FR-016`, `GOV-04` y coste €0.
- **Alternatives considered**:
  - *GitHub Secret Scanning nativo exclusivamente*: descartado como única herramienta porque en repositorios privados requiere GitHub Advanced Security de pago, mientras que `Gitleaks` en GitHub Actions es *open source* y coste €0 en cualquier visibilidad.

---

## 7. Estado del entorno local detectado

Durante el planning se detectaron en la máquina de desarrollo:
- `node`: `v26.13.1`
- `pnpm`: `12.30.1`
- `git`: `2.56.1`
- `deno`, `supabase`, `gitleaks`: `NOT_INSTALLED` (pendientes de instalación opcional en local; ejecutados automáticamente en GitHub Actions CI).
