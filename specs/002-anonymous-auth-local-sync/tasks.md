---

description: "Task list for feature 002-anonymous-auth-local-sync implementation"
---

# Tasks: Identidad Anónima y Persistencia Local-First (`FEAT-002`)

**Input**: Design documents from `/specs/002-anonymous-auth-local-sync/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/auth-and-account-delete.md](./contracts/auth-and-account-delete.md), [contracts/local-storage-and-sync.md](./contracts/local-storage-and-sync.md), [quickstart.md](./quickstart.md)

**Tests**: Se incluyen tareas de test unitario (`Vitest`, `retry: 0`), `pgTAP` (RLS/cascadas) y `Deno Test` (Edge Function y `safe-logger`) según los gates obligatorios de `CONST-QA-002` y `quickstart.md`.

**Organization**: Las tareas están agrupadas por fase y por *User Story* (US1–US4) para permitir implementación y validación incremental e independiente.

## Format: `[ID] [P?] [Story?] Description`

- **[P]**: Puede ejecutarse en paralelo (archivos distintos, sin dependencias sobre tareas incompletas).
- **[Story]**: *User Story* asociada (`[US1]`, `[US2]`, `[US3]`, `[US4]`). Solo en fases de historia.
- Todas las rutas de archivo son relativas a la raíz del repositorio `PackRide/`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Instalar dependencias móviles necesarias para `FEAT-002`, configurar Supabase Auth anónimo y crear el directorio de módulos base.

- [X] T001 Install mobile runtime dependencies (`@supabase/supabase-js`, `expo-secure-store`, `expo-sqlite`, `react-native-mmkv`, `@react-native-community/netinfo`, `zustand`) in `apps/mobile/package.json`
- [X] T002 [P] Enable anonymous sign-ins (`enable_anonymous_sign_ins = true`) and configure standard password policy (`minimum_password_length = 6`, `enable_confirmations = false`) in `supabase/config.toml`
- [X] T003 [P] Create `apps/mobile/src/shared/mmkv-prefs.ts` restricting `react-native-mmkv` exclusively to non-sensitive UI preferences (no JWT, refresh tokens, emails, or PII per `contracts/local-storage-and-sync.md`)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Contratos compartidos en `@packride/shared-types`, migración PostgreSQL con RLS, redacción de secretos/PII en logs, almacenamiento seguro y base SQLite local que bloquean a todas las historias.

**⚠️ CRITICAL**: Ninguna fase de *User Story* debe iniciarse hasta completar esta fase.

### Shared Contracts (`@packride/shared-types`)

- [X] T004 [P] Create `AuthStateSchema`, `ProfileDTOSchema` (citing `data-model.md`: `ProfileDTO.id`, `ProfileDTO.display_name`, `ProfileDTO.is_anonymous`, `ProfileDTO.updated_at`, `ProfileDTO.created_at`), `OutboxEventDTOSchema` (citing `data-model.md`: `OutboxEventDTO.id`, `OutboxEventDTO.entity_type`, `OutboxEventDTO.entity_id`, `OutboxEventDTO.operation`, `OutboxEventDTO.payload`, `OutboxEventDTO.status`, `OutboxEventDTO.attempts`, `OutboxEventDTO.next_retry_at`, `OutboxEventDTO.last_error_code`, `OutboxEventDTO.created_at`, `OutboxEventDTO.updated_at`), and `AccountDeleteResponseSchema` (citing `data-model.md`: `AccountDeleteResponseDTO.deleted`, `AccountDeleteResponseDTO.already_deleted`, `AccountDeleteResponseDTO.anonymized_trip_logs`, `AccountDeleteResponseDTO.completed_at`) in `packages/shared-types/src/auth.ts`
- [X] T005 [P] Create `VehicleProfileDTOSchema` (citing `data-model.md`: `VehicleProfileDTO.id`, `VehicleProfileDTO.owner_id`, `VehicleProfileDTO.is_active`, `VehicleProfileDTO.source`, `VehicleProfileDTO.model_name`, `VehicleProfileDTO.fuel_type`, `VehicleProfileDTO.tank_capacity_l`, `VehicleProfileDTO.avg_consumption_l_100km`, `VehicleProfileDTO.initial_fuel_pct`, `VehicleProfileDTO.updated_at`) in `packages/shared-types/src/vehicle.ts`
- [X] T006 [P] Create `TripLogDTOSchema` (citing `data-model.md`: `TripLogDTO.id`, `TripLogDTO.group_id`, `TripLogDTO.user_id`, `TripLogDTO.display_name`, `TripLogDTO.title`, `TripLogDTO.summary`, `TripLogDTO.completed_at`, `TripLogDTO.updated_at`) in `packages/shared-types/src/trip-log.ts`
- [X] T007 Export all new schemas and inferred types from `packages/shared-types/src/index.ts` (depends on T004, T005, T006)
- [X] T008 [P] Add unit/contract tests validating valid and invalid payloads for `auth.ts`, `vehicle.ts`, and `trip-log.ts` in `packages/shared-types/src/__tests__/auth-sync-schemas.test.ts` (depends on T007)

### Database Schema & RLS (`supabase/`)

- [X] T009 Create migration `supabase/migrations/20261230010000_auth_profiles_local_sync.sql` defining `public.profiles` (citing `data-model.md`: `ProfileDTO.id`, `ProfileDTO.display_name`, `ProfileDTO.is_anonymous`, `ProfileDTO.created_at`, `ProfileDTO.updated_at`) plus `AFTER INSERT ON auth.users` trigger `public.handle_new_auth_user()` (`SECURITY DEFINER`, `search_path = ''`), `public.vehicles` with `owner_id uuid NOT NULL` (nullable only in local SQLite) and partial unique index for active vehicle (citing `data-model.md`: `VehicleProfileDTO.id`, `VehicleProfileDTO.owner_id`, `VehicleProfileDTO.is_active`, `VehicleProfileDTO.source`, `VehicleProfileDTO.model_name`, `VehicleProfileDTO.fuel_type`, `VehicleProfileDTO.tank_capacity_l`, `VehicleProfileDTO.avg_consumption_l_100km`, `VehicleProfileDTO.initial_fuel_pct`, `VehicleProfileDTO.updated_at`), minimal `public.trip_logs` (citing `data-model.md`: `TripLogDTO.id`, `TripLogDTO.group_id`, `TripLogDTO.user_id`, `TripLogDTO.display_name`, `TripLogDTO.title`, `TripLogDTO.summary`, `TripLogDTO.completed_at`, `TripLogDTO.updated_at`), and `public.account_deletion_requests` without PII, all with RLS enabled
- [X] T010 [P] Add `pgTAP` tests verifying RLS isolation/IDOR across two synthetic users, partial unique index for `is_active = true`, `ON DELETE CASCADE` on `profiles`/`vehicles`, and `ON DELETE SET NULL` on `trip_logs.user_id` in `supabase/tests/database/001_auth_profiles_rls.test.sql` (depends on T009)

### Safe Logging (`CONST-SEC-004`)

- [X] T011 [P] Create client `safeLogger` redacting `authorization`, `access_token`, `refresh_token`, `token`, `jwt`, `password`, `email`, `apikey`, and `cookie` to `"[REDACTED]"` in `apps/mobile/src/shared/safe-logger.ts`
- [X] T012 [P] Create Deno Edge `safeLogger` with the same recursive redaction rules in `supabase/functions/_shared/safe-logger.ts`
- [X] T013 [P] Add client `safeLogger` unit tests in `apps/mobile/src/shared/__tests__/safe-logger.test.ts` (depends on T011)
- [X] T014 [P] Add Deno `safeLogger` unit tests in `supabase/functions/_shared/safe-logger.test.ts` (depends on T012)

### Mobile Secure Storage, Supabase Client & SQLite Foundation

- [X] T015 [P] Implement `secureStorageAdapter` over `expo-secure-store` with automatic chunking (`< 1800` bytes per entry) in `apps/mobile/src/features/auth/services/secure-storage.ts`
- [X] T016 [P] Add unit tests for `secureStorageAdapter` (single-key, multi-chunk write/read/delete, cleanup of orphaned chunks) in `apps/mobile/src/features/auth/__tests__/secure-storage.test.ts` (depends on T015)
- [X] T017 Create Supabase client configured with `secureStorageAdapter`, `detectSessionInUrl: false`, `autoRefreshToken: true`, and `persistSession: true` in `apps/mobile/src/features/auth/services/supabase-client.ts` (depends on T015)
- [X] T018 [P] Define SQLite schema (`profiles_cache`, `vehicles`, `trip_logs`, `outbox`) matching `data-model.md` (with nullable `owner_id` on local `vehicles` and nullable `user_id` on `trip_logs`) in `apps/mobile/src/features/sync/db/sqlite-schema.ts`
- [X] T019 Implement offline-safe `LocalRepository` CRUD and atomic `backfillOwnerId(uid)` for `LocalOnly` rows in `apps/mobile/src/features/sync/db/local-repository.ts` (depends on T018)

**Checkpoint**: Base lista — contratos Zod, migración SQL/RLS, `safeLogger`, `secureStorageAdapter`, cliente Supabase y SQLite local disponibles. Las historias US1–US4 pueden implementarse de forma incremental.

---

## Phase 3: User Story 1 - Acceso Inmediato Sin Registro (Online y Offline) (Priority: P1) 🎯 MVP

**Goal**: Garantizar arranque directo en `P-01` sin login bloqueante, sesión anónima en segundo plano con red, modo `LocalOnly` sin red con backfill automático al reconectar y recuperación silenciosa tras purga anónima `> 90` días.

**Independent Test**: Instalar limpio y abrir (a) online → llega a `P-01`, sesión anónima en `expo-secure-store` y cero tokens en `MMKV`; (b) modo avión → entra en `LocalOnly`, guarda vehículo con `owner_id = NULL`, recupera red → obtiene `uid` anónimo y hace backfill sin duplicar ni perder datos.

### Implementation for User Story 1

- [X] T020 [US1] Implement `bootstrapAnonymousSession()`, `refreshOrRecoverExpiredAnonymous()`, and no-OAuth-social guard in `apps/mobile/src/features/auth/services/auth-service.ts` (depends on T011, T017, T019)
- [X] T021 [US1] Create `useAuthStore` Zustand store managing `Init`, `LocalOnly`, `AnonReady`, `Anonymous`, `expiredGroupNotice`, `bootstrap()`, and `handleConnectivityChange(isOnline)` with owner backfill in `apps/mobile/src/features/auth/store/use-auth-store.ts` (depends on T019, T020)
- [X] T022 [US1] Wire immediate `P-01` startup with background `useAuthStore.bootstrap()` and `@react-native-community/netinfo` listener (never blocking initial render) in `apps/mobile/src/App.tsx` (depends on T021)
- [X] T023 [P] [US1] Add unit tests for `useAuthStore` covering online anonymous boot, offline `LocalOnly` boot, reconnect `owner_id` backfill, and expired anonymous session recovery preserving local data in `apps/mobile/src/features/auth/__tests__/use-auth-store.test.ts` (depends on T021)

**Checkpoint**: US1 (MVP) completamente funcional y verificable de forma independiente (online, offline `LocalOnly` y reconexión).

---

## Phase 4: User Story 2 - Creación de Cuenta Opcional y Respaldo en Nube (Priority: P1)

**Goal**: Permitir vincular opcionalmente `email + password` preservando exactamente el mismo `uid`, sincronizar cambios locales con la nube en segundo plano vía cola `outbox` con backoff exponencial + *jitter* (`2 → 4 → 8 → 16 → 32s`, máx. 5 intentos, `paused` al agotar) y manejar `4xx` no reintentables como `failed` inmediato sin bloquear la cola.

**Independent Test**: Desde usuario anónimo con datos locales, ejecutar `linkAccount(email, password)`: comprobar que el `uid` no cambia, que `profiles.is_anonymous = false`, que correo duplicado mantiene la sesión anónima intacta y que los eventos `outbox` siguen el backoff + *jitter*, se pausan al intento 5 y no bloquean la cola ante `422`/`403`.

### Implementation for User Story 2

- [X] T024 [P] [US2] Implement exponential backoff helper (`[2, 4, 8, 16, 32]` seconds, `±20%` jitter, max `5` attempts, injectable RNG) and retryable error classifier (`network`/`5xx` retryable vs `4xx` non-retryable) in `apps/mobile/src/features/sync/engine/backoff.ts`
- [X] T025 [P] [US2] Add unit tests for backoff progression, jitter bounds, max-attempts transition, and `4xx`/`5xx`/network classification in `apps/mobile/src/features/sync/__tests__/backoff.test.ts` (depends on T024)
- [X] T026 [US2] Implement `SyncEngine` processing FIFO `outbox` queue with `pending`/`retrying`/`paused`/`failed` transitions, automatic resume on reconnect/app open, non-blocking `4xx` handling with sanitized warning callback, and UTC LWW upsert in `apps/mobile/src/features/sync/engine/sync-engine.ts` (depends on T011, T019, T024)
- [X] T027 [P] [US2] Add unit tests for `SyncEngine` (success removal, 5 retries to `paused`, resume on reconnect, immediate non-blocking `failed` on `422`/`403`, and LWW conflict ordering) in `apps/mobile/src/features/sync/__tests__/sync-engine.test.ts` (depends on T026)
- [X] T028 [US2] Extend `auth-service.ts` with `linkAccount(email, password)` using `supabase.auth.updateUser({ email, password })` preserving `uid`, handling duplicate email (`email_exists`/`422`) inline without losing local data, and updating `profiles.is_anonymous = false` in `apps/mobile/src/features/auth/services/auth-service.ts` (depends on T020, T026)
- [X] T029 [US2] Extend `useAuthStore` with `Linking` and `Registered` states, `linkAccount(email, password)` action enqueueing initial `Local -> Cloud` backup in `outbox`, `lastSyncWarning`, and `isSyncPaused` in `apps/mobile/src/features/auth/store/use-auth-store.ts` (depends on T021, T026, T028)
- [X] T030 [US2] Create `P-02` Account & Settings screen foundation with optional *"Crear cuenta"* form (email + password validated via Zod, no social OAuth buttons), inline duplicate-email error, and non-blocking sync warning banner in `apps/mobile/src/features/auth/components/AccountSettingsScreen.tsx` (depends on T029)

**Checkpoint**: US1 y US2 funcionan independientemente; los usuarios anónimos pueden vincular cuenta sin cambiar `uid` y sincronizar con respaldo `outbox` resiliente.

---

## Phase 5: User Story 3 - Inicio de Sesión con Resolución Explícita de Conflictos (Priority: P2)

**Goal**: Permitir iniciar sesión en cuenta existente descargando respaldo automáticamente en dispositivo vacío o exigiendo `ConflictResolutionModal` (*Restaurar nube* / *Fusionar* / *Mantener local* / *Cancelar*) si existen datos locales previos, además de incluir *Cerrar sesión* (FR-017) con limpieza local preservando la nube.

**Independent Test**: Iniciar sesión en dos escenarios: (a) dispositivo vacío → descarga respaldo; (b) dispositivo con datos locales → aparece `ConflictResolutionModal` y cada una de las 4 acciones (*Restaurar nube*, *Fusionar* LWW+unión, *Mantener local* reemplazando nube vía `outbox`, *Cancelar* sin cambios) produce el resultado exacto; comprobar también error de credenciales con copy literal FR-011 y *Cerrar sesión* preservando la nube.

### Implementation for User Story 3

- [X] T031 [P] [US3] Implement pure `resolveLoginConflict(local, remote, choice)` handling `restore_cloud`, `merge` (LWW per vehicle `id`, preserve distinct vehicles, union `trip_logs` without duplicates, deterministic tie-breaker preferring `remote` on equal `updated_at`, single active vehicle with newest UTC `updated_at`), `keep_local` (enqueue `upsert` for all local rows and `delete` for remote-only `vehicles`/`trip_logs`), and `cancel` in `apps/mobile/src/features/auth/services/conflict-resolver.ts` (depends on T007)
- [X] T032 [P] [US3] Add unit tests for all 4 `resolveLoginConflict` branches including tie-breaking and single `is_active` invariant in `apps/mobile/src/features/auth/__tests__/conflict-resolver.test.ts` (depends on T031)
- [X] T033 [US3] Extend `auth-service.ts` with `probeSignInWithPassword(email, password)` using a non-persistent ephemeral Supabase client (`persistSession: false`, `autoRefreshToken: false`) so `expo-secure-store` is untouched until conflict resolution is confirmed (returning exact error message `"Correo o contraseña incorrectos. Verifica tus datos e inténtalo de nuevo."` on invalid credentials), `commitPendingSession(session)` to persist the approved session, remote snapshot fetch (`profiles`, `vehicles`, `trip_logs`), and `signOut()` preserving cloud backup in `apps/mobile/src/features/auth/services/auth-service.ts` (depends on T028)
- [X] T034 [US3] Extend `useAuthStore` with `Restoring` and `ConflictResolutionModal` states, `conflictSnapshot`, `pendingSession`, `signIn(email, password)`, `resolveConflict(choice)` (committing `pendingSession` only on `restore_cloud`/`merge`/`keep_local` and discarding it cleanly on `cancel` with zero mutation of previous session or local data), and `signOut()` (clearing secure storage, personal SQLite, and user MMKV prefs then starting fresh anonymous/`LocalOnly` session) in `apps/mobile/src/features/auth/store/use-auth-store.ts` (depends on T029, T031, T033)
- [X] T035 [P] [US3] Build `ConflictResolutionModal` UI presenting *Restaurar nube*, *Fusionar*, *Mantener local*, and *Cancelar* actions without allowing dismissal to mutate data in `apps/mobile/src/features/auth/components/ConflictResolutionModal.tsx` (depends on T034)
- [X] T036 [US3] Integrate *"Iniciar sesión"*, `ConflictResolutionModal`, and registered-only *"Cerrar sesión"* action in `apps/mobile/src/features/auth/components/AccountSettingsScreen.tsx` (depends on T030, T034, T035)

**Checkpoint**: US1, US2 y US3 funcionan independientemente sin sobrescritura silenciosa y con cierre de sesión limpio.

---

## Phase 6: User Story 4 - Eliminación Segura e Idempotente de Cuenta y Datos (Priority: P2)

**Goal**: Implementar la Edge Function idempotente `POST /functions/v1/account-delete` (anonimizando `trip_logs` como `'Usuario eliminado'`, borrando en cascada `profiles`/`vehicles` y eliminando el usuario Auth), y conectar el flujo móvil diferenciando confirmación (anónimo vs registrado) y `LocalOnly` (limpieza directa sin red), limpiando el dispositivo únicamente tras `200 OK` remoto.

**Independent Test**: Enviar dos veces `POST /functions/v1/account-delete` con misma `Idempotency-Key` → primera `200 OK` (`already_deleted: false`) y segunda `200 OK` (`already_deleted: true`), `trip_logs` anonimizados (`user_id = NULL`, `display_name = 'Usuario eliminado'`), `401` sin JWT y `422` con clave inválida. En cliente: fallo de red mantiene sesión/datos intactos; `LocalOnly` limpia local sin llamada HTTP; `200 OK` limpia local y reinicia sesión anónima limpia.

### Implementation for User Story 4

- [X] T037 [US4] Implement idempotent `POST /functions/v1/account-delete` Edge Function using `AccountDeleteResponseSchema`, `ErrorResponseSchema`, `UuidV4Schema` for `Idempotency-Key`, `account_deletion_requests` lookup/insert (no PII), `trip_logs` anonymization (`user_id = NULL`, `display_name = 'Usuario eliminado'`), `admin.deleteUser(uid)` with cascade, `SUPABASE_SERVICE_ROLE_KEY` server-only, and `safeLogger` in `supabase/functions/account-delete/index.ts` (depends on T007, T009, T012)
- [X] T038 [P] [US4] Add `Deno Test` suite for `account-delete` covering `401 UNAUTHORIZED`, `422 VALIDATION_ERROR` on invalid `Idempotency-Key`, first deletion (`already_deleted: false`), duplicate idempotent retry (`already_deleted: true`), `trip_logs` anonymization, and absence of PII/tokens in logs in `supabase/functions/account-delete/account-delete.test.ts` (depends on T037)
- [X] T039 [US4] Extend `auth-service.ts` with `requestAccountDeletion(idempotencyKey)` calling `POST /functions/v1/account-delete` with mandatory `Idempotency-Key` header and validating response against `AccountDeleteResponseSchema` in `apps/mobile/src/features/auth/services/auth-service.ts` (depends on T033, T037)
- [X] T040 [US4] Extend `useAuthStore` with `Deleting`/`Deleted` states, `pendingDeleteIdempotencyKey` (generated once per deletion attempt and reused across retries until `200 OK` or explicit cancellation), and `deleteAccount(confirmation)` enforcing: direct local cleanup in `LocalOnly` without HTTP call; client-side password verification for registered users (when password mode is used) before remote call; remote delete clearing `expo-secure-store`, SQLite, and user `MMKV` **only** after `200 OK` (preserving session and data intact on failure) in `apps/mobile/src/features/auth/store/use-auth-store.ts` (depends on T034, T039)
- [X] T041 [US4] Add *"Eliminar mi cuenta y datos"* flow to `apps/mobile/src/features/auth/components/AccountSettingsScreen.tsx` with differentiated confirmation (single irreversible dialog for anonymous/LocalOnly; password re-entry verified via non-persistent `probeSignInWithPassword` without logging passwords, or keyword `"ELIMINAR"` when password is unavailable, for registered users) and retry state on network/server failure (depends on T036, T040)

**Checkpoint**: Todas las historias US1–US4 están completas, integradas y verificables de forma independiente.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Verificación integral de gates estáticos, cobertura mínima (`CONST-QA-002`), migraciones SQL desde cero y pruebas Deno/pgTAP conforme a `quickstart.md`.

- [X] T042 [P] Expand unit tests for `useAuthStore` (sign-in conflict branches, invalid credentials copy, `signOut` cleanup, `LocalOnly` delete, remote delete failure preserving local data, and remote `200 OK` cleanup) in `apps/mobile/src/features/auth/__tests__/use-auth-store.test.ts` (depends on T040)
- [X] T043 Run static gates and coverage validation (`pnpm lint`, `pnpm typecheck`, `pnpm test:coverage`) confirming `>= 85%` in `@packride/shared-types` and `>= 70%` in mobile auth/sync stores & utilities with `retry: 0` (depends on T008, T013, T016, T023, T025, T027, T032, T042)
- [X] T044 Run database & Edge Function validation from `specs/002-anonymous-auth-local-sync/quickstart.md` (`supabase db reset`, `supabase test db`, and `deno test` for `supabase/functions/_shared/` and `supabase/functions/account-delete/`) (depends on T010, T014, T038)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: Sin dependencias — puede arrancar de inmediato.
- **Phase 2 (Foundational)**: Depende de Phase 1 — **BLOQUEA** todas las historias de usuario.
- **Phase 3 (US1 — P1 MVP)**: Depende de Phase 2.
- **Phase 4 (US2 — P1)**: Depende de Phase 2 y extiende `auth-service.ts`/`use-auth-store.ts` creados en US1.
- **Phase 5 (US3 — P2)**: Depende de Phase 2; `resolveLoginConflict` (`T031`–`T032`) puede desarrollarse en paralelo con US2, mientras que la integración en `use-auth-store.ts`/`AccountSettingsScreen.tsx` depende de US2.
- **Phase 6 (US4 — P2)**: La Edge Function y sus tests Deno (`T037`–`T038`) pueden desarrollarse en paralelo con US1–US3 una vez completada Phase 2 (`T007`, `T009`, `T012`). La integración cliente (`T039`–`T041`) depende de US3.
- **Phase 7 (Polish)**: Depende de la finalización de todas las fases anteriores.

### Parallel Opportunities

- **Setup**: `T002` y `T003` en paralelo tras/junto a `T001`.
- **Foundational**:
  - `T004`, `T005`, `T006` en paralelo (esquemas Zod en archivos separados).
  - `T011`, `T012`, `T015`, `T018` en paralelo (loggers, SecureStore, esquema SQLite).
  - `T008`, `T010`, `T013`, `T014`, `T016` en paralelo (tests de cada módulo).
- **Cross-Story**:
  - `T024`–`T025` (`backoff.ts`), `T031`–`T032` (`conflict-resolver.ts`) y `T037`–`T038` (`account-delete` Edge Function) pueden ejecutarse en paralelo al concluir Phase 2.

---

## Parallel Example: Foundational Phase

```text
Batch A (contratos compartidos en paralelo):
- T004: packages/shared-types/src/auth.ts
- T005: packages/shared-types/src/vehicle.ts
- T006: packages/shared-types/src/trip-log.ts

