# Contract: Auth & Account Delete API

**Feature**: `002-anonymous-auth-local-sync`  
**Normativa**: `CONST-CTR-001`, `CONST-CTR-002`, `CONST-CTR-003`, `CONST-SEC-001`, `CONST-SEC-003`, `CONST-SEC-004`, `CONST-SEC-005`

---

## 1. Operaciones de Supabase Auth (Cliente ↔ Auth)

| Operación | Método SDK | Auth requerida | Comportamiento garantizado |
| :--- | :--- | :--- | :--- |
| Arranque anónimo | `supabase.auth.signInAnonymously()` | Ninguna | Ejecutado en background; JWT/refresh guardados exclusivamente en `expo-secure-store`. Si no hay red → estado `LocalOnly`. |
| Vincular cuenta | `supabase.auth.updateUser({ email, password })` | JWT anónimo | Preserva exactamente el mismo `uid`. Correo duplicado → mantiene sesión anónima y muestra error inline recuperable. |
| Iniciar sesión | `supabase.auth.signInWithPassword({ email, password })` | Ninguna | Error de credenciales → conserva SQLite intacto y muestra exactamente: *"Correo o contraseña incorrectos. Verifica tus datos e inténtalo de nuevo."* |
| Cerrar sesión | `supabase.auth.signOut()` | JWT registrado | Conserva respaldo en nube intacto; limpia `expo-secure-store`, SQLite personal y preferencias de usuario en `MMKV`; inicia nueva sesión anónima limpia (o `LocalOnly` offline). |

**Prohibido en v1**: proveedores OAuth sociales (Google, Apple, Facebook) y SMS/OTP.

---

## 2. Edge Function `POST /functions/v1/account-delete`

### Request

- **Method**: `POST`
- **Path**: `/functions/v1/account-delete`
- **Headers**:
  - `Authorization: Bearer <jwt>` *(obligatorio)*
  - `Idempotency-Key: <uuid-v4>` *(obligatorio en llamadas del cliente; validado con `UuidV4Schema`. Generado una vez por intento de borrado y reutilizado en reintentos de red)*
  - `Content-Type: application/json`
- **Body**: `{}` (o vacío; validado como objeto opcional vacío).

### Success Response (`200 OK`)

```json
{
  "deleted": true,
  "already_deleted": false,
  "anonymized_trip_logs": 3,
  "completed_at": "2026-12-30T14:30:00.000Z"
}
```

Validado con `AccountDeleteResponseSchema` de `@packride/shared-types`.

- En primer borrado: `already_deleted: false`, elimina `auth.users` (cascada sobre `profiles` y `vehicles`) y anonimiza `trip_logs` (`user_id = NULL`, `display_name = 'Usuario eliminado'`).
- En reintento duplicado con la misma `Idempotency-Key` (registrada en `account_deletion_requests`): `200 OK` con `already_deleted: true`, `anonymized_trip_logs: 0`, sin error.

### Error Responses (formato normalizado `ErrorResponseSchema`)

| HTTP | `error.code` | Causa |
| :---: | :--- | :--- |
| `401` | `UNAUTHORIZED` | Falta cabecera `Authorization`, JWT inválido o expirado (cuando no existe `Idempotency-Key` previamente completada). |
| `422` | `VALIDATION_ERROR` | `Idempotency-Key` presente pero no es UUID v4 válido, o body inválido. |
| `500` *(interno)* | *(red)* | En cliente: conservar sesión y datos locales intactos y permitir reintentar. |

### Garantías de seguridad

- `SUPABASE_SERVICE_ROLE_KEY` se lee únicamente del entorno de la Edge Function (`CONST-SEC-003`).
- Prohibido registrar JWT, *refresh tokens*, cabecera `Authorization`, contraseñas o emails en logs (`CONST-SEC-004`).
- `account_deletion_requests` no almacena `uid`, email ni ninguna PII.
