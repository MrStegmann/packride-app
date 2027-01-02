# Implementation Plan: POIs, Próxima Parada Más Cercana Anti-Desvío y Recordatorios

**Branch**: `007-pois-top3-reminders` | **Date**: 2027-01-02 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/007-pois-top3-reminders/spec.md`

## Summary

Implementar las 5 categorías de POIs (`fuel`, `rest_area`, `lodging`, `restaurant`, `tourism`) con herencia de grupo y *override* local, destacado visual de gasolineras (`1.25x` vs `0.85x` / `65%`), Edge Function segura `GET /functions/v1/pois-proxy` (caché `7 d` OSM en celdas `0.1° × 0.1°`, caché `12 h` snapshot nacional de precios ES, *rate limit* `15 req/min`, validación de cobertura España `422 GEO_OUT_OF_COVERAGE`), algoritmo anti-desvío y widget **Próxima Parada Más Cercana** (eliminando *Top 3* y disposiciones `separated` | `unified`) en `@packride/geo-core` —con 1 parada más cercana por tipo (`fuel`, `restaurant`, `rest_area` solo si es pura), unificación de iconos si están a `<= 250 m` o comparten salida (`fuel` > `restaurant` > `rest_area`), `lodging`/`tourism` solo en mapa, y 2.ª gasolinera `next_fuel` visible a `<= 5.0 km` / `<= 4 min` (histéresis `> 5.5 km` y `ETA > 4.5 min`, pre-calentamiento `<= 6.0 km`, resaltado ámbar si `distance > remainingRangeKm`)—, recordatorios consolidados de parada/combustible con paridad táctil/voz offline 1:1 en `@packride/voice-intents` (`Sí`/`No`/`Posponer` + `fuel`/`next_fuel`/`restaurant`/`rest_area`), *snooze* limitado a `3` (`+15 km` / `+15 min`), timeout `30 s`, y detección de permanencia en gasolinera (`<= 100 m`, `< 10 km/h`, `>= 15 s`) con pregunta «¿Has repostado?» persistida en SQLite *local-first* (sin alterar `remainingRangeKm` si faltan capacidad/consumo del vehículo).

## Technical Context

**Language/Version**: TypeScript `5.8` (strict), SQL (PostgreSQL 15+ / Supabase), Deno (Edge Functions)

**Primary Dependencies**: Zod `3.25`, Zustand `5.1`, `@maplibre/maplibre-react-native` `10.1`, `expo-sqlite` `15.2`, `react-native-mmkv` `4.3`, `pnpm 10.11`, `Turborepo 2.5`

**Storage**:
- Servidor (Supabase PostgreSQL): `public.proxy_cache` (TTL `7 d` / `12 h`), `public.proxy_rate_limits` (`15 req/min`)
- Cliente móvil (*Local-First*): MMKV (overrides de categorías y caché de corredor `± 2 km`), SQLite (`refuel_logs`)

**Testing**: `Vitest 3.1` (`@vitest/coverage-v8`), `Deno Test` (mocks TB-3), `pgTAP` (RLS/RPCs si aplica)

**Target Platform**: iOS / Android (Expo Dev Client, React Native `0.79.6`) + Supabase Edge Functions (región UE)

**Project Type**: Monorepo (`packages/*` + `apps/mobile` + `supabase/`)

**Performance Goals**:
- Evaluación anti-desvío, unificación `<= 250 m` y expulsión de Próxima Parada (`+30 m`) `< 5 ms` por actualización de progreso
- Matching offline de voz en `@packride/voice-intents` `< 100 ms` p95 (objetivo `< 10 ms`)
- Renderizado de capas POIs en MapLibre sin re-renders React por cada frame GPS

**Constraints**:
- Cero llamadas directas desde `apps/mobile` a proveedores externos (OSM/Overpass o API del Ministerio ES)
- Cobertura mínima `≥ 85%` en `@packride/geo-core` y `@packride/voice-intents`, `≥ 70%` en utilidades/stores de `apps/mobile`
- Prohibido modificar `group_routes` automáticamente sin aprobación explícita (**Sí**)
- Copiloto (`is_copilot = true`) sin avisos personales de autonomía/repostaje ni permisos de voto/edición

**Scale/Scope**: 5 categorías POIs, 1 nueva Edge Function (`pois-proxy`), 1 migración SQL aditiva, módulos en `shared-types`, `geo-core`, `voice-intents` y nueva feature `apps/mobile/src/features/pois/`

## Constitution Check

*GATE: Evaluated before Phase 0 research and re-checked after Phase 1 design.*

| Rule | Status | Verification / Notes |
| :--- | :--- | :--- |
| `CONST-ARCH-001` (Monorepo / fuente única) | **PASS** | DTOs y schemas en `@packride/shared-types`; lógica pura anti-desvío, cobertura ES y formateo en `@packride/geo-core`; sincronizado con `pnpm sync:edge-shared`. |
| `CONST-ARCH-002` (Desacoplamiento mapa/telemetría) | **PASS** | Capas MapLibre alimentadas con GeoJSON memoizado/ref en `PoiMapLayer`; stores Zustand segmentados (`usePoisStore`). |
| `CONST-ARCH-003` (*Local-First* sin sobrescritura) | **PASS** | `refuel_logs` y overrides de categorías persisten en SQLite/MMKV sin requerir `uid` remoto ni red. |
| `CONST-AI-001` (Voz offline determinista) | **PASS** | Matchers offline 100% locales en `@packride/voice-intents`: `Sí`/`No`/`Posponer` en recordatorios y propuesta `fuel`/`next_fuel`/`restaurant`/`rest_area` (paridad 1:1 con botones táctiles, `< 100 ms`). |
| `CONST-CTR-001` (Validación Zod en frontera) | **PASS** | `PoiProxyResponseDTOSchema`, `PoiDTOSchema` y `RefuelLogLocalSchema` compartidos en `@packride/shared-types`. |
| `CONST-CTR-002` (Errores normalizados) | **PASS** | `pois-proxy` usa `errorJson` de `_shared/proxy-utils.ts` con catálogo (`401`, `422`, `429`, `502`, `504`). |
| `CONST-CTR-004` (Invariantes de dominio) | **PASS** | Copiloto excluido de avisos personales y de votos/edición directa; **Sí** enruta por flujo de propuesta de grupo. |
| `CONST-CTR-005` (Aislamiento proveedores externos) | **PASS** | Todas las consultas OSM/Ministerio pasan por `supabase/functions/pois-proxy` con caché y *rate limit* `15 req/min`. |
| `CONST-SEC-002` (RLS estricta) | **PASS** | `proxy_cache` y `proxy_rate_limits` mantienen RLS cerrada (solo `service_role`). |
| `CONST-SEC-003` / `CONST-SEC-004` (Sin secretos ni PII en logs) | **PASS** | Sin claves de terceros en cliente móvil; `safe-logger` sin JWT ni coordenadas exactas vinculadas a `uid`. |
| `CONST-QA-001` / `CONST-QA-002` / `CONST-QA-004` | **PASS** | Tests `Vitest` y `Deno Test` con mocks TB-3, 0 reintentos, cobertura `≥ 85%` en paquetes core y `≥ 70%` en mobile. |

*Post-Design Re-Check*: **PASS** — Ninguna violación ni excepción requerida.

## Project Structure

### Documentation (this feature)

```text
specs/007-pois-top3-reminders/
├── plan.md              # Este archivo
├── research.md          # Decisiones técnicas (Phase 0)
├── data-model.md        # Entidades, migración y estados (Phase 1)
├── quickstart.md        # Guía de validación E2E (Phase 1)
├── contracts/
│   └── pois-proxy.md    # Contrato HTTP de GET /functions/v1/pois-proxy
└── tasks.md             # Generado por /speckit-tasks (NO por /speckit-plan)
```

### Source Code (repository root)

```text
packages/
├── shared-types/src/
│   ├── pois.ts                          # FuelPrices, PoiDTO, NearestStopCandidateDTO, PoiProxyResponseDTO, RefuelLogDTO
│   ├── index.ts                         # Re-exports
│   └── __tests__/pois.test.ts
├── geo-core/src/
│   ├── pois.ts                          # isWithinSpainFuelCoverage, getOsmCellKey, formatPoiDistance, evaluateNearestStops
│   ├── index.ts                         # Re-exports
│   └── __tests__/pois.test.ts
└── voice-intents/src/
    ├── index.ts                         # matchReminderIntent (Sí/No/Posponer) + matchNearestStopIntent (fuel/next_fuel/restaurant/rest_area)
    └── __tests__/reminder-intents.test.ts

supabase/
├── migrations/
│   └── 20270101010000_pois_proxy_cache_endpoints.sql
└── functions/
    ├── _shared/
    │   └── proxy-utils.ts               # Ampliar union endpoint en buildCacheKey
    └── pois-proxy/
        ├── index.ts                     # GET /functions/v1/pois-proxy (caché 7d/12h, rate limit 15/min, cobertura ES)
        └── pois-proxy.test.ts           # Tests Deno con mocks TB-3

apps/mobile/src/
├── shared/mmkv-prefs.ts                 # Claves override categorías POIs y caché corredor ± 2 km
├── features/sync/db/sqlite-schema.ts    # Tabla local refuel_logs
└── features/pois/
    ├── services/
    │   ├── pois-proxy-client.ts         # Cliente exclusivo hacia /functions/v1/pois-proxy + fallback caché local
    │   ├── reminder-engine.ts           # Máquina de estados: consolidación, timeout 30s, snooze máx 3 (+15km/+15min)
    │   ├── refuel-detector.ts           # Monitor estancia <= 100m, < 10km/h, >= 15s
    │   └── refuel-repository.ts         # Persistencia local-first SQLite refuel_logs
    ├── store/
    │   └── use-pois-store.ts            # Estado Zustand: categorías efectivas, POIs, Próxima Parada + histéresis next_fuel, recordatorio, repostaje
    ├── components/
    │   ├── PoiMapLayer.tsx              # MapLibre ShapeSource/SymbolLayer (fuel 1.25x vs otros 0.85x / 65%)
    │   ├── PoiCategoryPicker.tsx        # Override individual de las 5 categorías
    │   ├── NearestStopsWidget.tsx       # Botones unificados (<= 250 m): fuel (+ next_fuel <= 5 km / ámbar), restaurant, rest_area pura
    │   ├── ReminderBanner.tsx           # Aviso visual + voz (Sí / No / Posponer; deshabilita tras 3)
    │   └── RefuelPromptModal.tsx        # «¿Has repostado?» (Tanque lleno / Litros / Precio opcional)
    └── __tests__/
```

**Structure Decision**: Se mantiene el layout real del monorepo (`packages/*`, `supabase/`, `apps/mobile/src/features/*`) siguiendo exactamente la arquitectura de `FEAT-004`, `FEAT-005` y `FEAT-006`.

## Complexity Tracking

*No violations to justify.*
