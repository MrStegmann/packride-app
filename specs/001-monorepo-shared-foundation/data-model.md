# Data Model — FEAT-001: Monorepo y Fundación Compartida

**Feature Branch**: `001-monorepo-shared-foundation`  
**Date**: 2026-12-30  
**Scope**: Entidades contractuales base, convenciones globales, catálogo de errores, enums de dominio y migración SQL inicial de extensiones (sin tablas de negocio; las tablas funcionales se añaden en `FEAT-002+`).

---

## 1. Convenciones Globales Obligatorias (`@packride/shared-types`)

| Entidad / Valor | Regla / Formato | Esquema Zod | Validación de rechazo |
| :--- | :--- | :--- | :--- |
| **`UuidV4`** | String en formato UUID versión 4 (RFC 4122). | `UuidV4Schema` (`z.string().uuid()` + regex versión `4` / variante `[89ab]`) | Rechaza UUID v1/v3/v5, strings vacíos, no-UUID y `null`/`undefined`. |
| **`IsoUtcTimestamp`** | String ISO-8601 en zona UTC (`Z` o `+00:00`, con o sin milisegundos). | `IsoUtcTimestampSchema` (`z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|\+00:00)$/).refine((v) => !Number.isNaN(Date.parse(v)))`) | Rechaza fechas locales sin `Z`/`+00:00`, offsets distintos de UTC (p. ej. `+02:00`), timestamps numéricos o fechas de calendario inválidas (p. ej. `2026-02-30T12:00:00Z`). |
| **`ErrorEnvelope`** | Objeto raíz `{ error: { code, message, details } }`. | `ErrorResponseSchema` | Rechaza códigos fuera del catálogo, `message` vacío, ausencia de `error` o propiedades faltantes/inválidas. |

---

## 2. Catálogo de Errores Normalizado (`ERROR_HTTP_STATUS` y `ErrorCode`)

