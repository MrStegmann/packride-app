# Interface Contracts: Consenso de Paradas y Votación Atómica

**Feature**: `008-stop-consensus-voting`  
**Date**: 2027-01-02  
**Error Envelope (`CONST-CTR-002`)**: `{ "error": { "code": ErrorCode, "message": string, "details": Record<string, unknown> } }`

---

## 1. `POST /functions/v1/stop-proposals`

**Auth**: `Authorization: Bearer <JWT>` (miembro `claimed` del grupo; Copiloto **permitido**).  
**Rate Limit**: `3 req/min` por `uid` para creación de propuestas (`429 RATE_LIMITED` + cabecera `Retry-After`).

### 1.1 Crear propuesta (default)

**Headers**:
- `Authorization: Bearer <jwt>`
- `Idempotency-Key: <UUID v4>` *(obligatoria)*
- `Content-Type: application/json`

**Request Body** (`CreateStopProposalRequestSchema`):
```json
{
  "group_id": "660e8400-e29b-41d4-a716-446655440001",
  "route_id": "550e8400-e29b-41d4-a716-446655440000",
  "category": "fuel",
  "poi_id": "osm:node/123456789",
  "lat": 36.6012,
  "lng": -4.5311,
  "label": "Repsol KM 18",
  "exit_s_m": 14500,
  "detour_distance_m": 420,
  "detour_duration_sec": 65
}
```

**Success Responses**:
- `201 Created` (nueva propuesta): `{ "proposal": StopProposalDTO, "replayed": false }`
- `200 OK` (misma `Idempotency-Key` del mismo usuario y ruta): `{ "proposal": StopProposalDTO, "replayed": true }`

**Error Responses**:
| Status | Code | Cause |
| :---: | :--- | :--- |
| `401` | `UNAUTHORIZED` | JWT ausente o inválido |
| `403` | `FORBIDDEN_NOT_LEADER` | Usuario no es miembro `claimed` del grupo |
| `409` | `INVALID_ROUTE_TRANSITION` | Ya existe propuesta `pending` en la ruta, enfriamiento de `60 s` activo para `(route_id, poi_id)` o ruta no activa (`completed`) |
| `422` | `VALIDATION_ERROR` | Payload inválido, `Idempotency-Key` ausente/no UUID v4, grupo sin votantes elegibles o colisión de clave entre usuarios distintos |
| `429` | `RATE_LIMITED` | Superado límite de `3 req/min` por `uid` |

**Side Effects**:
- Programa `EdgeRuntime.waitUntil(...)` para disparar `resolve_expired_stop_proposal(proposal.id)` al cumplirse `expires_at` (`10 s`).
- Emite cambio Realtime Postgres Changes en `public.stop_proposals`.

### 1.2 Acción `resolve_expired` (nudge idempotente opcional)

**Auth**: JWT obligatorio; el usuario debe ser miembro `claimed` del grupo de la propuesta (`401 UNAUTHORIZED`, `403 FORBIDDEN_NOT_LEADER` si no pertenece). No consume el límite de creación de `3 req/min`.

**Request Body** (`ResolveExpiredProposalRequestSchema`):
```json
{
  "action": "resolve_expired",
  "proposal_id": "990e8400-e29b-41d4-a716-446655440004"
}
```
**Response (`200 OK`)**: `{ "proposal": StopProposalDTO, "route_recalc_message"?: string }`  
**Errors**: `401 UNAUTHORIZED`, `403 FORBIDDEN_NOT_LEADER` (no miembro `claimed`), `422 VALIDATION_ERROR` (`proposal_id` inválido o inexistente).  
*(No cierra nada si `now() < expires_at` en el reloj PostgreSQL.)*

### 1.3 Acción `retry_recalc` (reintento de recálculo de ruta sin volver a votar)

**Auth**: JWT obligatorio; el usuario debe ser miembro `claimed` del grupo de la propuesta (`401 UNAUTHORIZED`, `403 FORBIDDEN_NOT_LEADER` si no pertenece).  
**Rate Limit**: Comparte protección en `proxy_rate_limits` para evitar abuso hacia el proveedor de *routing*.

