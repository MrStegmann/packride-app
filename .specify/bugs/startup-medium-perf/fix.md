# Bug Fix: Auditoría de Rendimiento — Problemas de Prioridad MEDIO (M-01 a M-05)

- **Slug**: startup-medium-perf
- **Fixed**: 2027-01-02T12:43:00+01:00
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

Se aplicaron las 5 optimizaciones de prioridad **MEDIO** (M-01 a M-05) identificadas en `assessment.md`: memoización e indexación `O(N)` con montaje condicional de modales en `GroupLobbyScreen`, virtualización del catálogo completo de vehículos mediante modal `<FlatList>` en `ProfileSettingsScreen`, relajación de thresholds y selección de *edge* sin arrays intermedios en `SpeedLimitService`, desacoplamiento de `routeMetricsByPoiId` respecto a `state.pois` en `use-pois-store.ts` junto con intervalo de matriz de 30 s / 300 m en `App.tsx`, y `React.memo` con cuantización de props en los widgets HUD de conducción.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx` | modified | **M-01**: Índices `Map` (`pilotByVehicleId`, `copilotByVehicleId`) + `useMemo` en derivados (`selfMember`, `selfVehicle`, `eligibleSuccessors`, `availableVehicles`, `selfLinkedPilot`, `selfLinkedCopilot`, `eligibleCopilotCandidates`), eliminando el patrón `O(N²)`. Montaje condicional de los 4 `<Modal>` cerrados (incluido `<QRCode>`). |
| `apps/mobile/src/features/vehicle/components/ProfileSettingsScreen.tsx` | modified | **M-02**: Mantiene el preview de 6 modelos en la pantalla principal y el `<ScrollView>` del formulario manual (4 campos); al pulsar `"Ver los N modelos"` abre un `<Modal>` condicional con `<FlatList initialNumToRender={12} windowSize={5} />`. Se extrajo `renderCatalogItem`. |
| `apps/mobile/src/features/driving/services/speed-limit-service.ts` | modified | **M-03**: `DEFAULT_SPEED_LIMIT_COOLDOWN_MS = 8_000`, `DEFAULT_SPEED_LIMIT_MIN_MOVE_M = 80`, `CACHE_GRID_STEP_DEG = 0.0005` (~55 m, exportado). `extractRoadMetaFromValhallaLocate` reescrito con escaneo escalar en dos pasadas (tier + heading tie-break) sin crear arrays intermedios. |
| `apps/mobile/src/features/pois/store/use-pois-store.ts` | modified | **M-04**: Nuevo estado `routeMetricsByPoiId: Record<string, PoiRouteMetrics>` (`distance_m: number \| null`, `duration_sec: number \| null`). `refreshPoiRouteDistances` actualiza `routeMetricsByPoiId` sin reemplazar `state.pois` (preservando `memo()` en `PoiMapLayer`); `getTop3()` superpone las métricas para ranking y visualización. |
| `apps/mobile/src/App.tsx` | modified | **M-04**: Intervalo de `refreshPoiRouteDistances` aumentado de `15_000 ms` / `150 m` a `30_000 ms` / `300 m`. |
| `apps/mobile/src/features/pois/components/Top3Widget.tsx` | modified | **M-05**: Envuelto en `React.memo`. |
| `apps/mobile/src/features/driving/components/TripSummaryPanel.tsx` | modified | **M-05**: Envuelto en `React.memo`. |
| `apps/mobile/src/features/driving/components/SpeedLimitBadge.tsx` | modified | **M-05**: Envuelto en `React.memo`. |
| `apps/mobile/src/features/driving/components/DrivingScreen.tsx` | modified | **M-05**: Cuantiza `remainingDistanceM` a pasos de 50 m y `remainingEtaSec` a pasos de 60 s (minutos) antes de pasarlos a `TripSummaryPanel`. |
| `apps/mobile/src/features/driving/__tests__/speed-limit-service.test.ts` | updated test | Verifica nuevos valores por defecto (`8_000`, `80`, `0.0005`). |
| `apps/mobile/src/features/pois/__tests__/use-pois-store.test.ts` | updated test | Verifica que `refreshPoiRouteDistances` mantiene la misma referencia de `state.pois` y actualiza `routeMetricsByPoiId`. |

## Diff Highlights (optional)

- `GroupLobbyScreen.tsx`: `memberIndexes` (`useMemo`) indexa pilotos y copilotos por `vehicle_id` en un solo recorrido `O(N)`; los 4 `<Modal>` se renderizan solo cuando su estado de apertura es verdadero.
- `use-pois-store.ts`: `refreshPoiRouteDistances` reemplaza únicamente `routeMetricsByPoiId`, mientras `getTop3()` combina `pois` + `routeMetricsByPoiId` antes de llamar a `evaluateTop3Candidates`.
- `speed-limit-service.ts`: `getEdgeTier` + doble escaneo escalar en `extractRoadMetaFromValhallaLocate` mantiene idéntica prioridad (moto > footway, `HEADING_TIE_BREAK_DISTANCE_M = 10`, tolerancia angular `>= 5°`) sin `.filter()` ni `.map()`.

## Tests Added or Updated

- `apps/mobile/src/features/driving/__tests__/speed-limit-service.test.ts::uses relaxed default throttling thresholds and grid step` — fija `DEFAULT_SPEED_LIMIT_COOLDOWN_MS = 8_000`, `DEFAULT_SPEED_LIMIT_MIN_MOVE_M = 80` y `CACHE_GRID_STEP_DEG = 0.0005`.
- `apps/mobile/src/features/pois/__tests__/use-pois-store.test.ts::refreshes road-route distances with GPS origin and heading` — añade aserciones de que `store.getState().pois` conserva la referencia (`toBe`) y `routeMetricsByPoiId["fuel-1"]` contiene `{ distance_m: 2850, duration_sec: 180 }`.

## Local Verification

- Commands run:
  - `.\node_modules\.bin\tsc.cmd -p apps/mobile/tsconfig.json --noEmit` → exit 0 (sin errores de tipos; corrigió `PoiRouteMetrics` para permitir `number | null` y usar `for..of` bajo `noUncheckedIndexedAccess`).
  - `.\node_modules\.bin\vitest.cmd run --root apps/mobile src/features/driving/__tests__/speed-limit-service.test.ts src/features/pois/__tests__/use-pois-store.test.ts src/features/pois/__tests__/poi-map-layer.test.ts src/features/pois/__tests__/top3-integration.test.ts` → 4 test files passed, 24/24 tests passed (728 ms).
- Manual checks: no realizados (pendiente de `/speckit-bug-test`).

## Deviations from Assessment

- Para los 3 puntos `[NEEDS CLARIFICATION]` del assessment se eligieron las opciones preferidas/conservadoras de menor riesgo:
  - **M-03**: `8_000 ms` / `80 m` / `0.0005°` (~55 m), límite inferior del rango propuesto en el assessment (`8_000–10_000 ms`, `80–150 m`).
  - **M-04**: Se implementó la separación limpia `routeMetricsByPoiId` (sin romper lectores externos, ya que solo `use-pois-store.ts` escribía esos campos y `getTop3()` los lee).
  - **M-02**: El catálogo (`@packride/vehicle-catalog`) tiene 19 entradas, por lo que se usó un modal con `<FlatList>` al pulsar `"Ver los N modelos"` en lugar de reestructurar toda la pantalla principal.
- En **M-05**, se mantuvieron los callbacks y objetos existentes en `DrivingScreen`; cuantizar `remainingDistanceM` y `remainingEtaSec` evita reconciliaciones innecesarias de `TripSummaryPanel` por variaciones mínimas.

## Follow-ups

- Ejecutar `/speckit-bug-test slug=startup-medium-perf` para validación funcional/rendimiento en dispositivo o emulador.
- Si en el futuro el lobby crece por encima de ~30 miembros, extraer `<MemberRow />` con `React.memo` dentro de `GroupLobbyScreen.tsx` (opcional).
- Considerar estabilizar con `useCallback` los handlers pasados a `Top3Widget` / `TripSummaryPanel` si el profiler de React muestra re-renders residuales desde `DrivingScreen`.
