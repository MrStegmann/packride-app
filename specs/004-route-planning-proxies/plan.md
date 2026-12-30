# Implementation Plan: Planificación de Rutas y Proxies Externos

**Branch**: `004-route-planning-proxies` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/004-route-planning-proxies/spec.md`

## Summary

Implementar la vista de mapa en modo planificación (`P-05`), la persistencia sincronizada de `group_routes` con autoridad exclusiva del Líder y máximo 1 ruta activa por grupo (`planning` o `driving`), los proxies Edge seguros (`routing-proxy` con Valhalla + *fallback* OSRM, `geocoding-proxy` con Photon y `map-tile-proxy` para respaldo MapTiler sin secretos en cliente), caché compartida TTL `15 min` y *rate limiting* por `uid` en PostgreSQL (€0 sin Redis), y la descarga offline en segundo plano del corredor `± 2 km` (`minZoom: 10`, `maxZoom: 15`) al iniciar el viaje.

## Technical Context

**Language/Version**: TypeScript 5.x (monorepo `pnpm` + Turborepo), Deno (Supabase Edge Functions), SQL (PostgreSQL 15)  
**Primary Dependencies**:
- Shared: `@packride/shared-types` (Zod `3.25.x`), `@packride/geo-core` (polyline6 & corridor bounds)
- Mobile: Expo `~53.0.0`, React Native `0.79.6`, Zustand `^5.1.1`, `@supabase/supabase-js` `^2.121.0`, `@maplibre/maplibre-react-native` (a añadir en `apps/mobile`)
- Backend: Supabase Edge Functions (`routing-proxy`, `geocoding-proxy`, `map-tile-proxy`), PostgreSQL 15 + RLS + `pg_cron`
**Storage**: PostgreSQL (`public.group_routes`, `public.proxy_cache`, `public.proxy_rate_limits`); caché de teselas offline en almacenamiento nativo gestionado por MapLibre `offlineManager`  
**Testing**: `Vitest` (esquemas Zod, `@packride/geo-core` ≥ 85%, stores/utilidades móviles ≥ 70%), `Deno Test` (proxies Edge con *mocks* TB-3), `pgTAP` (RLS, unicidad de ruta activa y transiciones `409`)  
**Target Platform**: iOS / Android (Expo Dev Client) + Supabase Edge Runtime / PostgreSQL (región UE)  
**Project Type**: Mobile + serverless backend monorepo (`apps/mobile`, `packages/*`, `supabase/*`)  
**Performance Goals**:
- *Debounce* de geocodificación `300 ms` en cliente; timeout upstream Photon `3 s` (`504`)
- Timeout upstream Valhalla `4 s` -> *fallback* automático a OSRM
- Propagación de inicio de viaje (`planning -> driving`) `< 3 s` vía Realtime Postgres Changes
- Actualizaciones de mapa/polilínea desacopladas de re-renders React de alta frecuencia
**Constraints**:
- Coste €0 en infraestructura adicional (sin Redis; caché y cuotas en PostgreSQL)
- Prohibición total de llamadas directas desde `apps/mobile` a Valhalla, OSRM o Photon (`CONST-CTR-005`)
- Prohibición total de secretos de terceros en `apps/mobile`, incluida `MAPTILER_API_KEY` (`CONST-SEC-003` / `GOV-01`)
- Prohibición de registrar texto libre `q` en logs (`CONST-SEC-004`)
- Máximo `1` ruta activa (`planning` o `driving`) por grupo; exclusiones siempre `false` por defecto
**Scale/Scope**: MVP v1 — España; 1 nueva migración SQL, 3 Edge Functions nuevas, 1 nuevo módulo de dominio en `@packride/shared-types`, utilidades puras en `@packride/geo-core`, y feature `apps/mobile/src/features/route-planning/` integrada en `App.tsx` (`screen.name === "map"`).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Regla | Estado Pre-Diseño | Estado Post-Diseño | Evidencia en Plan |
| :--- | :--- | :--- | :--- |
| `CONST-ARCH-001` — Monorepo y fuente única de verdad | PASS | PASS | Esquemas DTO en `@packride/shared-types/src/route.ts` y geometría *polyline6*/corredor en `@packride/geo-core`. |
| `CONST-ARCH-002` — Desacoplamiento mapa / telemetría | PASS | PASS | Store segmentado `useRouteStore` / `useDrivingStore` y actualizaciones GeoJSON sobre refs MapLibre. |
| `CONST-ARCH-004` — Separación dual Realtime | PASS | PASS | `group_routes` sincronizado exclusivamente por **Postgres Changes** (no Broadcast). |
| `CONST-CTR-001` — Validación Zod en frontera | PASS | PASS | Todos los requests/responses de `routing-proxy`, `geocoding-proxy` y `group_routes` validados con Zod compartido. |
| `CONST-CTR-002` — Errores normalizados | PASS | PASS | `RATE_LIMITED: 429` añadido a `ERROR_HTTP_STATUS`; todas las Edge Functions devuelven `{ error: { code, message, details } }`. |
| `CONST-CTR-004` — Invariantes de dominio | PASS | PASS | Solo `leader` edita/inicia ruta; máximo 1 ruta activa por grupo; transiciones inválidas rechazadas con `409`. |
| `CONST-CTR-005` — Aislamiento de proveedores vía proxy Edge | PASS | PASS | Cero URLs directas a Valhalla/OSRM/Photon en `apps/mobile`; caché `15 min` y *rate limit* `10`/`20 req/min` en servidor. |
| `CONST-SEC-002` — RLS estricta | PASS | PASS | `group_routes` con RLS por grupo (`UPDATE` solo `leader`); `proxy_cache` y `proxy_rate_limits` con RLS cerrada (`0` políticas cliente). |
| `CONST-SEC-003` — Prohibición de secretos en cliente (`GOV-01`) | PASS | PASS | `MAPTILER_API_KEY` reside únicamente en Supabase Secrets vía `map-tile-proxy`. |
| `CONST-SEC-004` — Cero PII / `q` en logs | PASS | PASS | `q` y `query` añadidos a `safe-logger.ts` (`SENSITIVE_KEY_NAMES`) y nunca emitidos en logs ni `details`. |
| `CONST-QA-001` / `002` / `004` — Tests, cobertura y mocks TB-3 | PASS | PASS | `Deno Test` con *mocks* TB-3, `pgTAP` RLS, `Vitest` con cobertura `≥ 85%` en `@packride/geo-core` y `≥ 70%` en stores móviles. |

