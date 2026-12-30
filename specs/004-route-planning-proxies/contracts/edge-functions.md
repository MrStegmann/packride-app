# Interface Contracts: Planificación de Rutas y Proxies Externos (`004-route-planning-proxies`)

**Feature Branch**: `004-route-planning-proxies`  
**Date**: 2026-12-30

Todos los errores HTTP devuelven el contrato normalizado (`CONST-CTR-002`, `FR-014`):

```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Descripción legible para el usuario",
    "details": {}
  }
}
```

Códigos utilizados: `UNAUTHORIZED` (`401`), `FORBIDDEN_NOT_LEADER` (`403`), `INVALID_ROUTE_TRANSITION` (`409`), `VALIDATION_ERROR` (`422`), `RATE_LIMITED` (`429`), `UPSTREAM_ROUTING_ERROR` (`502`), `UPSTREAM_TIMEOUT` (`504`).

---

## 1. `POST /functions/v1/routing-proxy`

Proxy intermediario reutilizable para planificación inicial (`FEAT-004`) y *Detour Check* (`FEAT-007`).

- **Auth**: `Authorization: Bearer <JWT>` obligatorio (`401 UNAUTHORIZED` si falta o es inválido).
- **Rate Limit**: `10 req/min` por `uid` (`429 RATE_LIMITED` + cabecera `Retry-After`).
- **Cache**: TTL `15 min` por clave SHA-256 determinista (cabecera `X-Cache: HIT | MISS`).
- **Upstream**: Valhalla principal (timeout `4000 ms`) -> *fallback* automático a OSRM (timeout `4000 ms`) ante `5xx`, error de red o timeout.

### Request Body (`RoutingProxyRequestSchema`)

```json
{
  "origin": { "lat": 36.5417, "lng": -4.6247, "label": "Fuengirola" },
  "destination": { "lat": 36.7213, "lng": -4.4214, "label": "Málaga" },
  "waypoints": [
    { "lat": 36.6201, "lng": -4.5022, "label": "Área de Servicio" }
  ],
  "options": {
    "avoid_tolls": false,
    "avoid_highways": false,
    "avoid_expressways": false
  },
  "mode": "planning"
}
```

- `waypoints`: opcional (`RoutePointSchema[]`: `{ lat, lng, label }`, máximo `20` paradas intermedias; `id` y `order` se gestionan en `group_routes.waypoints` mediante `RouteWaypointDTOSchema[]`).
- `options`: opcional; cada campo por defecto `false`.
- `mode`: opcional (`"planning" | "detour_check"`), defecto `"planning"`.

### Response `200 OK` (`RoutingProxyResponseSchema`)

```json
{
  "polyline": "encoded_polyline6_string",
  "distance_m": 32400,
  "eta_sec": 1920,
  "provider": "valhalla",
  "degraded": false,
  "unapplied_exclusions": [],
  "cache_hit": false
}
```

Cuando se activa el *fallback* a OSRM y alguna exclusión no puede aplicarse:

```json
{
  "polyline": "encoded_polyline6_string",
  "distance_m": 34100,
  "eta_sec": 2050,
  "provider": "osrm",
  "degraded": true,
  "unapplied_exclusions": ["avoid_expressways"],
  "cache_hit": false
}
```

### Error Responses
- `401 UNAUTHORIZED`: JWT ausente o inválido.
- `422 VALIDATION_ERROR`: Coordenadas fuera de rango, origen/destino faltante o `waypoints.length > 20`.
- `429 RATE_LIMITED`: Más de `10` peticiones en el minuto actual.
- `502 UPSTREAM_ROUTING_ERROR`: Ambos proveedores (Valhalla y OSRM) fallaron o agotaron su timeout.

---

## 2. `GET /functions/v1/geocoding-proxy`

Proxy de autocompletado hacia **Photon** con protección estricta de privacidad sobre `q`.

- **Auth**: `Authorization: Bearer <JWT>` obligatorio (`401 UNAUTHORIZED`).
- **Rate Limit**: `20 req/min` por `uid` (`429 RATE_LIMITED` + cabecera `Retry-After`).
- **Cache**: TTL `15 min` por clave SHA-256 (cabecera `X-Cache: HIT | MISS`).
- **Upstream Timeout**: `3000 ms` (`504 UPSTREAM_TIMEOUT`).
- **Privacy**: `q` **nunca** se registra en logs ni en `details` de error (`CONST-SEC-004`, `FR-015`).

