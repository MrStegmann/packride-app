# Phase 0 Research: Identidad Anónima y Persistencia Local-First

**Feature**: `002-anonymous-auth-local-sync`  
**Date**: 2026-12-30  
**Status**: Complete — todos los `[TBD]` y `[SUPUESTO]` técnicos resueltos para diseño.

---

## 1. Adaptador de sesión Supabase Auth sobre `expo-secure-store` (límite de tamaño)

- **Decision**: Implementar `secureStorageAdapter` en `apps/mobile/src/features/auth/services/secure-storage.ts` usando `expo-secure-store` (iOS Keychain / Android Keystore) con fragmentación (*chunking*) automática por bloques de `1800` bytes cuando el JSON serializado de sesión supere el límite nativo de `2048` bytes. `MMKV` queda restringido estrictamente a preferencias no sensibles de UI (`has_seen_onboarding`, `dismissed_sync_warning_ids`, etc.).
- **Rationale**:
  - Cumple `CONST-SEC-003` (JWT y *refresh tokens* nunca en `MMKV` ni `AsyncStorage`).
  - Evita fallos silenciosos o excepciones en Android Keystore/iOS Keychain cuando el JWT + `user` metadata supera `2048` bytes (caso frecuente con sesiones de Supabase Auth).
  - Configura `@supabase/supabase-js` con `detectSessionInUrl: false`, `autoRefreshToken: true` y `persistSession: true`.
- **Alternatives considered**:
  - *Guardar sesión en MMKV cifrado*: Rechazado por violar `CONST-SEC-003` (prohíbe explícitamente credenciales en `MMKV`).
  - *`expo-secure-store` sin chunking*: Rechazado por riesgo de fallo en producción cuando el objeto de sesión crece.

---

## 2. Esquema mínimo de backend en `FEAT-002` sin adelantar `FEAT-003`/`FEAT-011`

- **Decision**: Crear una migración dedicada `supabase/migrations/20261230010000_auth_profiles_local_sync.sql` que define únicamente:
  1. `public.profiles` (ref `auth.users(id) ON DELETE CASCADE`),
  2. `public.vehicles` (ref `public.profiles(id) ON DELETE CASCADE`, índice único parcial para `is_active = true` por `owner_id`, alineado con `GAP-05`),
  3. `public.trip_logs` mínimo (con `group_id UUID NULL` sin FK aún hacia `groups`, `user_id UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL`, `display_name TEXT`),
  4. `public.account_deletion_requests` (registro de idempotencia sin PII: solo `idempotency_key UUID PRIMARY KEY`, `completed_at TIMESTAMPTZ`, `expires_at TIMESTAMPTZ`).
  Además, habilitar `enable_anonymous_sign_ins = true` en `supabase/config.toml`.
- **Rationale**:
  - Permite validar de forma real en `supabase test db` y `Deno Test` la cascada de `profiles`/`vehicles` y la anonimización de `trip_logs` (`user_id = NULL, display_name = 'Usuario eliminado'`) sin inventar prematuramente las tablas `groups` / `group_members` (`FEAT-003`).
  - `account_deletion_requests` no almacena `uid`, `email` ni ninguna PII (cumple RGPD / `CONST-SEC-005`) y garantiza idempotencia real incluso si el usuario reintenta tras haberse borrado de `auth.users` (`CONST-CTR-003`).
- **Alternatives considered**:
  - *Crear también `groups`/`group_members` aquí*: Rechazado para evitar acoplar `FEAT-002` con el alcance de `FEAT-003`.
  - *No guardar tabla de idempotencia y depender solo de `auth.users`*: Rechazado porque un segundo intento de red con el mismo JWT recibiría `401` tras borrarse el usuario en el primer intento.

---

## 3. Política de contraseñas y vinculación de correo (`updateUser`)

- **Decision**: Usar la política estándar de Supabase Auth (`minimum_password_length = 6`, configurable en `supabase/config.toml`), validada en cliente con Zod antes de invocar `supabase.auth.updateUser({ email, password })`. En desarrollo/test local `enable_confirmations = false` para no bloquear el respaldo inicial `Local -> Nube`.
- **Rationale**:
  - Resuelve el `[SUPUESTO]` de `spec.md` manteniendo coste €0 y fricción mínima en el flujo de vinculación.
  - Preserva exactamente el mismo `uid` (`CONST-SEC-001`) y mantiene intactos los datos locales ante error de correo duplicado (`email_exists` / `422`).
- **Alternatives considered**:
  - *Exigir verificación de correo obligatoria antes de sincronizar*: Rechazado en v1 porque añade fricción al respaldo inicial y no está requerido por `spec.md`.
  - *Permitir OAuth social (Google/Apple)*: Prohibido explícitamente por `CONST-SEC-001`.

---

## 4. Persistencia local (`expo-sqlite`), `outbox` y `SyncEngine`

- **Decision**: Usar `expo-sqlite` en `apps/mobile` para las tablas locales `profiles_cache`, `vehicles`, `trip_logs` y `outbox`. Encapsular la lógica pura de:
  - cálculo de backoff exponencial con *jitter* (`2 s -> 4 s -> 8 s -> 16 s -> 32 s`, máx. `5` intentos),
  - clasificación de errores (`network`/`5xx` → reintentable; `4xx` como `403`/`422` → fallo inmediato sin bloquear cola),
  - fusión determinista (`mergeLocalAndRemote`),
  - transición de estados de `useAuthStore`
  en módulos TypeScript puros testeables con `Vitest` (sin runtime nativo obligatorio).
