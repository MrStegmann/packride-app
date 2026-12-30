# Research: Planificación de Rutas y Proxies Externos (`004-route-planning-proxies`)

**Feature Branch**: `004-route-planning-proxies`  
**Date**: 2026-12-30  
**Spec**: [spec.md](./spec.md)

## Decisions

### 1. Respaldo cartográfico MapTiler sin claves en cliente (`GOV-01` / `CONST-SEC-003`)

- **Decision**: Mantener **OpenFreeMap** (`https://tiles.openfreemap.org/styles/liberty`) como proveedor principal público y gratuito en `MapLibre GL Native`. Para el respaldo ante indisponibilidad de OpenFreeMap, añadir una Edge Function ligera **`GET /functions/v1/map-tile-proxy`** (rutas internas `/style`, `/tiles/{z}/{x}/{y}.pbf`, `/fonts/...`, `/sprites/...`) que lee `MAPTILER_API_KEY` exclusivamente desde **Supabase Secrets** en servidor. Al detectar fallo del estilo principal en `apps/mobile`, el mapa conmuta la URL de estilo al endpoint autenticado del proxy Edge sin empaquetar `EXPO_PUBLIC_MAPTILER_API_KEY` ni ninguna credencial de terceros en el cliente.
- **Rationale**: Cumple de forma estricta `CONST-SEC-003` y la resolución cerrada `GOV-01` (Threat Model §3.4 prevalece sobre Runbook v1.1). Además, permite cachear respuestas de estilo y teselas *fallback* en cabecera `Cache-Control` sin coste de infraestructura adicional.
- **Alternatives considered**:
  - Inyectar `EXPO_PUBLIC_MAPTILER_API_KEY` en `apps/mobile` con restricción de bundle ID: **descartada** porque viola `CONST-SEC-003` / `GOV-01` y expone la clave en el artefacto compilado.
  - Usar únicamente OpenFreeMap sin respaldo: **descartada** porque incumple `FR-016` ante caídas del proveedor principal.
  - Autoalojar PMTiles en servidor propio: **descartada** por estar explícitamente fuera de alcance v1 (objetivo coste €0).

### 2. Almacenamiento de caché TTL (`15 min`) y *rate limiting* por usuario (`10` / `20 req/min`)

- **Decision**: Implementar dos tablas ligeras en PostgreSQL (`public.proxy_cache` y `public.proxy_rate_limits`) con RLS habilitada y **cero políticas** para `anon` / `authenticated`, accesibles exclusivamente por las Edge Functions mediante `service_role` y RPCs atómicos (`check_and_increment_proxy_rate_limit`, `get_proxy_cache`, `set_proxy_cache`).
  - Clave de caché: SHA-256 determinista del endpoint + parámetros normalizados (coordenadas redondeadas a 5 decimales `~1.1 m`, exclusiones ordenadas, `limit`, `q` normalizado en minúsculas y sin espacios extremos). **Nunca** se almacena `q` en claro en logs ni en columnas expuestas a clientes.
  - Ventana de *rate limit*: contador atómico por `(user_id, endpoint, window_minute)` usando `INSERT ... ON CONFLICT DO UPDATE RETURNING request_count`. Si `request_count > limit`, la Edge Function devuelve HTTP `429` con `{ error: { code: "RATE_LIMITED", message, details } }` y cabecera `Retry-After`.
  - Purga periódica: reutilizar `pg_cron` (ya inicializado en `20261230000000_init_extensions.sql`) para eliminar filas expiradas de `proxy_cache` y ventanas antiguas de `proxy_rate_limits`.
- **Rationale**: Coste €0 (sin Redis ni servicios externos), consistente entre múltiples *isolates* de Edge Functions y determinista en tests de integración `Deno Test` / `pgTAP`.
- **Alternatives considered**:
  - Memoria local (`Map`) en el isolate Deno: **descartada** porque en Edge Functions multi-isolate el contador y la caché se reinician y no son fiables entre peticiones.
  - Redis / Upstash gestionado: **descartada** porque introduce una dependencia externa adicional y coste potencial.

### 3. Estrategia de cálculo de rutas: Valhalla principal + *fallback* OSRM

