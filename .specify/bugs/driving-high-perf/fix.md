# Bug Fix: Problemas de rendimiento de prioridad ALTA en modo `driving`

- **Slug**: driving-high-perf
- **Fixed**: 2027-01-02
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

Se aplicaron las cuatro optimizaciones de prioridad Alta identificadas en `assessment.md`: auto-cancelación del watcher GPS secundario en `DrivingScreen` al recibir el primer `selfFeature` (`A-01`), *dirty check* y reducción de asignaciones/notificaciones redundantes en `TelemetryMapController` (`A-02`), reutilización de `cumulativeDistances` + búsqueda por ventana local `O(1)` amortizada en `geo-core` y aumento de `ROUTE_TRIM_MIN_MOVE_M` a `15 m` (`A-03`), y memoización de `PoiMapLayer`/`FuelStopHighlightLayer` con callbacks y referencia de `waypoints` estabilizados (`A-04`).

## Changes

| File | Change | Notes |
|------|--------|-------|
| `packages/geo-core/src/linear-referencing.ts` | modified | Añadido `segmentIndex` en `PolylineProjectionResult`/`SlicedPolylineResult`, parámetro opcional `hintSegmentIndex` con ventana local `[-5, +30]` y fallback completo `O(N)` si distancia lateral `> 50 m`; `slicePolylineFromPoint` arranca en `segmentIndex + 1`. |
| `packages/geo-core/src/pois.ts` | modified | Añadido parámetro opcional `cumulativeDistances` en `projectPoisOntoRoute`. |
| `apps/mobile/src/features/driving/services/telemetry-map-controller.ts` | modified | Añadidos `dirty`, `lastRenderedLayers`, `lastLaggingAlertKey` (`undefined` inicial para emitir `null` una sola vez), short-circuit en `tick()` cuando está limpio sin animaciones ni remotos, omisión de `filterVisiblePeers`/`computeAntiOverlapOffsets`/`computeLaggingAlert` en solo, iteración directa sobre `this.tracks.values()`, y soporte opcional de `cumulativeDistances`. |
| `apps/mobile/src/features/driving/services/location-service.ts` | modified | Reutiliza `cumulativeDistances` opcional en `updateRoute` y mantiene/resetea `lastSegmentIndex` para `projectPointOntoPolyline`. |
| `apps/mobile/src/features/driving/services/live-route-rerouter.ts` | modified | Reutiliza `cumulativeDistances` opcional en `updateRoute` y mantiene/resetea `lastSegmentIndex` para `projectPointOntoPolyline`. |
| `apps/mobile/src/features/pois/store/use-pois-store.ts` | modified | Almacena `cumulativeDistances` en el store y lo propaga a `projectPoisOntoRoute`. |
| `apps/mobile/src/App.tsx` | modified | Calcula `activeRouteCumulativeDistances` una sola vez con `useMemo` y lo propaga a `TelemetryMapController`, `LocationService`, `usePoisStore`, `LiveRouteRerouter` y `DrivingScreen`. |
| `apps/mobile/src/features/driving/components/DrivingScreen.tsx` | modified | Auto-desuscribe el watcher fallback `subscribeToGpsLocation` al recibir el primer `selfFeature`, reutiliza `cumulativeDistances` y `lastTrimSegmentIndexRef`, sube `ROUTE_TRIM_MIN_MOVE_M` de `5` a `15`, estabiliza `waypoints` por clave (`waypointsKey`) y memoiza `handleSelectPoi` con `useCallback`. |
| `apps/mobile/src/features/pois/components/PoiMapLayer.tsx` | modified | Envuelve `PoiMapLayer` y `FuelStopHighlightLayer` en `React.memo` y estabiliza `handlePress` con `useCallback`. |
| `packages/geo-core/src/__tests__/linear-referencing.test.ts` | added test | Cubre `segmentIndex`, ventana local `hintSegmentIndex`, fallback completo con hint obsoleto y consistencia de `slicePolylineFromPoint`. |
| `apps/mobile/src/features/driving/__tests__/telemetry-map-controller.test.ts` | added test | Verifica retorno de la misma referencia en caché en `tick()` limpio y supresión de llamadas redundantes a `onLaggingAlertChange`. |

