# Data Model: Identidad Anónima y Persistencia Local-First

**Feature**: `002-anonymous-auth-local-sync`  
**Date**: 2026-12-30  
**Packages**: `@packride/shared-types`, `apps/mobile`, `supabase/migrations/`

---

## 1. Esquemas Compartidos (`@packride/shared-types`)

### 1.1. `AuthState` (Máquina de estados de sesión cliente)

| Estado | Descripción | Almacenamiento remoto |
| :--- | :--- | :--- |
| `Init` | Arrancando app y leyendo sesión en `expo-secure-store` | No verificado aún |
| `LocalOnly` | Primer arranque offline sin `uid` remoto | Ninguno (`owner_id = NULL` en SQLite) |
| `AnonReady` / `Anonymous` | Sesión anónima activa en Supabase Auth | JWT en `expo-secure-store` |
| `Linking` | Ejecutando `updateUser({ email, password })` | JWT anónimo vigente |
| `Registered` | Cuenta vinculada a `email + password` | JWT registrado + sync LWW |
| `Restoring` | Descargando respaldo en nube (dispositivo vacío) | JWT registrado |
| `ConflictResolutionModal` | Pausa obligatoria en *Log In* con datos locales previos | Sin mutar SQLite ni nube aún |
| `Deleting` | Ejecutando `account-delete` (o limpieza `LocalOnly`) | Sin limpiar local hasta `200 OK` |
| `Deleted` | Estado transitorio tras limpieza confirmada → vuelve a `Anonymous` o `LocalOnly` | Nueva sesión limpia |

### 1.2. `ProfileDTO`

| Campo | Tipo | Obligatorio | Restricciones | Notas |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `UuidV4` | Sí | Ref `auth.users.id` | Igual a `uid` de Supabase Auth |
| `display_name` | `string \| null` | No | `max 80 chars` | Alias visible opcional |
| `is_anonymous` | `boolean` | Sí | Default `true` | `false` tras `updateUser` |
| `updated_at` | `IsoUtcTimestamp` | Sí | ISO-8601 UTC | Para sincronización LWW |
| `created_at` | `IsoUtcTimestamp` | Sí | ISO-8601 UTC | Marca de creación |

### 1.3. `VehicleProfileDTO` (alineado con `contratos_de_datos_y_api_packride_v1.md §2.2`)

| Campo | Tipo | Obligatorio | Restricciones | Notas |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `UuidV4` | Sí | Generado en cliente | Offline-safe |
| `owner_id` | `UuidV4 \| null` | Sí | Nullable en `LocalOnly` | Se asigna al obtener `uid` |
| `is_active` | `boolean` | Sí | Default `true` | Máx. 1 activo por usuario (`GAP-05`) |
| `source` | `'catalog' \| 'manual'` | Sí | Enum | Origen de la ficha |
| `model_name` | `string` | Sí | `min 1 char` | Ej. `"Yamaha MT-07"` |
| `fuel_type` | `FuelType` | Sí | Enum `@packride/shared-types` | `gasolina_95 \| gasolina_98 \| diesel \| electrico` |
| `tank_capacity_l` | `number` | Sí | `> 0` | Capacidad en litros |
| `avg_consumption_l_100km` | `number` | Sí | `> 0` | Consumo medio |
| `initial_fuel_pct` | `number` | Sí | `0 <= x <= 100` | Nivel inicial (%) |
| `updated_at` | `IsoUtcTimestamp` | Sí | ISO-8601 UTC | Criterio LWW |

### 1.4. `TripLogDTO` (vista mínima para `FEAT-002` — merge y anonimización)