Batch B (infraestructura cliente/Edge independiente en paralelo):
- T011: apps/mobile/src/shared/safe-logger.ts
- T012: supabase/functions/_shared/safe-logger.ts
- T015: apps/mobile/src/features/auth/services/secure-storage.ts
- T018: apps/mobile/src/features/sync/db/sqlite-schema.ts
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Completar Phase 1 (Setup) + Phase 2 (Foundational).
2. Completar Phase 3 (US1 — Acceso inmediato online y offline `LocalOnly`).
3. **STOP and VALIDATE**: Verificar arranque directo a `P-01`, almacenamiento seguro en `expo-secure-store` y backfill de `owner_id` al recuperar red.

### Incremental Delivery

1. Setup + Foundational → contratos, RLS, `safeLogger`, SecureStore y SQLite listos.
2. US1 → entrada *Anonymous-First* y *Local-First* operativa (MVP).
3. US2 → vinculación opcional preservando `uid` + `SyncEngine` con `outbox` resiliente.
4. US3 → inicio de sesión con `ConflictResolutionModal` obligatorio + *Cerrar sesión*.
5. US4 → `account-delete` idempotente en servidor + anonimización RGPD + limpieza local segura.
6. Polish → gates estáticos, cobertura (`Vitest`), `pgTAP` y `Deno Test` en verde.