- **Decision**: La Edge Function `POST /functions/v1/routing-proxy` llama primero a **Valhalla** (`/route`, `costing: "motorcycle"`, `format: "osrm"` o nativo con `shape_format: "polyline6"` y `exclude_tolls` / `exclude_highways` / `use_highways: 0` según exclusiones) con `AbortController` de **`4000 ms`**.
  - Si Valhalla responde `5xx`, error de red o timeout `> 4 s`, conmuta automáticamente a **OSRM** (`/route/v1/driving/...` con `geometries=polyline6&overview=full&exclude=...`).
  - **Exclusiones no soportadas en respaldo (clarificación 2026-12-30)**: El perfil público de OSRM no soporta `avoid_expressways` de forma granular equivalente a Valhalla (y `exclude=motorway` / `exclude=toll` puede variar según instancia). La respuesta incluye siempre:
    - `provider`: `"valhalla" | "osrm"`
    - `degraded`: `boolean` (`true` cuando se usó *fallback* o alguna exclusión no se pudo aplicar)
    - `unapplied_exclusions`: `Array<"avoid_tolls" | "avoid_highways" | "avoid_expressways">`
  - La UI en `apps/mobile` (`P-05`) muestra un banner/aviso visible cuando `degraded === true` o `unapplied_exclusions.length > 0`.
  - Si ambos proveedores fallan o superan sus límites (`4 s` cada uno), devuelve `502 UPSTREAM_ROUTING_ERROR` con estructura normalizada y la UI conserva la última ruta válida.
- **Rationale**: Garantiza disponibilidad sin coste, reutilización para *Detour Check* (`FEAT-007`) y transparencia explícita al Líder sobre limitaciones de vía del proveedor secundario.
- **Alternatives considered**:
  - Fallar con `502` si el proveedor secundario no soporta una exclusión: **descartada** según la aclaración de `spec.md` (el usuario prefiere recibir la ruta con aviso visible).
  - Devolver geometría en formato GeoJSON pesado: **descartada** porque el contrato `GroupRouteDTO` fija `polyline` codificada en precisión 6 (`polyline6`), reduciendo drásticamente el payload en Realtime y Postgres.

### 4. Geocodificación con Photon, privacidad de `q` y *debounce*

- **Decision**: La Edge Function `GET /functions/v1/geocoding-proxy?q=...&lat=...&lng=...&limit=...` valida estrictamente con Zod (`q` recortado no vacío `1..120` chars, `lat`/`lng` opcionales en pareja, `limit` entero `1..10`, defecto `5`), aplica *rate limit* `20 req/min` por `uid`, consulta caché TTL `15 min` y llama a **Photon** (`https://photon.komoot.io/api/`) con `AbortController` de **`3000 ms`**.
  - Si Photon supera `3 s`, devuelve `504 UPSTREAM_TIMEOUT` con cuerpo normalizado.
  - En `supabase/functions/_shared/safe-logger.ts`, añadir `q` y `query` a `SENSITIVE_KEY_NAMES` para garantizar estructuralmente que el texto libre nunca aparezca en logs (`CONST-SEC-004` / `FR-015`).
  - En cliente (`apps/mobile`), el buscador aplica un *debounce* mínimo de `300 ms` y cancela peticiones previas en vuelo (`AbortController`) al seguir escribiendo.
- **Rationale**: Cumple `FR-011`, `FR-013`, `FR-015` y evita ráfagas innecesarias contra la API pública de Photon.
- **Alternatives considered**:
  - Permitir llamadas directas desde el móvil a Photon: **descartada** por prohibición expresa (`CONST-CTR-005`).

### 5. Rango de zoom y descarga offline del corredor (`± 2 km`) en MapLibre

- **Decision**: Al transicionar la ruta de `planning` a `driving`, `apps/mobile` invoca `offlineManager.createPack(...)` de `@maplibre/maplibre-react-native` en segundo plano (sin bloquear UI ni revertir `driving` si falla la red) con:
  - **`minZoom: 10`**, **`maxZoom: 15`**: cubre desde vista general regional hasta detalle urbano/cruce de carretera con un tamaño típico contenido (`~5–25 MB` en corredores de `100–200 km` en España).
  - Cálculo de *corridor bounds* (`± 2000 m`) implementado en **`@packride/geo-core`** (`decodePolyline6`, `encodePolyline6`, `computeCorridorBounds`): como MapLibre `offlineManager` requiere un `bounds` rectangular (`[[swLng, swLat], [neLng, neLat]]`), se divide la polilínea en segmentos/cajas acotadas con margen lateral de `2 km` para evitar descargar grandes áreas vacías en rutas diagonales largas (máximo 12 paquetes por ruta o *bbox* simplificado por tramo).