| Campo | Tipo | Obligatorio | Restricciones | Notas |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `UuidV4` | Sí | UUID v4 | Clave de unión sin duplicados |
| `group_id` | `UuidV4 \| null` | No | Nullable en log local o pre-`FEAT-003` | FK hacia `groups` se añadirá en `FEAT-003`/`FEAT-011` |
| `user_id` | `UuidV4 \| null` | No | `NULL` tras `account-delete` | Anonimización RGPD |
| `display_name` | `string` | Sí | `'Usuario eliminado'` tras borrado | Nombre histórico mostrado |
| `title` | `string \| null` | No | `max 120 chars` | Resumen legible del viaje |
| `summary` | `Record<string, unknown>` | Sí | Default `{}` | Datos agregados del viaje |
| `completed_at` | `IsoUtcTimestamp` | Sí | ISO-8601 UTC | Fecha de cierre del viaje |
| `updated_at` | `IsoUtcTimestamp` | Sí | ISO-8601 UTC | Criterio LWW en merge |

### 1.5. `OutboxEventDTO` (solo cliente SQLite)

| Campo | Tipo | Obligatorio | Restricciones | Notas |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `UuidV4` | Sí | PK | Identificador único del evento |
| `entity_type` | `'profile' \| 'vehicle' \| 'trip_log'` | Sí | Enum | Entidad afectada |
| `entity_id` | `UuidV4` | Sí | UUID v4 | ID de la fila local |
| `operation` | `'upsert' \| 'delete'` | Sí | Enum | Operación remota |
| `payload` | `Record<string, unknown>` | Sí | JSON serializado | Sin tokens ni credenciales |
| `status` | `'pending' \| 'retrying' \| 'paused' \| 'failed'` | Sí | Enum | Estado del evento |
| `attempts` | `number` | Sí | `0..5` | Máximo 5 intentos reintentables |
| `next_retry_at` | `IsoUtcTimestamp \| null` | No | ISO-8601 UTC | Calculado por backoff + *jitter* |
| `last_error_code` | `string \| null` | No | Sin PII | Código HTTP / código de error normalizado |
| `created_at` | `IsoUtcTimestamp` | Sí | ISO-8601 UTC | Orden FIFO |
| `updated_at` | `IsoUtcTimestamp` | Sí | ISO-8601 UTC | Última actualización |

### 1.6. `AccountDeleteResponseDTO`

| Campo | Tipo | Obligatorio | Restricciones | Notas |
| :--- | :--- | :---: | :--- | :--- |
| `deleted` | `true` | Sí | Literal `true` | Confirmación de borrado |
| `already_deleted` | `boolean` | Sí | Default `false` | `true` en reintento idempotente |
| `anonymized_trip_logs` | `number` | Sí | Int `>= 0` | Filas anonimizadas en `trip_logs` |
| `completed_at` | `IsoUtcTimestamp` | Sí | ISO-8601 UTC | Marca de finalización |

---

## 2. Tablas Remotas PostgreSQL (`supabase/migrations/20261230010000_auth_profiles_local_sync.sql`)

### 2.1. `public.profiles`
- `id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE`
- `display_name text CHECK (char_length(display_name) <= 80)`
- `is_anonymous boolean NOT NULL DEFAULT true`
- `created_at timestamptz NOT NULL DEFAULT now()`
- `updated_at timestamptz NOT NULL DEFAULT now()`
- **RLS activa**: `SELECT`, `INSERT`, `UPDATE`, `DELETE` permitidos solo si `(select auth.uid()) = id`.
- **Trigger de creación automática**: `AFTER INSERT ON auth.users` ejecuta `public.handle_new_auth_user()` (`SECURITY DEFINER`, `search_path = ''`), insertando `(id, is_anonymous)` en `public.profiles` con `ON CONFLICT (id) DO NOTHING` para garantizar la FK de `public.vehicles.owner_id`.