---

## Phase 8: Convergence

- [X] T045 Update `fetchRemoteSnapshot` in `apps/mobile/src/features/auth/services/auth-service.ts` to accept and query with the ephemeral `probeSignInWithPassword` session (so RLS authorizes reading the target account's `profiles`, `vehicles`, and `trip_logs` without mutating `expo-secure-store`), and update `useAuthStore.signIn` in `apps/mobile/src/features/auth/store/use-auth-store.ts` to surface `fetchRemoteSnapshot` failures instead of silently falling back to an empty remote snapshot per FR-008/FR-009/US3/AC1/US3/AC2/SC-003 (contradicts)
- [X] T046 Instantiate and wire `SyncEngine` in `apps/mobile/src/App.tsx` with a real Supabase transport for `outbox` events (`upsert`/`delete` for `profile`, `vehicle`, `trip_log`), passing `onResumeSync` and `onWarning`/`onPausedChange` (`setSyncStatus`) into `createAuthStore` so queued changes actually flush, retry with backoff, pause/resume on reconnect, and surface non-blocking warnings per FR-005/FR-010/FR-012/FR-013/US2/AC1/US2/AC4/SC-004 (partial)
- [X] T047 Guard the `Deno.serve(...)` entrypoint in `supabase/functions/account-delete/index.ts` with `if (import.meta.main)` so importing `handleAccountDelete` in `deno test` does not start a live HTTP server side effect per T037/T038/quickstart.md §3 (contradicts)
- [X] T048 Execute database and Edge Function validation (`supabase db reset`, `supabase test db`, and `deno test` for `supabase/functions/_shared/` and `supabase/functions/account-delete/`) once `supabase` and `deno` CLIs are available in the environment per T044/CONST-QA-001/CONST-QA-002 (partial)
- [X] T049 Tailor the account-deletion confirmation copy in `apps/mobile/src/features/auth/components/AccountSettingsScreen.tsx` when `status === "LocalOnly"` so it reflects local-only deletion with no cloud call per FR-015/Edge Cases (partial)

---

## Phase 9: Convergence

- [X] T050 Add `trip_logs_delete_own` RLS policy (`FOR DELETE TO authenticated USING ((select auth.uid()) = user_id)`) in `supabase/migrations/20261230010000_auth_profiles_local_sync.sql` and corresponding `pgTAP` test coverage in `supabase/tests/database/001_auth_profiles_rls.test.sql` so `keep_local` outbox `delete` events can actually remove remote-only `trip_logs` per FR-010/US3/AC5 (contradicts)
- [X] T051 Order vehicle `outbox` events emitted by `resolveLoginConflict` in `apps/mobile/src/features/auth/services/conflict-resolver.ts` so `delete` and `is_active: false` `upsert` events precede the `is_active: true` `upsert` event (avoiding `vehicles_one_active_per_owner_idx` `23505` conflicts on FIFO sync), and add an ordering assertion in `apps/mobile/src/features/auth/__tests__/conflict-resolver.test.ts` per FR-010/US3/AC4/US3/AC5 (partial)

## Phase 10: Convergence

- [X] T052 Ensure deterministic FIFO ordering for same-timestamp `outbox` batches by adding a `rowid ASC` tie-breaker in `LocalRepository.listOutboxEvents()` (`apps/mobile/src/features/sync/db/local-repository.ts`) and assigning monotonically increasing `created_at` timestamps in `resolveLoginConflict` (`apps/mobile/src/features/auth/services/conflict-resolver.ts`) so `delete` and `is_active: false` vehicle events are always processed before `is_active: true` upserts per FR-010/US3/AC4/US3/AC5 (partial)

## Phase 11: Convergence

- [X] T053 Expand unit tests in `apps/mobile/src/features/auth/__tests__/use-auth-store.test.ts` to cover `resolveConflict` (`restore_cloud`, `merge`, `keep_local`), `linkAccount` duplicate-email error handling, `signOut` offline fallback to `LocalOnly`, and `deleteAccount` (`password` and `keyword` modes) so `use-auth-store.ts` reaches `>= 70%` branch coverage per CONST-QA-002 (partial)
- [X] T054 Validate remote rows returned by `fetchRemoteSnapshot` in `apps/mobile/src/features/auth/services/auth-service.ts` with `ProfileDTOSchema`, `VehicleProfileDTOSchema`, and `TripLogDTOSchema` from `@packride/shared-types` instead of type assertions before passing them to `ConflictResolutionModal` per CONST-CTR-001 (partial)