Estructura exacta de respuesta de error para todas las Edge Functions (`CONST-CTR-002`):

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Payload inválido.",
    "details": {}
  }
}
```

| `ErrorCode` | HTTP Status Canónico | Uso / Regla de dominio |
| :--- | :---: | :--- |
| `UNAUTHORIZED` | `401` | Falta JWT o token inválido / expirado. |
| `FORBIDDEN_NOT_LEADER` | `403` | `member` o `copilot` intenta editar ruta o finalizar viaje. |
| `FORBIDDEN_COPILOT_VOTE` | `403` | Copiloto envía petición a `stop-votes`. |
| `LEADER_CHANGE_BLOCKED_DRIVING` | `409` | Intento de reasignar `leader_id` o `role` con `IS_DRIVING = true`. |
| `PROPOSAL_ALREADY_CLOSED` | `409` | Voto recibido tras cierre por quórum, árbitro o *timeout* (`10 s`). |
| `INVALID_ROUTE_TRANSITION` | `409` | Transición de `trip_status` no permitida (p. ej. `completed` → `driving`). |
| `VALIDATION_ERROR` | `422` | Fallo de validación Zod en campos o rangos de entrada/salida. |
| `GEO_OUT_OF_COVERAGE` | `422` | Consulta de precios de combustible fuera de España. |
| `UPSTREAM_ROUTING_ERROR` | `502` | Fallo simultáneo de Valhalla y fallback OSRM. |
| `UPSTREAM_TIMEOUT` | `504` | Timeout en Photon / OSM / API Ministerio. |

### Reglas de validación de `ErrorEnvelope`
- `error.code`: DEBE pertenecer a `ErrorCodeSchema` (enum exacto de los 10 códigos).
- `error.message`: string no vacío (`min(1)`).
- `error.details`: `z.record(z.string(), z.unknown()).default({})` (opcional en construcción vía helper, siempre presente en objeto validado).
- Mapeo determinista `getErrorHttpStatus(code: ErrorCode): ErrorHttpStatus` devuelve únicamente uno de los códigos HTTP canónicos (`401 | 403 | 409 | 422 | 502 | 504`).

---

## 3. Enums Compartidos y Paleta Base (`@packride/shared-types`)

Todos los enums derivan de `docs/contratos_de_datos_y_api_packride_v1.md §2.1`:

| Símbolo / Enum | Valores exactos permitidos | Notas |
| :--- | :--- | :--- |
| **`PoiCategory`** | `'fuel'`, `'rest_area'`, `'lodging'`, `'restaurant'`, `'tourism'` | Categorías de POI soportadas en v1. |
| **`MemberRole`** | `'leader'`, `'member'` | Roles de grupo en Lobby/ruta. |
| **`ClaimStatus`** | `'unclaimed'`, `'claimed'` | Estado de reclamación de plaza en `group_members`. |
| **`FuelType`** | `'gasolina_95'`, `'gasolina_98'`, `'diesel'`, `'electrico'` | Enum cerrado alineado con API Ministerio ES (`GAP-02`). |
| **`MARKER_COLOR_PALETTE`** | `color_1: '#E53935'`, `color_2: '#1E88E5'`, `color_3: '#43A047'`, `color_4: '#FB8C00'`, `color_5: '#8E24AA'`, `color_6: '#00ACC1'`, `color_7: '#FDD835'`, `color_8: '#D81B60'`, `color_9: '#546E7A'` | Paleta cerrada de 9 colores hex de alto contraste (`GAP-01`). Exporta `MarkerColorId` (`color_1`..`color_9`) y `MarkerColorHex` (los 9 valores hex) con sus esquemas Zod. |
| **`Top3Layout`** | `'separated'`, `'unified'` | Modo de visualización del widget Top 3. |
| **`TripStatus`** | `'planning'`, `'driving'`, `'completed'` | Estados del ciclo de vida del viaje. |
| **`ProposalStatus`** | `'pending'`, `'approved'`, `'rejected'`, `'expired_approved'`, `'expired_rejected'` | Estados de `stop_proposals`. |
| **`VoteValue`** | `'yes'`, `'no'` | Valores de voto en `stop_votes`. |
| **`VoiceIntent`** | `'PROPOSE_FUEL'`, `'PROPOSE_REST'`, `'PROPOSE_RESTAURANT'`, `'VOTE_YES'`, `'VOTE_NO'`, `'SNOOZE_REMINDER'`, `'QUERY_FUEL_AUTONOMY'`, `'QUERY_LEADER_DISTANCE'`, `'QUERY_ETA'` | Intenciones deterministas de voz (`@packride/voice-intents`). |

---

## 4. Esqueletos de Paquetes Compartidos (`packages/*`)

| Paquete | Nombre npm | Rol en `FEAT-001` | Estado en `FEAT-002+` |
| :--- | :--- | :--- | :--- |
| `packages/shared-types` | `@packride/shared-types` | Implementación completa de convenciones globales, catálogo de 10 errores, 10 enums/paleta y helper de construcción de error. Cobertura bloqueante `≥ 85%`. | Recibe DTOs de negocio por *feature* (`VehicleProfileDTO`, `GroupRouteDTO`, etc.). |
| `packages/geo-core` | `@packride/geo-core` | Esqueleto compilable vacío (exportación raíz mínima de versión/identidad y test de humo). | Recibe proyección lineal `s`, *culling*, anti-desvío y *dead reckoning*. |
| `packages/voice-intents` | `@packride/voice-intents` | Esqueleto compilable vacío (exportación raíz mínima y test de humo). | Recibe parser offline determinista `< 100 ms`. |
| `packages/vehicle-catalog` | `@packride/vehicle-catalog` | Esqueleto compilable vacío (exportación raíz mínima y test de humo). | Recibe catálogo JSON embebido de motocicletas. |

---

## 5. Modelo de Base de Datos en `FEAT-001` (`supabase/`)

En `FEAT-001` **no se crean tablas de negocio**. Únicamente se provisionan las extensiones base en el esquema `extensions`:

| Artefacto | Propósito | Verificación |
| :--- | :--- | :--- |
| `supabase/migrations/20261230000000_init_extensions.sql` | Habilita de forma idempotente `postgis` y `pgcrypto` en esquema `extensions`. | `supabase db reset` limpio desde cero en entorno local efímero. |
| `supabase/tests/database/000_init_extensions.test.sql` | Prueba `pgTAP` de humo verificando que `postgis` está instalado y `postgis_version()` responde sin errores. | `supabase test db` en CI. |

---

## 6. Fixtures Sintéticos de Prueba

- Todos los *fixtures* de validación contractual de `FEAT-001` usan exclusivamente:
  - UUID v4 sintéticos (p. ej. `550e8400-e29b-41d4-a716-446655440000`).
  - Timestamps UTC sintéticos (p. ej. `2026-12-30T12:00:00Z`).
  - Si se incluyen ejemplos de coordenadas en documentación/tests de humo, ubicadas sintéticamente en España (p. ej. corredor Fuengirola ↔ Málaga), sin datos personales, correos reales ni tokens reales.
