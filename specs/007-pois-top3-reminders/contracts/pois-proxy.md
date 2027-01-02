# API Contract: `GET /functions/v1/pois-proxy`

**Feature**: `007-pois-top3-reminders` | **Auth**: Required (`Authorization: Bearer <JWT>`) | **Rate Limit**: `15 req/min` por `uid`

## Request

### Method & Path

`GET /functions/v1/pois-proxy`

### Query Parameters

| Parameter | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `lat` | `number` | Yes | Latitud de referencia (`-90..90`) |
| `lng` | `number` | Yes | Longitud de referencia (`-180..180`) |
| `categories` | `string` | No | Lista separada por comas de `PoiCategory` (`fuel,rest_area,lodging,restaurant,tourism`). Por defecto: `fuel,rest_area`. |
| `include_prices` | `boolean` (`"true" \| "false"`) | No | Solicitar precios oficiales de combustible en España (default `"true"` cuando `categories` incluye `fuel`). |
| `prices_only` | `boolean` (`"true" \| "false"`) | No | Si `"true"`, valida cobertura España y devuelve únicamente error `422 GEO_OUT_OF_COVERAGE` si está fuera, o precios si está dentro. |

### Headers

- `Authorization: Bearer <supabase_jwt>` (obligatorio; sin token válido → `401 UNAUTHORIZED`).

## Response (`200 OK`)

Validada con `PoiProxyResponseDTOSchema` (`@packride/shared-types`):

```json
{
  "pois": [
    {
      "id": "osm:node:1049281",
      "category": "fuel",
      "name": "Estación Repsol A-1 km 42",
      "lat": 40.71234,
      "lng": -3.59123,
      "exit_s_m": 42150,
      "detour_distance_m": 320,
      "detour_duration_sec": 45,
      "oneway_opposite": false,
      "fuel_prices": {
        "gasolina_95": 1.549,
        "gasolina_98": 1.699,
        "diesel": 1.489,
        "updated_at": "2027-01-01T12:00:00.000Z"
      }
    }
  ],
  "source_cache": "hit",
  "prices_status": "ok",
  "cell_key": "40.7_-3.6",
  "fetched_at": "2027-01-01T12:50:00.000Z"
}
```

Valores válidos de `prices_status`:
- `"ok"`: precios oficiales incluidos desde caché vigente o respuesta upstream.
- `"stale_fallback"`: precios oficiales reutilizados desde snapshot caducado tras fallo temporal upstream.
- `"out_of_coverage"`: consulta mixta fuera de España (`fuel_prices: null`, POIs estáticos devueltos con `200 OK`).
- `"not_requested"`: consulta con `include_prices=false` o sin la categoría `fuel`.

## Error Responses

Todos los errores usan el formato normalizado `{ error: { code, message, details } }` (`CONST-CTR-002`):

| HTTP | `code` | Cuándo ocurre |
| :--- | :--- | :--- |
| `401` | `UNAUTHORIZED` | Falta token JWT o es inválido/expirado. |
| `422` | `VALIDATION_ERROR` | Parámetros inválidos (`lat`/`lng` fuera de rango, categoría desconocida). |
| `422` | `GEO_OUT_OF_COVERAGE` | Consulta explícita de solo precios (`prices_only=true`) cuyas coordenadas están fuera de España. En consultas mixtas de POIs (`prices_only=false` o ausente), el servicio responde `200 OK` con POIs estáticos y `prices_status: "out_of_coverage"` (`fuel_prices: null`). |
| `429` | `RATE_LIMITED` | Usuario ha superado `15 req/min` (incluye cabecera `Retry-After`). |
| `502` | `UPSTREAM_ROUTING_ERROR` | Fallo de proveedor upstream OSM cuando no existe caché disponible. |
| `504` | `UPSTREAM_TIMEOUT` | Timeout al consultar upstream OSM sin caché disponible. |

## Caching & Resilience Rules

- **POIs estáticos OSM**: caché `proxy_cache` con `endpoint = 'pois_osm'`, clave por celda `0.1° × 0.1°`, TTL **`7 días` (`604800 s`)**.
- **Precios oficiales España**: caché `proxy_cache` con `endpoint = 'pois_fuel_es'`, clave `'pois_fuel_es:national'`, TTL **`12 horas` (`43200 s`)**.
- **Degradación elegante**: si la API oficial de precios falla temporalmente, la función reutiliza el último snapshot disponible (`prices_status: 'stale_fallback'`) sin bloquear los POIs OSM.
- **Sin llamadas directas desde cliente**: `apps/mobile` únicamente invoca `GET /functions/v1/pois-proxy` (`CONST-CTR-005`).
- **Logs sin PII (`CONST-SEC-004`)**: nunca registrar JWT, coordenadas exactas vinculadas a `uid` ni headers `Authorization`.
