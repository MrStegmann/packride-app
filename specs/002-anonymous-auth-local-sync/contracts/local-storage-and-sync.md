# Contract: Almacenamiento Local, `SyncEngine` y Resolución de Conflictos

**Feature**: `002-anonymous-auth-local-sync`  
**Normativa**: `CONST-ARCH-002`, `CONST-ARCH-003`, `CONST-SEC-003`, `CONST-QA-002`

---

## 1. Separación de almacenamiento en `apps/mobile`

| Almacén | Contenido permitido | Contenido PROHIBIDO |
| :--- | :--- | :--- |
| `expo-secure-store` (Keychain / Keystore) | JWT (`access_token`), `refresh_token`, metadatos mínimos de sesión (con chunking `< 1800` bytes) | Preferencias de UI masivas, tablas de dominio |
| `expo-sqlite` | `profiles_cache`, `vehicles`, `trip_logs`, `outbox` | Contraseñas en claro, tokens JWT |
| `react-native-mmkv` | Preferencias no sensibles de UI (`has_completed_onboarding`, avisos descartados, flags de vista) | JWT, `refresh_token`, emails, contraseñas, PII |

---

## 2. Contrato de `SyncEngine` (`outbox`)

- **Política de backoff** (errores de red o HTTP `5xx`):
  - Base en segundos: `[2, 4, 8, 16, 32]` (máximo `5` intentos por evento).
  - *Jitter*: variación acotada `±20%` (`delay * (0.8 + random() * 0.4)`).
  - Al fallar el intento `5`: transición a `status = 'paused'`. Se reanuda automáticamente al detectar conectividad (`NetInfo`) o al reabrir la app.
- **Errores no reintentables** (HTTP `4xx`, p. ej. `403`, `422`):
  - Detiene reintentos de inmediato (`status = 'failed'`).
  - No bloquea el procesamiento de otros eventos `pending`/`retrying` en la cola.
  - Emite aviso discreto no bloqueante con código de error sanitizado (sin PII).
- **Resolución concurrente diaria (usuarios registrados)**:
  - *Last-Write-Wins (LWW)* por `updated_at` (ISO-8601 UTC).

---

## 3. Contrato de `resolveLoginConflict(local, remote, choice)`

| `choice` | `vehicles` | `trip_logs` | `is_active` | Efecto en nube (`outbox`) |
| :--- | :--- | :--- | :--- | :--- |
| `restore_cloud` | Reemplaza por `remote.vehicles` | Reemplaza por `remote.trip_logs` | Conserva activo de `remote` (o más reciente si falta) | Ninguno |
| `merge` | LWW por `id` (`updated_at` UTC); conserva distintos | Unión sin duplicados por `id` (LWW si coincide `id`) | Exactamente 1: vehículo con `updated_at` UTC más reciente | Encola respaldo de resultado fusionado |
| `keep_local` | Conserva `local.vehicles` | Conserva `local.trip_logs` | Conserva activo local | Encola `upsert` de todos los registros locales y `delete` de los `vehicles`/`trip_logs` presentes solo en `remote` |
| `cancel` | Sin cambios | Sin cambios | Sin cambios | Ninguno (conserva sesión previa en `expo-secure-store`; el login previo se realiza en un cliente efímero sin persistencia o restaurando los tokens previos si se cancela) |

---

## 4. Contrato de `useAuthStore` (Zustand)

- **Estado observable**: `status`, `userId`, `email` (solo en memoria UI, nunca logueado), `isAnonymous`, `conflictSnapshot`, `lastSyncWarning`, `isSyncPaused`, `expiredGroupNotice`.
- **Acciones**: `bootstrap()`, `handleConnectivityChange(isOnline)`, `linkAccount(email, password)`, `signIn(email, password)`, `resolveConflict(choice)`, `signOut()`, `deleteAccount(confirmation)`.
- **Regla**: `signOut()` solo visible/habilitado para usuarios registrados; `deleteAccount` exige confirmación irreversible única (anónimo) o reingreso de contraseña / palabra clave `"ELIMINAR"` (registrado).
