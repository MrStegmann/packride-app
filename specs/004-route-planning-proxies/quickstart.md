# Quickstart Validation Guide: Planificación de Rutas y Proxies Externos (`004-route-planning-proxies`)

**Feature Branch**: `004-route-planning-proxies`  
**Date**: 2026-12-30  
**Related**: [spec.md](./spec.md) | [data-model.md](./data-model.md) | [contracts/edge-functions.md](./contracts/edge-functions.md)

## 1. Prerequisites

- Node.js + `pnpm` instalados según `.nvmrc`.
- Supabase CLI disponible (`supabase start` con Docker local para migraciones y `pgTAP`).
- Deno disponible para ejecutar la suite de Edge Functions (`deno test`).
- Secret local opcional `MAPTILER_API_KEY` en `.env` de Supabase (nunca en `apps/mobile/.env`).

## 2. Automated Verification Commands

```bash
# 1. Validación de esquemas Zod y utilidades geométricas (@packride/geo-core)
pnpm --filter @packride/shared-types test:coverage
pnpm --filter @packride/geo-core test:coverage

# 2. Tests unitarios y de stores en apps/mobile
pnpm --filter @packride/mobile test:coverage

# 3. Tests de contrato y mocks TB-3 de Edge Functions (routing-proxy, geocoding-proxy, map-tile-proxy)
deno test --config supabase/deno.json --allow-env --allow-net supabase/functions/

# 4. Verificación de migración SQL limpia y tests pgTAP/RLS de group_routes
supabase db reset
supabase test db

# 5. Typecheck y lint global
pnpm typecheck
pnpm lint
```

## 3. End-to-End Validation Scenarios

### Scenario A — Planificación, exclusiones por defecto y auto-guardado (US1)
1. Abrir `P-05` desde el Lobby como `leader` de un grupo sin ruta activa.
2. Verificar que `avoid_tolls`, `avoid_highways` y `avoid_expressways` inician en `false`.
3. Escribir un destino en el buscador (con *debounce* `300 ms`) o hacer pulsación larga en el mapa -> elegir *Fijar destino* (o *Fijar origen* / *Añadir parada*).
4. Activar una exclusión de vía y añadir/reordenar 1 *waypoint*.
5. **Expected**: `routing-proxy` responde con polilínea, distancia y ETA; la fila en `group_routes` se auto-guarda y otro miembro conectado ve los cambios sincronizados en tiempo real.

### Scenario B — Autoridad exclusiva del Líder y solo lectura (US2)
1. Abrir `P-05` como `member` estándar y como `copilot`.
2. **Expected**: Controles de edición e *"Iniciar viaje"* ocultos/deshabilitados; un `PATCH` directo a `group_routes` o llamada a `start_group_route` devuelve `403 FORBIDDEN_NOT_LEADER`.

### Scenario C — Inicio de viaje, offline corridor (`± 2 km`) y transiciones (US3)
1. Como `leader`, pulsar *"Iniciar viaje"* sobre una ruta en `planning`.
2. **Expected**: `group_routes.status` pasa a `driving` en `< 3 s` en los demás dispositivos; comienza en segundo plano `offlineManager.createPack` (`minZoom: 10`, `maxZoom: 15`) sin bloquear la UI.
3. Intentar volver de `driving` a `planning` o reactivar una ruta `completed`.
4. **Expected**: Rechazado con `409 INVALID_ROUTE_TRANSITION`.

### Scenario D — Fallback, caché TTL, *rate limit* y privacidad (US4)
1. Simular error `5xx` o latencia `> 4 s` en Valhalla -> **Expected**: `routing-proxy` conmuta a OSRM, devuelve `degraded: true` y `unapplied_exclusions` cuando corresponda, y la UI muestra el aviso visible.
2. Simular fallo de ambos proveedores -> **Expected**: `502 UPSTREAM_ROUTING_ERROR` y se conserva la última ruta válida.
3. Repetir misma consulta dentro de `15 min` -> **Expected**: respuesta cacheada (`X-Cache: HIT`).
4. Enviar `> 10 req/min` a `routing-proxy` o `> 20 req/min` a `geocoding-proxy` -> **Expected**: HTTP `429 RATE_LIMITED`.
5. Enviar `q` vacío o `limit=11` a `geocoding-proxy` -> **Expected**: `422 VALIDATION_ERROR`; timeout `> 3 s` en Photon -> `504 UPSTREAM_TIMEOUT`.
6. Revisar logs y bundle `apps/mobile` -> **Expected**: `0` apariciones de `q`, `0` llamadas directas a Valhalla/OSRM/Photon, `0` referencias a `EXPO_PUBLIC_MAPTILER_API_KEY`.