### 2.2. `public.vehicles`
- `id uuid PRIMARY KEY`
- `owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE`
- `is_active boolean NOT NULL DEFAULT true`
- `source text NOT NULL CHECK (source IN ('catalog', 'manual'))`
- `model_name text NOT NULL CHECK (char_length(model_name) >= 1)`
- `fuel_type text NOT NULL CHECK (fuel_type IN ('gasolina_95', 'gasolina_98', 'diesel', 'electrico'))`
- `tank_capacity_l numeric NOT NULL CHECK (tank_capacity_l > 0)`
- `avg_consumption_l_100km numeric NOT NULL CHECK (avg_consumption_l_100km > 0)`
- `initial_fuel_pct numeric NOT NULL CHECK (initial_fuel_pct >= 0 AND initial_fuel_pct <= 100)`
- `updated_at timestamptz NOT NULL DEFAULT now()`
- **Índice único parcial**: `vehicles_one_active_per_owner_idx ON public.vehicles (owner_id) WHERE is_active = true`.
- **RLS activa**: `SELECT`, `INSERT`, `UPDATE`, `DELETE` permitidos solo si `(select auth.uid()) = owner_id`.

### 2.3. `public.trip_logs`
- `id uuid PRIMARY KEY`
- `group_id uuid NULL` *(FK a `groups` se añadirá en `FEAT-003`/`FEAT-011`)*
- `user_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL`
- `display_name text NOT NULL DEFAULT ''`
- `title text CHECK (title IS NULL OR char_length(title) <= 120)`
- `summary jsonb NOT NULL DEFAULT '{}'::jsonb`
- `completed_at timestamptz NOT NULL DEFAULT now()`
- `updated_at timestamptz NOT NULL DEFAULT now()`
- **Índice**: `trip_logs_user_id_idx ON public.trip_logs (user_id) WHERE user_id IS NOT NULL`.
- **RLS activa**: `SELECT`, `INSERT`, `UPDATE` permitidos solo si `(select auth.uid()) = user_id` (en `FEAT-002`; la lectura grupal se ampliará por política RLS en `FEAT-003`/`FEAT-011`).

### 2.4. `public.account_deletion_requests` (solo `service_role`, sin PII)
- `idempotency_key uuid PRIMARY KEY`
- `completed_at timestamptz NOT NULL DEFAULT now()`
- `expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours')`
- **RLS activa** sin políticas para `anon`/`authenticated` (acceso exclusivo de Edge Function vía `service_role`).

---

## 3. Transiciones de Estado y Reglas de Validación

1. **`LocalOnly` → `AnonReady`**: al recuperar conectividad, `signInAnonymously()` obtiene `uid`; una transacción SQLite actualiza `owner_id = uid` en `vehicles` y `trip_logs` donde `owner_id IS NULL` / `user_id IS NULL` (solo filas personales locales) sin duplicar ni sobrescribir.
2. **`AnonReady` → `Linking` → `Registered`**: `updateUser({ email, password })` conserva exactamente el mismo `uid`. Actualiza `profiles.is_anonymous = false` y encola respaldo inicial `Local -> Nube` en `outbox`.
3. **`Anonymous` / `Registered` → `ConflictResolutionModal`**: si existen filas locales (`vehicles` o `trip_logs`) al hacer *Log In*, la app bloquea cualquier escritura y exige una de 4 acciones: `restore_cloud`, `merge`, `keep_local` o `cancel`.
4. **`outbox` retry lifecycle**:
   - `pending` → intento 1..5 ante error de red / `5xx`: `retrying` con delay `2s, 4s, 8s, 16s, 32s` (±20% *jitter*).
   - Al fallar el intento `5`: `paused` (reanudado automáticamente en `NetInfo` conectado o al reabrir app, reseteando ventana de reintento).
   - Ante `4xx` no reintentable (ej. `403`, `422`): `failed` inmediato sin bloquear el resto de la cola, disparando aviso discreto no bloqueante.
   - En éxito `2xx`: elimina el evento de `outbox`.
5. **Eliminación de cuenta**:
   - `LocalOnly`: limpia SQLite + `MMKV` usuario sin llamada HTTP.
   - Remoto: `POST /functions/v1/account-delete` → solo al recibir `200 OK` limpia `expo-secure-store`, SQLite y `MMKV` usuario → reinicia en `AnonReady` (o `LocalOnly` si pierde red justo después).