**Request Body** (`RetryProposalRecalcRequestSchema`):
```json
{
  "action": "retry_recalc",
  "proposal_id": "990e8400-e29b-41d4-a716-446655440004"
}
```
**Response (`200 OK`)**: `{ "proposal": StopProposalDTO, "recalc_status": "ok" | "failed", "route_recalc_message"?: "No se pudo recalcular la ruta. Manteniendo ruta actual." }`  
**Errors**: `401 UNAUTHORIZED`, `403 FORBIDDEN_NOT_LEADER` (no miembro `claimed`), `409 INVALID_ROUTE_TRANSITION` (si la propuesta no está en `approved` o `expired_approved`), `422 VALIDATION_ERROR` (`proposal_id` inválido o inexistente).  
*(Solo aplicable si la propuesta está en `approved` o `expired_approved`.)*

---

## 2. `POST /functions/v1/stop-votes`

**Auth**: `Authorization: Bearer <JWT>` (miembro `claimed` del grupo con `is_copilot = false`).  
**Idempotency**: `UPSERT (proposal_id, member_id)` (mismo voto mantiene estado; voto distinto antes del cierre actualiza el registro y reevalúa quórum).

**Request Body** (`CastStopVoteRequestSchema`):
```json
{
  "proposal_id": "990e8400-e29b-41d4-a716-446655440004",
  "vote": "yes"
}
```

**Success Response (`200 OK`)**:
```json
{
  "vote": {
    "id": "aa0e8400-e29b-41d4-a716-446655440010",
    "proposal_id": "990e8400-e29b-41d4-a716-446655440004",
    "group_id": "660e8400-e29b-41d4-a716-446655440001",
    "member_id": "bb0e8400-e29b-41d4-a716-446655440020",
    "user_id": "cc0e8400-e29b-41d4-a716-446655440030",
    "vote": "yes",
    "is_leader_vote": false,
    "created_at": "2027-01-02T15:00:02.000Z",
    "updated_at": "2027-01-02T15:00:02.000Z"
  },
  "proposal": { "...": "StopProposalDTO" },
  "tally": {
    "yes_count": 3,
    "no_count": 1,
    "eligible_voters_count": 4,
    "required_for_consensus": 3,
    "leader_vote": "no"
  },
  "route_recalc_message": "No se pudo recalcular la ruta. Manteniendo ruta actual."
}
```
*(El campo `route_recalc_message` solo aparece si la propuesta se aprobó y falló el recálculo de ruta.)*

**Error Responses**:
| Status | Code | Cause |
| :---: | :--- | :--- |
| `401` | `UNAUTHORIZED` | JWT ausente o inválido |
| `403` | `FORBIDDEN_COPILOT_VOTE` | Miembro tiene `is_copilot = true` |
| `403` | `FORBIDDEN_NOT_LEADER` | Usuario no pertenece al grupo |
| `409` | `PROPOSAL_ALREADY_CLOSED` | Propuesta ya está en estado terminal (o expiró antes de procesarse el voto) |
| `422` | `VALIDATION_ERROR` | `proposal_id` inválido/inexistente o `vote` fuera de `yes`/`no` |

---

## 3. Supabase Realtime (Postgres Changes)

Canal suscrito por miembros autenticados del grupo (protegido por RLS):

| Table | Events | Filter | Consumer |
| :--- | :--- | :--- | :--- |
| `public.stop_proposals` | `INSERT`, `UPDATE` | `group_id=eq.{group_id}` | `useStopConsensusStore` (abre propuesta, muestra `recalc_status`, actualiza estado terminal) |
| `public.stop_votes` | `INSERT`, `UPDATE` | `group_id=eq.{group_id}` | `useStopConsensusStore` (actualiza conteo en vivo) |
| `public.group_routes` | `UPDATE` | `group_id=eq.{group_id}` | `useRouteStore` (sincroniza *waypoint* insertado y nueva polilínea) |