- **Rationale**: Equilibra legibilidad en conducción en moto, almacenamiento en dispositivo y estabilidad del API nativo de MapLibre. La lógica geométrica pura reside en `@packride/geo-core` (`CONST-ARCH-001`) facilitando tests `Vitest` con cobertura `≥ 85%` (`CONST-QA-002`).
- **Alternatives considered**:
  - `maxZoom: 18`: **descartada** porque multiplica exponencialmente el número de teselas y el tiempo de descarga sin aportar valor en conducción a velocidad de carretera.
  - Descargar un único *bounding box* global para toda la ruta: **descartada** en rutas diagonales porque incluye cientos de km² fuera del corredor `± 2 km`.

### 6. Persistencia y máquina de estados de `group_routes`

- **Decision**: Crear la tabla `public.group_routes` en `supabase/migrations/20261230030000_route_planning_proxies.sql` con:
  - Índice único parcial `group_routes_one_active_per_group_idx` sobre `(group_id)` `WHERE status IN ('planning', 'driving')` — garantiza en BD como máximo **1** ruta activa por grupo (`FR-006`).
  - Trigger `BEFORE INSERT / UPDATE` que refuerza:
    - Solo `leader` del grupo puede mutar (`FORBIDDEN_NOT_LEADER` / `403`).
    - Transiciones válidas estrictas: `planning -> planning` (auto-guardado de planificación), `planning -> driving` (inicio de viaje), `driving -> completed` (reservado a `trip-complete` / RPC). Rechaza `driving -> planning`, `completed -> driving`, `completed -> planning` y cualquier `UPDATE` sobre rutas `completed` con `INVALID_ROUTE_TRANSITION` (`409`).
    - Creación de nueva ruta `planning` solo permitida cuando no existe otra ruta activa del grupo; en caso de conflicto único devuelve `409 INVALID_ROUTE_TRANSITION`.
  - Sincronización en tiempo real mediante **Postgres Changes** (`alter publication supabase_realtime add table public.group_routes`) con RLS estricta (`SELECT` solo miembros `claimed` del grupo; `INSERT`/`UPDATE` solo `leader`).
  - Auto-guardado en `apps/mobile` (`FR-005`): tras cada recálculo exitoso de `routing-proxy` por el Líder en modo `planning`, el cliente persiste automáticamente en `group_routes` (`upsert` de la ruta activa en `planning`) sin exigir botón adicional de "Guardar".
- **Rationale**: Garantiza una única fuente de verdad sincronizada en todos los miembros (`SC-002`, `SC-003`, `SC-006`) y mantiene las rutas `completed` intactas como historial (`US3`).
- **Alternatives considered**:
  - Borrador local exclusivo hasta pulsar "Confirmar": **descartada** por la aclaración de `spec.md` (auto-guardado y sincronización automática).
  - Sobrescribir la fila única por grupo al planificar nueva ruta: **descartada** porque destruiría el historial de rutas `completed`.

### 7. Normalización de errores HTTP `429`

- **Decision**: Ampliar `ERROR_HTTP_STATUS` y `ErrorCodeSchema` en `packages/shared-types/src/errors.ts` con **`RATE_LIMITED: 429`**, reutilizando `createErrorResponse("RATE_LIMITED", ...)` en todas las respuestas de límite de tasa de `routing-proxy` y `geocoding-proxy`.
- **Rationale**: Mantiene consistencia estricta con `FR-014` y `CONST-CTR-002` (`{ error: { code, message, details } }`).

## Open Items Resolved

| ID en FEAT-004 | Estado | Resolución |
| :--- | :--- | :--- |
| Fallback MapTiler sin secretos en cliente (`GOV-01`) | Resuelto | Edge Function `map-tile-proxy` con `MAPTILER_API_KEY` en Supabase Secrets (se anota seguimiento para actualizar `docs/runbook_plan_de_despliegue_y_observabilidad_packride_v1_1.md`). |
| Contratos JSON de `routing-proxy` y `geocoding-proxy` | Resuelto | Documentados en `contracts/edge-functions.md` y esquemas Zod en `@packride/shared-types`. |
| Rango de zoom offline (`± 2 km`) | Resuelto | `minZoom: 10`, `maxZoom: 15` sobre segmentos de *corridor bounds* (`± 2000 m`) calculados en `@packride/geo-core`. |
| Almacenamiento de caché y *rate limiting* | Resuelto | Tablas `proxy_cache` + `proxy_rate_limits` en PostgreSQL + RPCs atómicos `SECURITY DEFINER` + purga `pg_cron` (€0). |