*Follow-up fuera de alcance de esta PR*: actualizar `docs/runbook_plan_de_despliegue_y_observabilidad_packride_v1_1.md` para alinear `EXPO_PUBLIC_MAPTILER_API_KEY` con el secreto de servidor `MAPTILER_API_KEY` (`map-tile-proxy`).

## Project Structure

### Documentation (this feature)

```text
specs/004-route-planning-proxies/
├── plan.md              # Este archivo
├── research.md          # Phase 0: decisiones técnicas
├── data-model.md        # Phase 1: tablas, RLS, triggers y máquina de estados
├── quickstart.md        # Phase 1: guía de validación ejecutable
├── contracts/
│   └── edge-functions.md # Phase 1: contratos HTTP/JSON de proxies y RPCs
└── tasks.md             # Phase 2 (/speckit-tasks — no generado por /speckit-plan)
```

### Source Code (repository root)

```text
packages/shared-types/src/
├── errors.ts                          # + RATE_LIMITED: 429
├── route.ts                           # [NEW] DTOs y esquemas Zod de group_routes y proxies
├── index.ts                           # Re-export de route.ts
└── __tests__/route-schemas.test.ts    # [NEW] Tests de contrato Zod

packages/geo-core/src/
├── polyline.ts                        # [NEW] encodePolyline6 / decodePolyline6
├── corridor.ts                        # [NEW] computeCorridorBounds (± 2 km)
├── index.ts                           # Export de utilidades
└── __tests__/corridor.test.ts         # [NEW] Tests Vitest (≥ 85% cobertura)

supabase/
├── migrations/
│   └── 20261230030000_route_planning_proxies.sql  # [NEW] group_routes, proxy_cache, proxy_rate_limits, RLS, triggers, RPCs, pg_cron
├── functions/
│   ├── _shared/
│   │   ├── safe-logger.ts             # + redacción de `q` y `query`
│   │   └── proxy-utils.ts             # [NEW] SHA-256 cache key, timeout fetch, JSON/error helpers
│   ├── routing-proxy/
│   │   ├── index.ts                   # [NEW] Valhalla -> OSRM fallback + degraded/unapplied_exclusions
│   │   └── routing-proxy.test.ts      # [NEW] Deno Test (mocks TB-3)
│   ├── geocoding-proxy/
│   │   ├── index.ts                   # [NEW] Photon + timeout 3 s + zero-log `q`
│   │   └── geocoding-proxy.test.ts    # [NEW] Deno Test (mocks TB-3)
│   └── map-tile-proxy/
│       ├── index.ts                   # [NEW] Fallback MapTiler con MAPTILER_API_KEY en server
│       └── map-tile-proxy.test.ts     # [NEW] Deno Test (mocks TB-3)
└── tests/database/
    └── 003_group_routes_rls.test.sql  # [NEW] pgTAP RLS, unicidad activa, transiciones 409

apps/mobile/src/
├── App.tsx                            # Sustituir placeholder `screen.name === "map"` por RoutePlanningScreen
└── features/route-planning/
    ├── services/
    │   ├── route-proxy-client.ts      # [NEW] Llamadas JWT a routing-proxy y geocoding-proxy (cero URLs externas)
    │   ├── group-route-service.ts     # [NEW] Lectura, auto-guardado y RPC start_group_route
    │   ├── group-route-realtime.ts    # [NEW] Suscripción Postgres Changes `group_routes`
    │   └── offline-corridor.ts        # [NEW] Descarga en segundo plano MapLibre (`minZoom: 10`, `maxZoom: 15`)
    ├── store/
    │   └── use-route-store.ts         # [NEW] Estado de planificación, exclusiones default false, degradación
    ├── components/
    │   ├── RoutePlanningScreen.tsx    # [NEW] Vista P-05: mapa MapLibre, fallback estilo, menú pulsación larga
    │   ├── PlaceSearchBar.tsx         # [NEW] Buscador con debounce 300 ms y cancelación en vuelo
    │   ├── RouteOptionsPanel.tsx      # [NEW] Toggles avoid_*, lista/reordenación de waypoints, banner degradado
    │   └── LongPressContextMenu.tsx   # [NEW] Fijar origen / Fijar destino / Añadir parada
    └── __tests__/
        ├── use-route-store.test.ts    # [NEW] Tests unitarios store (≥ 70%)
        └── route-proxy-client.test.ts # [NEW] Validación Zod y manejo 429/502/504
```

**Structure Decision**: Se reutiliza exactamente la estructura monorepo existente de PackRide (`packages/shared-types`, `packages/geo-core`, `supabase/functions`, `supabase/migrations`, `apps/mobile/src/features/*`).

## Complexity Tracking

No hay violaciones constitucionales que justifiquen complejidad adicional.
