# Implementation Plan: Identidad Anónima y Persistencia Local-First

**Branch**: `002-anonymous-auth-local-sync` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/002-anonymous-auth-local-sync/spec.md`

## Summary

Implementar el flujo de identidad *Anonymous-First* y persistencia *Local-First* para PackRide MVP v1 (`FEAT-002`):
- Arranque inmediato en `P-01` sin pantallas bloqueantes de login (online vía `signInAnonymously()`, offline en estado `LocalOnly` con `owner_id = NULL` y vinculación automática al recuperar conectividad).
- Almacenamiento estricto de credenciales (JWT y *refresh tokens*) en `expo-secure-store` con *chunking* seguro (`< 1800` bytes); preferencias no sensibles de UI en `MMKV`; entidades de dominio y cola `outbox` en `expo-sqlite`.
- Vinculación opcional a `email + password` vía `updateUser` preservando exactamente el mismo `uid`, inicio de sesión con resolución explícita de conflictos (`ConflictResolutionModal`: *Restaurar nube* / *Fusionar* / *Mantener local* / *Cancelar*), y *Cerrar sesión* con limpieza local preservando la nube.
- Motor `SyncEngine` con cola persistente `outbox` (backoff exponencial + *jitter* `2s → 4s → 8s → 16s → 32s`, máx. `5` intentos, `paused` al agotar, fallo inmediato `failed` sin bloqueo ante `4xx` no reintentables).
- Backend mínimo en Supabase (`profiles`, `vehicles`, `trip_logs` mínimo, `account_deletion_requests` sin PII) con RLS estricta y Edge Function idempotente `POST /functions/v1/account-delete` (limpieza local solo tras `200 OK` remoto; limpieza directa en `LocalOnly`).

## Technical Context

**Language/Version**: TypeScript `^5.8.0` (Node.js `>= 20.19` / `22` LTS en CI), Deno `2.x` (Edge Functions), SQL (PostgreSQL 15 vía Supabase CLI `2.x`).

**Primary Dependencies**:
- Compartidos: `zod@^3.25.76` en `@packride/shared-types`.
- Móvil (`apps/mobile`): `expo@~53.0.0`, `react@19.0.0`, `react-native@0.79.2`, `@supabase/supabase-js`, `expo-secure-store`, `expo-sqlite`, `react-native-mmkv`, `@react-native-community/netinfo`, `zustand`.
- Backend (`supabase/`): `@supabase/supabase-js` (Deno/npm import) + `std` testing assertions.

**Storage**:
- Remoto: PostgreSQL (Supabase UE `eu-west-1` / `eu-central-1` en prod; local efímero en CI) con tablas `profiles`, `vehicles`, `trip_logs` (mínimo) y `account_deletion_requests`.
- Local: `expo-secure-store` (credenciales), `expo-sqlite` (`profiles_cache`, `vehicles`, `trip_logs`, `outbox`), `react-native-mmkv` (preferencias UI no sensibles).

**Testing**: `Vitest` (`retry: 0`, cobertura v8 `≥ 85%` en `@packride/shared-types` y `≥ 70%` en stores/utilidades de `apps/mobile`), `pgTAP` (`supabase test db` para RLS, IDOR, índice único parcial y cascadas), `Deno Test` (`account-delete` y `safe-logger`).

**Target Platform**: iOS y Android (Expo Prebuild / Development Builds) + Supabase Edge Functions (Deno).

**Project Type**: Monorepo multiplataforma (`apps/mobile` + `packages/*` + `supabase/`).

**Performance Goals**: Arranque `P-01` no bloqueado por auth ni por falta de red; reintentos `outbox` con *jitter* `±20%` sin saturar la red del grupo.

**Constraints**: Cero OAuth social en v1; cero secretos de servidor en `apps/mobile`; cero PII/tokens en logs; cero sobrescritura silenciosa en *Log In* con datos locales; cero limpieza local prematura si falla `account-delete`.

**Scale/Scope**: `FEAT-002` — contratos nuevos en `@packride/shared-types`, 1 migración SQL + `pgTAP`, 1 Edge Function (`account-delete`) + `safe-logger` Deno, módulo `features/auth` + `features/sync` + pantallas base `P-01`/`P-02` + `ConflictResolutionModal` en `apps/mobile`.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Regla Constitucional | Estado Pre-Diseño | Estado Post-Diseño | Evidencia / Verificación en el Plan |
| :--- | :---: | :---: | :--- |
| `CONST-ARCH-001` (Monorepo y fuente única de verdad) | PASS | PASS | Esquemas DTO (`ProfileDTO`, `VehicleProfileDTO`, `TripLogDTO`, `OutboxEventDTO`, `AccountDeleteResponseDTO`) residen en `@packride/shared-types`. |
| `CONST-ARCH-002` (Stores segmentados Zustand) | PASS | PASS | `useAuthStore` aislado en `apps/mobile/src/features/auth/store/use-auth-store.ts`. |
| `CONST-ARCH-003` (*Local-First* sin sobrescritura silenciosa) | PASS | PASS | SQLite opera con `owner_id = NULL` en `LocalOnly`; *Log In* con datos locales abre `ConflictResolutionModal` obligatorio (`contracts/local-storage-and-sync.md`). |
| `CONST-CTR-001` (Validación estricta Zod compartida) | PASS | PASS | Todos los payloads de `account-delete`, perfiles, vehículos, `trip_logs` y `outbox` validados con Zod desde `@packride/shared-types`. |
| `CONST-CTR-002` (Convenciones UUID v4, ISO UTC, errores) | PASS | PASS | `UuidV4Schema`, `IsoUtcTimestampSchema` y `ErrorResponseSchema` reutilizados sin duplicación. |
| `CONST-CTR-003` (Idempotencia en mutaciones críticas) | PASS | PASS | `POST /functions/v1/account-delete` idempotente vía `Idempotency-Key` + `account_deletion_requests` (`contracts/auth-and-account-delete.md`). |
| `CONST-SEC-001` (*Anonymous-First*, sin OAuth social) | PASS | PASS | `signInAnonymously()` en segundo plano + `updateUser({ email, password })` preservando `uid`; cero proveedores sociales. |
| `CONST-SEC-002` (RLS estricta) | PASS | PASS | RLS activa en `profiles`, `vehicles`, `trip_logs` y `account_deletion_requests` (verificado con `pgTAP` IDOR). |
| `CONST-SEC-003` (Almacenamiento seguro y sin secretos en cliente) | PASS | PASS | JWT/refresh únicamente en `expo-secure-store` (con chunking); `MMKV` solo UI; `service_role` solo en Edge Function. |
| `CONST-SEC-004` (Cero PII/secretos en logs/fixtures) | PASS | PASS | `safeLogger` en cliente y Deno redactando tokens/emails/contraseñas + *fixtures* 100% sintéticos. |
| `CONST-SEC-005` (RGPD/LOPDGDD y borrado de cuenta) | PASS | PASS | `account-delete` borra Auth, `profiles`/`vehicles` en cascada y anonimiza `trip_logs` (`user_id = NULL`, `'Usuario eliminado'`). |
| `CONST-QA-001` (Gates estáticos y migraciones limpias) | PASS | PASS | `ESLint`, `tsc --noEmit` y `supabase db reset` en CI. |
| `CONST-QA-002` (Suites, cobertura y 0 reintentos) | PASS | PASS | `Vitest` (`retry: 0`, `>= 85%` shared-types, `>= 70%` stores/utilidades móvil), `pgTAP` y `Deno Test`. |
| `CONST-QA-003` (Revisión diferenciada por riesgo) | PASS | PASS | `.github/CODEOWNERS` exige revisión adicional para `supabase/migrations/**` y `supabase/functions/**`. |

*Nota*: `CONST-ARCH-004`, `CONST-ARCH-005`, `CONST-AI-001`, `CONST-CTR-004`, `CONST-CTR-005`, `CONST-SEC-006` y `CONST-QA-005` corresponden a otras *features* o a *release* final y no entran en conflicto con este plan.

## Project Structure

### Documentation (this feature)

```text
specs/002-anonymous-auth-local-sync/
├── plan.md                                  # Este archivo
├── research.md                              # Phase 0 output: decisiones técnicas y alternativas
├── data-model.md                            # Phase 1 output: DTOs, tablas SQL, RLS y transiciones
├── quickstart.md                            # Phase 1 output: guía de validación reproducible
└── contracts/
    ├── auth-and-account-delete.md           # Contrato Auth y Edge Function account-delete
    └── local-storage-and-sync.md            # Contrato SQLite/SecureStore/MMKV, SyncEngine y merge
```

### Source Code (repository root)

```text
packages/shared-types/src/
├── index.ts                                 # Re-exporta nuevos esquemas de auth/profile/vehicle/trip-log
├── auth.ts                                  # AuthStateSchema, ProfileDTO, AccountDeleteResponseDTO
├── vehicle.ts                               # VehicleProfileDTO (alineado con contrato §2.2)
├── trip-log.ts                              # TripLogDTO (vista mínima para merge/anonimización)
└── __tests__/
    └── auth-sync-schemas.test.ts

supabase/
├── config.toml                              # Habilita enable_anonymous_sign_ins = true
├── migrations/
│   └── 20261230010000_auth_profiles_local_sync.sql
├── tests/database/
│   └── 001_auth_profiles_rls.test.sql       # pgTAP: RLS, IDOR, 1 activo, cascada y SET NULL
└── functions/
    ├── _shared/
    │   ├── safe-logger.ts                   # Redacción de secretos/PII en logs Edge
    │   └── safe-logger.test.ts
    └── account-delete/
        ├── index.ts                         # Handler HTTP idempotente
        └── account-delete.test.ts           # Deno Test: 401, 422, idempotencia y anonimización

apps/mobile/src/
├── App.tsx                                  # Arranque directo P-01 + bootstrap auth background
├── shared/
│   ├── safe-logger.ts                       # Redacción de secretos/PII en cliente
│   ├── mmkv-prefs.ts                        # Preferencias no sensibles de UI
│   └── __tests__/
│       └── safe-logger.test.ts
├── features/
│   ├── auth/
│   │   ├── services/
│   │   │   ├── secure-storage.ts            # Adaptador expo-secure-store con chunking
│   │   │   ├── supabase-client.ts           # Cliente Supabase con secureStorageAdapter
│   │   │   ├── auth-service.ts              # signInAnonymously, updateUser, signIn, signOut, delete
│   │   │   └── conflict-resolver.ts         # Función pura resolveLoginConflict (LWW + unión)
│   │   ├── store/
│   │   │   └── use-auth-store.ts            # Store Zustand de ciclo de vida de identidad
│   │   ├── components/
│   │   │   ├── ConflictResolutionModal.tsx  # Restaurar nube / Fusionar / Mantener local / Cancelar
│   │   │   └── AccountSettingsScreen.tsx    # P-02: Crear cuenta, Iniciar/Cerrar sesión, Eliminar
│   │   └── __tests__/
│   │       ├── secure-storage.test.ts
│   │       ├── conflict-resolver.test.ts
│   │       └── use-auth-store.test.ts
│   └── sync/
│       ├── db/
│       │   ├── sqlite-schema.ts             # Tablas profiles_cache, vehicles, trip_logs, outbox
│       │   └── local-repository.ts          # CRUD offline-safe (owner_id nullable) + backfill uid
│       ├── engine/
│       │   ├── backoff.ts                   # Backoff exponencial 2->4->8->16->32s + jitter
│       │   └── sync-engine.ts               # Cola outbox, retry/paused/failed no bloqueante
│       └── __tests__/
│           ├── backoff.test.ts
│           └── sync-engine.test.ts
```

**Structure Decision**: Se mantiene la arquitectura *feature-first* del monorepo (`apps/mobile/src/features/auth`, `apps/mobile/src/features/sync`), contratos compartidos en `packages/shared-types` y backend Serverless en `supabase/` conforme a `ADR-001`, `ADR-003`, `ADR-004` y `ADR-005`.

## Complexity Tracking

No hay violaciones constitucionales que justificar. Todas las puertas de `Constitution Check` pasan en pre-diseño y post-diseño.