- **Rationale**:
  - Cumple `CONST-ARCH-003` (persistencia *Local-First* offline con `owner_id = NULL` en `LocalOnly`).
  - Cumple `CONST-QA-002` permitiendo cobertura `>= 70%` en utilidades y stores con `retry: 0` en CI Linux (€0).
  - La variación aleatoria (*jitter* acotado `±20%`, configurable/inyectable en tests) evita tormentas de reintentos al recuperar cobertura en grupo.
- **Alternatives considered**:
  - *Guardar `vehicles`/`outbox` en `MMKV`*: Rechazado porque `ADR-004` y `CONST-SEC-003` reservan `MMKV` a preferencias de UI; SQLite soporta transacciones atómicas, consultas y orden FIFO en `outbox`.
  - *Librería de sync pesada externa (CRDT/PowerSync)*: Descartada por ADR-004 y complejidad innecesaria frente a LWW + `outbox`.

---

## 5. Estrategia determinista de resolución de conflictos en *Log In*

- **Decision**: Implementar `resolveLoginConflict(local, remote, choice)` como función pura con las 3 ramas definidas en `spec.md`:
  - `restore_cloud`: reemplaza SQLite local (`vehicles`, `trip_logs`) por la instantánea remota.
  - `merge`: `vehicles` con mismo `id` resueltos por `updated_at` UTC (empate favorece remoto); vehículos distintos conservados ambos; `trip_logs` unidos sin duplicados por `id` (si coincide `id`, prevalece `updated_at` UTC más reciente); `is_active = true` asignado únicamente al vehículo con `updated_at` UTC más reciente (empate determinista por `id`).
  - `keep_local`: conserva SQLite local y encola en `outbox` el reemplazo hacia la nube (upsert de locales y eliminación remota de ids exclusivamente remotos si existen).
- **Rationale**:
  - Resuelve el `[TBD]` de fusión de `docs/features/02-identidad-anonima-y-persistencia-local-first-feature.md` de forma 100% alineada con la clarificación de `spec.md`.
  - Garantiza la invariante `GAP-05` (exactamente 1 vehículo `is_active = true` en v1).
- **Alternatives considered**:
  - *Fusión a nivel de campo*: Rechazada por ambigüedad cuando un usuario cambia de modelo de moto en otro dispositivo y porque `spec.md` fijó LWW por entidad.

---

## 6. Eliminación de cuenta (`POST /functions/v1/account-delete`) e idempotencia

- **Decision**: Edge Function `supabase/functions/account-delete/index.ts` en Deno:
  1. Exige cabecera `Authorization: Bearer <jwt>` y acepta cabecera opcional `Idempotency-Key` (UUID v4 validada con Zod).
  2. Si `Idempotency-Key` ya existe en `account_deletion_requests`, responde `200 OK` con `{ deleted: true, already_deleted: true, anonymized_trip_logs: 0 }` sin error (sin depender de que el usuario siga existiendo en `auth.users`).
  3. Valida el JWT del usuario con cliente anon/user. Si falla, responde `401 UNAUTHORIZED`.
  4. Con `SUPABASE_SERVICE_ROLE_KEY` (solo servidor, `CONST-SEC-003`):
     - Anonimiza `public.trip_logs` (`user_id = NULL`, `display_name = 'Usuario eliminado'`) donde `user_id = uid`.
     - Elimina `public.vehicles` y `public.profiles` del `uid` (o deja que `ON DELETE CASCADE` los borre tras `deleteUser`).
     - Elimina el usuario en Auth vía `admin.deleteUser(uid)` (si retorna usuario no encontrado, trata como ya eliminado de forma idempotente).
     - Inserta `idempotency_key` (si se envió) en `account_deletion_requests` con `expires_at = now() + interval '24 hours'`.
  5. Devuelve `200 OK` con `{ deleted: true, already_deleted: boolean, anonymized_trip_logs: number, completed_at: IsoUtcTimestamp }`.
  6. El cliente limpia `expo-secure-store`, SQLite y preferencias de usuario en `MMKV` **únicamente** al recibir `200 OK` (o directamente en local si está en estado `LocalOnly`).
- **Rationale**:
  - Cumple `CONST-CTR-002`, `CONST-CTR-003`, `CONST-SEC-003`, `CONST-SEC-004` y `CONST-SEC-005`.
  - Protege ante doble toque y pérdida de respuesta de red sin dejar datos huérfanos ni limpiezas locales prematuras.
- **Alternatives considered**:
  - *Borrar desde el cliente con `supabase.auth.rpc`*: Rechazado porque `auth.users` solo puede eliminarse desde servidor con `service_role` y requiere anonimización previa coordinada.

---

## 7. Prevención de fugas de PII/secretos en logs (`CONST-SEC-004`)

- **Decision**: Crear `safeLog` en cliente (`apps/mobile/src/shared/safe-logger.ts`) y en servidor (`supabase/functions/_shared/safe-logger.ts`) que redacta recursivamente cualquier propiedad sensible (`authorization`, `access_token`, `refresh_token`, `token`, `jwt`, `password`, `email`, `apikey`, `cookie`) reemplazándola por `"[REDACTED]"`.
- **Rationale**:
  - Verificable con tests unitarios deterministas en Vitest y Deno Test (`SC-006`).
- **Alternatives considered**:
  - *Solo revisión manual en PR*: Insuficiente frente al gate objetivo de `CONST-SEC-004`.
