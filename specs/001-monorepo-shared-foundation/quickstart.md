# Quickstart Validation Guide — FEAT-001: Monorepo y Fundación Compartida

Esta guía describe cómo validar extremo a extremo la fundación del monorepo una vez implementadas las tareas de `tasks.md`.

## Prerequisites

- **Node.js**: `>= 20.19` (CI fija `22` LTS vía `.nvmrc`).
- **pnpm**: versión fijada en `package.json#packageManager`.
- **Git**: instalado y con el repositorio clonado.
- **Opcionales para validación local completa** (ejecutados automáticamente en GitHub Actions CI):
  - `Deno 2.x` (para `supabase/functions/_shared/`).
  - `Supabase CLI 2.x` + Docker (para Postgres/PostGIS local efímero y `pgTAP`).
  - `Gitleaks` (para escaneo local de secretos).

## 1. Instalación reproducible y verificación estática

Desde la raíz del repositorio:

```powershell
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
```

**Resultado esperado**:
- Instalación sin modificar `pnpm-lock.yaml`.
- `ESLint` finaliza con `0` errores (incluyendo reglas `no-restricted-imports` en `packages/*`).
- `tsc --noEmit` finaliza con `0` errores en `packages/*` y `apps/mobile`.

## 2. Pruebas unitarias, de contrato y cobertura (`Vitest`)

```powershell
pnpm test:coverage
```

**Resultado esperado**:
- Todas las pruebas pasan en el primer intento (`retry: 0`, sin reintentos).
- `@packride/shared-types` cumple `>= 85%` de cobertura en líneas y ramas validando:
  - Los 10 códigos de error y sus estados HTTP canónicos (`contracts/shared-types-contract.md`).
  - `UuidV4`, `IsoUtcTimestamp` y `ErrorEnvelope`.
  - Los 10 enums/paleta base (`data-model.md`).
- `@packride/geo-core`, `@packride/voice-intents` y `@packride/vehicle-catalog` pasan su test de humo y emiten reporte de cobertura.

## 3. Verificación incremental (Turborepo)

```powershell
pnpm build
# Realizar un cambio menor o re-ejecutar sin cambios:
pnpm build
```

**Resultado esperado**:
- En la segunda ejecución, `Turborepo` reporta caché *HIT* para paquetes sin cambios (`FULL TURBO`).
- Al modificar un paquete compartido, solo se reconstruyen/verifican ese paquete y sus dependientes.

## 4. Resolución dual en Deno (`supabase/functions`)

```powershell
deno test --allow-none --config supabase/deno.json supabase/functions/_shared/
```

**Resultado esperado**:
- Deno resuelve `@packride/shared-types` vía `supabase/deno.json` sin paso de compilación previo.
- El test de humo valida correctamente un `ErrorResponse` y un enum `FuelType` usando `npm:zod`.

## 5. Base de datos local efímera y `pgTAP`

```powershell
supabase start
supabase db reset
supabase test db
supabase stop
```

**Resultado esperado**:
- `supabase/migrations/20261230000000_init_extensions.sql` se aplica limpiamente desde cero habilitando `postgis` y `pgcrypto` en el esquema `extensions`.
- `supabase/tests/database/000_init_extensions.test.sql` pasa todos los checks `pgTAP`.

## 6. Escaneo de secretos (`Gitleaks`)

```powershell
gitleaks detect --source . --no-git
```

**Resultado esperado**:
- `0` hallazgos de secretos o credenciales en el repositorio y *fixtures*.

## 7. Validación de Gates en Pull Request

Consultar los 4 *jobs* obligatorios en [ci-gates-contract.md](./contracts/ci-gates-contract.md):
- Un PR limpio debe poner en verde `quality`, `deno-shared`, `supabase-db` y `secret-scan`.
- Un PR con un error inducido (lint, tipos, migración SQL inválida o secreto sintético) debe fallar y bloquear el merge.