## Diff Highlights

- **A-01 (`DrivingScreen.tsx`)**: El `useEffect` de `subscribeToGpsLocation` guarda el `unsubscribe` en `fallbackGpsUnsubRef` y lo invoca inmediatamente en `applyLayers` (y en el propio callback como resguardo) en cuanto `selfFeature` existe.
- **A-02 (`telemetry-map-controller.ts`)**: `tick()` devuelve `this.lastRenderedLayers` si `!this.dirty && !this.hasActiveAnimations(currentMs) && !this.hasRemoteTracks()`. `notifyLaggingAlert` compara una clave serializada con `lastLaggingAlertKey` (inicializado a `undefined` para preservar la notificación inicial `null`).
- **A-03 (`linear-referencing.ts`)**: `projectPointOntoPolyline` usa `LOCAL_HINT_BACK_SEGMENTS = 5`, `LOCAL_HINT_FORWARD_SEGMENTS = 30`, `LOCAL_HINT_FALLBACK_LATERAL_M = 50` y solo calcula `computeBearingDeg` sobre el segmento ganador. `slicePolylineFromPoint` empieza a copiar vértices desde `projection.segmentIndex + 1`.
- **A-04 (`PoiMapLayer.tsx`, `DrivingScreen.tsx`)**: `PoiMapLayer` y `FuelStopHighlightLayer` están envueltos en `memo(...)` con `handlePress` en `useCallback`, y `DrivingScreen` pasa `handleSelectPoi` estable junto con `stableWaypoints`.

## Tests Added or Updated

- `packages/geo-core/src/__tests__/linear-referencing.test.ts::supports hintSegmentIndex local window with full-scan fallback and slicePolylineFromPoint segmentIndex` — Verifica proyección local, fallback completo al usar hint lejano y `segmentIndex`/longitud devueltos por `slicePolylineFromPoint`.
- `apps/mobile/src/features/driving/__tests__/telemetry-map-controller.test.ts::returns the cached layer reference on clean idle ticks and avoids redundant lagging alerts` — Verifica caché de referencia en ticks limpios y emisión única de `onLaggingAlertChange(null)`.

## Local Verification

- Commands run:
  - `pnpm --filter @packride/geo-core test` → PASS (9 test files, 57 tests).
  - `pnpm --filter @packride/mobile test` → PASS (28 test files, 186 tests).
  - `pnpm --filter @packride/geo-core typecheck` → PASS (exit 0).
  - `pnpm --filter @packride/mobile typecheck` → PASS (exit 0).
- Manual checks: Pendiente validación en emulador/dispositivo físico (tráfico de watchers GPS, memoria/GC en ruta larga y comportamiento visual de `pitch`/`allowOverlap`).

## Deviations from Assessment

- Se mantuvo la configuración actual de `pitch` 3D y `allowOverlap` en `SymbolLayer` según el plan conservador del assessment (no se modificó la visibilidad visual de marcadores sin perfilado en dispositivo físico).
- Para `A-01` se eligió la opción preferida de auto-cancelar `subscribeToGpsLocation` al recibir el primer `selfFeature` en lugar de eliminarlo por completo, evitando regresiones de centrado en arranque en frío.

## Follow-ups

- Ejecutar perfilado en dispositivo físico / emulador Android para evaluar el impacto real de `pitch` 3D, `allowOverlap` y posible recorte de POIs lejanos en `PoiMapLayer`.
- Considerar tests de integración/renderizado para `PoiMapLayer` y ciclo de vida del watcher fallback en `DrivingScreen` si se incorpora soporte de `@testing-library/react-native` en Vitest.