### Query Parameters (`GeocodingProxyQuerySchema`)

| Param | Type | Required | Rules |
| :--- | :--- | :--- | :--- |
| `q` | `string` | Sí | `trim().min(1).max(120)` |
| `lat` | `number` | No | `-90..90` (si se envía, `lng` es obligatorio) |
| `lng` | `number` | No | `-180..180` (si se envía, `lat` es obligatorio) |
| `limit` | `integer` | No | `1..10`, defecto `5` |

### Response `200 OK` (`GeocodingProxyResponseSchema`)

```json
{
  "results": [
    {
      "id": "photon:node:123456",
      "label": "Málaga, Andalucía, España",
      "lat": 36.7213,
      "lng": -4.4214,
      "city": "Málaga",
      "region": "Andalucía",
      "country": "España"
    }
  ],
  "cache_hit": false
}
```

### Error Responses
- `401 UNAUTHORIZED`: JWT ausente o inválido.
- `422 VALIDATION_ERROR`: `q` vacío, `limit > 10`, `limit < 1` o coordenadas parciales/inválidas.
- `429 RATE_LIMITED`: Más de `20` peticiones en el minuto actual.
- `504 UPSTREAM_TIMEOUT`: Photon no respondió en `3 s`.
- `502 UPSTREAM_ROUTING_ERROR`: Error inesperado `5xx` de Photon (mensaje genérico sin incluir `q`).

---

## 3. `GET /functions/v1/map-tile-proxy`

Respaldo de estilo y teselas vectoriales **MapTiler** sin exponer `MAPTILER_API_KEY` en `apps/mobile` (`GOV-01` / `CONST-SEC-003`).

- **Auth**: `Authorization: Bearer <JWT>` obligatorio (`401 UNAUTHORIZED`).
- **Secret**: Lee `MAPTILER_API_KEY` exclusivamente desde `Deno.env.get("MAPTILER_API_KEY")` (Supabase Secrets).
- **Subrutas**:
  - `GET /functions/v1/map-tile-proxy/style`: Devuelve el `style.json` de MapTiler reescribiendo las URLs internas de *sources/tiles/sprites/glyphs* para que apunten a `/functions/v1/map-tile-proxy/...` sin exponer la query `?key=...`.
  - `GET /functions/v1/map-tile-proxy/tiles/{z}/{x}/{y}.pbf`: Hace proxy de la tesela vectorial con `Cache-Control: public, max-age=86400`.
  - `GET /functions/v1/map-tile-proxy/resource?path=...`: Proxy acotado por *allowlist* estricta a recursos de estilo (`sprites`, `fonts`) del host `api.maptiler.com` (sin SSRF).
- **Fallback en cliente**: `apps/mobile` carga siempre **OpenFreeMap** primero; solo si falla la carga del estilo principal cambia al estilo servido por `map-tile-proxy`.
- **Auth en MapLibre GL Native**: Al activar el *fallback* a `map-tile-proxy/style`, `apps/mobile` DEBE inyectar la cabecera `Authorization: Bearer <JWT>` en el cliente HTTP nativo de MapLibre (`MapLibreGL.addCustomHeader("Authorization", "Bearer <JWT>")`), actualizarla cuando rote el token de sesión y eliminarla al volver al estilo principal **OpenFreeMap** (evitando enviar el JWT a terceros).

---

## 4. PostgREST & RPC Contracts (`group_routes`)

- **Leer ruta activa**: `GET /rest/v1/group_routes?group_id=eq.{id}&status=in.(planning,driving)&select=*` (solo miembros `claimed`, RLS).
- **Auto-guardar ruta en planificación**: `POST` (primera ruta sin activa previa) o `PATCH` por `id` en `/rest/v1/group_routes` (solo `leader`, RLS + trigger).
- **Iniciar viaje (`planning -> driving`)**: `POST /rest/v1/rpc/start_group_route` con `{ "p_route_id": "<uuid>" }` (solo `leader`; errores `403 FORBIDDEN_NOT_LEADER`, `409 INVALID_ROUTE_TRANSITION`).
- **Realtime**: Suscripción `postgres_changes` en tabla `public.group_routes` con filtro `group_id=eq.{id}`.
