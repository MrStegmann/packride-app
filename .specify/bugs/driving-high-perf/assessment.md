# Bug Assessment: Problemas de rendimiento de prioridad ALTA en modo `driving`

- **Slug**: driving-high-perf
- **Created**: 2027-01-02
- **Source**: Auditoría interna [`docs/auditoria_rendimiento_cpu_ram_driving.md`](../../../docs/auditoria_rendimiento_cpu_ram_driving.md) (solo hallazgos **Altos**: `A-01`, `A-02`, `A-03`, `A-04`)
- **Verdict**: valid
- **Severity**: high

## Report (verbatim or summarized)

Fuente de verdad: [`docs/auditoria_rendimiento_cpu_ram_driving.md`](../../../docs/auditoria_rendimiento_cpu_ram_driving.md). Esta evaluación cubre **únicamente** los 4 problemas clasificados como **Alto**:

1. **A-01**: Doble watcher GPS simultáneo de alta precisión (`LocationService` + `subscribeToGpsLocation` en `DrivingScreen.tsx`).
2. **A-02**: Asignaciones masivas por tick en `TelemetryMapController.buildLayers()` y falta de *dirty check* previo al cálculo.
3. **A-03**: Cálculos geométricos `O(N)` de polilínea redundantes (`computeCumulativeDistances`, `projectPointOntoPolyline`, `slicePolylineFromPoint` y `ROUTE_TRIM_MIN_MOVE_M = 5`).
4. **A-04**: Coste GPU de mapa 3D (`pitch`) + `PoiMapLayer` / `FuelStopHighlightLayer` sin `React.memo`, callbacks inline y `SymbolLayer` con `allowOverlap`.

*(Los hallazgos de prioridad Crítica `C-01..C-04` ya fueron evaluados en [`.specify/bugs/driving-critical-perf/assessment.md`](../driving-critical-perf/assessment.md) y parte de sus correcciones ya están aplicadas en el árbol de trabajo actual. Los hallazgos Medio `M-01..M-04` y Bajo `B-01..B-02` quedan deliberadamente fuera del alcance de este assessment.)*

## Symptom

Durante el modo `driving`, incluso tras corregir los cuellos de botella críticos, persiste una carga innecesaria de CPU, RAM/GC, IPC nativo y GPU: (1) dos watchers GPS de alta precisión se ejecutan en paralelo durante toda la sesión, (2) cada evaluación de `TelemetryMapController.buildLayers()` genera múltiples arrays/objetos temporales aunque no haya cambios ni otros pilotos conectados, (3) `computeCumulativeDistances` y el escaneo lineal `O(N)` `projectPointOntoPolyline` se repiten múltiples veces por cambio de ruta y por tick GPS, y (4) `PoiMapLayer`/`FuelStopHighlightLayer` carecen de `React.memo`, reciben callbacks inline y renderizan capas de símbolos con `allowOverlap` bajo inclinación 3D.

## Reproduction

1. Iniciar la app en modo `driving` con una ruta activa larga (cientos o miles de vértices) y POIs cargados.
2. Observar en logs/profiler el tráfico de geolocalización:
   - `LocationService` mantiene activo `startLocationUpdatesAsync` / `watchPositionAsync` (`BestForNavigation`, `1000 ms`, `distanceInterval: 0`).
   - Simultáneamente `DrivingScreen` mantiene abierto `subscribeToGpsLocation` (`watchPositionAsync`, `High`, `1000 ms`) durante toda la vida del componente, aunque ya reciba frames de `LocationService`.
3. Inspeccionar la actividad de memoria/GC y CPU durante movimiento simulado o con *Dead Reckoning* / `remoteWatchdog`:
   - `controller.tick()` invoca `buildLayers()` completo antes de comprobar si el contenido cambió respecto al último `lastEmittedSignature`.
   - Cada 5 m de avance (`ROUTE_TRIM_MIN_MOVE_M = 5`), `DrivingScreen` recomputa `slicePolylineFromPoint` (`O(N)`) y recrea el array completo `[lng, lat]` de la polilínea restante.
4. [NEEDS CLARIFICATION: Medir el impacto exacto de `allowOverlap` y `pitch` en dispositivo físico vs. emulador Android con OpenGL por software antes de alterar la visibilidad visual de los marcadores.]

## Suspected Code Paths

Contrastados contra el código actual (se indican las líneas reales actuales cuando difieren de las citadas en la auditoría):

### A-01 — Doble watcher GPS simultáneo de alta precisión
- `apps/mobile/src/features/driving/services/location-service.ts:199-235, 310-370` — `LocationService` consulta `getLastKnownPositionAsync`, `getCurrentPositionAsync` y mantiene un `startLocationUpdatesAsync` (Foreground Service) o `watchPositionAsync` con `Location.Accuracy.BestForNavigation`, `timeInterval: LOCAL_SAMPLING_INTERVAL_MS` (`1_000 ms`), `distanceInterval: 0`.
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx:965-991` *(auditoría: líneas 808-832)* — `useEffect` que monta `subscribeToGpsLocation(...)` y **nunca lo desuscribe** aunque `latestSelfFeatureRef.current` ya exista; solo envuelve el cuerpo del callback con `if (!latestSelfFeatureRef.current)`.
- `apps/mobile/src/features/route-planning/services/current-location.ts:126-214` — `subscribeToGpsLocation` abre su propio `getLastKnownPositionAsync`, `getCurrentPositionAsync` y un segundo `Location.watchPositionAsync` con `Location.Accuracy.High` (`:179-189`).

### A-02 — Asignaciones masivas por tick en `TelemetryMapController`
- `apps/mobile/src/features/driving/services/telemetry-map-controller.ts:392-403` — Aunque ya existe `lastEmittedSignature` para evitar emitir capas idénticas a los listeners, `tick()` sigue llamando incondicionalmente a `this.buildLayers(currentMs)` **antes** de verificar si algún estado cambió.
- `apps/mobile/src/features/driving/services/telemetry-map-controller.ts:421-632` — `buildLayers(nowMs)` asigna en cada invocación: `onlinePeerSpeedsKmh`, `remoteTracks`, `visibleRemotes` (con `remoteTracks.map((t) => ({ ...t, ... }))`), `offsets` (con `visibleRemotes.map(...)` y nuevo `Map`), `selfFeatures`, `leaderFeatures`, `peerFeatures` y `Array.from(this.tracks.values()).map(...)` para `computeLaggingAlert` (`:604`).
- `apps/mobile/src/features/driving/services/telemetry-map-controller.ts:619` — Invoca `this.onLaggingAlertChange?.(lagging)` incondicionalmente en cada `buildLayers()`, incluso en conducción en solitario (`remoteTracks.length === 0`).
- *(Nota: con la corrección previa de C-01, `DrivingScreen.tsx:1015-1025, 1089-1097` ya no ejecuta polling incondicional de 250 ms, pero sigue llamando a `controller.tick()` cada 250 ms durante animaciones y cada 2 s en `remoteWatchdog`.)*

### A-03 — Cálculos geométricos `O(N)` de polilínea redundantes
- `apps/mobile/src/App.tsx:561-580` — `decodePolyline6` ya está memoizado (`useMemo`), pero `computeCumulativeDistances` se dispara en cascada para la misma polilínea en:
  - `apps/mobile/src/App.tsx:570` (`latestCumulativeRouteDistances`)
  - `apps/mobile/src/features/driving/services/telemetry-map-controller.ts:217` (y constructor `:175`)
  - `apps/mobile/src/features/driving/services/location-service.ts:247` (y `start()` `:162`)
  - `packages/geo-core/src/pois.ts:248` (llamado desde `use-pois-store.ts:241, 253, 323`)
  - `apps/mobile/src/features/driving/services/live-route-rerouter.ts:86`
  - `apps/mobile/src/features/driving/components/DrivingScreen.tsx:420`
  Total: 6+ invocaciones redundantes al actualizar la ruta (hasta 7–8 contando `start()`/constructor).
- `packages/geo-core/src/linear-referencing.ts:77-152` — `projectPointOntoPolyline` realiza un bucle lineal `O(N)` sobre todos los segmentos, calculando `Math.hypot` y `computeBearingDeg` en cada nuevo mínimo, sin soporte de pista de segmento (`hintSegmentIndex` / ventana local).
- `apps/mobile/src/features/driving/services/location-service.ts:608`, `apps/mobile/src/features/driving/services/live-route-rerouter.ts:147` y `apps/mobile/src/features/driving/components/DrivingScreen.tsx:460` (`slicePolylineFromPoint`) — Invocan `projectPointOntoPolyline` en cada muestra GPS o cada avance de `ROUTE_TRIM_MIN_MOVE_M`.
- `packages/geo-core/src/linear-referencing.ts:268-276` — `slicePolylineFromPoint` recorre la polilínea dos veces (`O(N)` para proyectar + `O(N)` para construir `remainingPoints`), y `DrivingScreen.tsx:466` vuelve a mapear todos los vértices a `[p.lng, p.lat]`.
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx:155` — `ROUTE_TRIM_MIN_MOVE_M = 5` provoca recorte y re-serialización de toda la `LineString` cada 5 metros recorridos.

### A-04 — Coste GPU de mapa 3D + `PoiMapLayer` sin `React.memo` y `SymbolLayer` con `allowOverlap`
- `apps/mobile/src/features/pois/components/PoiMapLayer.tsx:35, 192` — Ni `PoiMapLayer` ni `FuelStopHighlightLayer` están envueltos en `React.memo`, y sus handlers `handlePress` (`:109-123, :216-230`) se recrean en cada render.
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx:1285-1292, 1347-1353` — Ambos componentes reciben callbacks inline (`onSelectPoi={(poi) => { void onProposePoiStop?.(poi); }}`), que invalidarían `React.memo` si no se estabilizan con `useCallback`.
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx:309-321` — `partitionPoisForMap(visiblePois, waypoints, acceptedStopPoi)` y `backgroundPois = [...otherPois, ...regularFuelPois]` generan nuevas referencias de array si cambia la referencia de `waypoints` aunque sus IDs/posiciones no hayan variado.
- `apps/mobile/src/features/pois/components/PoiMapLayer.tsx:63-107` — `fuelGeoJson` y `otherGeoJson` serializan todos los POIs recibidos sin recorte por bbox/proximidad ni límite máximo.
- `apps/mobile/src/features/pois/components/PoiMapLayer.tsx:177-178, 279-280` y `apps/mobile/src/features/driving/components/DrivingScreen.tsx:1264, 1381-1382, 1400, 1430-1431, 1450` — Múltiples `SymbolLayer` utilizan `iconAllowOverlap: true`, `iconIgnorePlacement: true` y `textAllowOverlap: true` bajo una cámara 3D con `pitch: TELEMETRY_DEFAULTS.cameraPitchDeg`, incrementando el trabajo de composición OpenGL/ANGLE.

## Root Cause Hypothesis

Los cuatro hallazgos de prioridad Alta tienen causa directa verificable en el código actual: el modo `driving` duplica el watcher GPS nativo (`A-01`), realiza trabajo de asignación de objetos y cálculos de grupo innecesarios en `TelemetryMapController.buildLayers()` (`A-02`), carece de una estructura compartida `{ polyline, cumulativeDistances }` y de búsqueda local por ventana en `projectPointOntoPolyline` (`A-03`), y recompone innecesariamente las capas vectoriales de POIs bajo proyección 3D (`A-04`). Todos se amplifican mutuamente en rutas largas, grupos con múltiples pilotos o emuladores Android con renderizado OpenGL por software. **Confidence: high**.

## Proposed Remediation

**Preferred**: Aplicar las cuatro optimizaciones de forma incremental y segura:

1. **A-01 (Eliminar segundo watcher GPS en `driving`)**:
   - En `DrivingScreen.tsx`, cancelar automáticamente la suscripción a `subscribeToGpsLocation` en cuanto `latestSelfFeatureRef.current` esté disponible (o evitar abrirla cuando `LocationService` ya esté activo en modo `driving` y usar únicamente un lookup puntual de `getLastKnownPositionAsync` como fallback inicial).
   - Asegurar que la limpieza en `useEffect` siempre libere el watcher sin depender de renders adicionales.

2. **A-02 (Dirty check y reducción de asignaciones en `TelemetryMapController`)**:
   - Añadir un estado `dirty` (marcado en `ingestFrame`, `setMembers`, `setRoutePolyline`, `setPeerOpacity`, `setLaggingThresholds`, etc.) y `lastRenderedLayers`. En `tick(nowMs)`, si `!this.dirty && !this.hasActiveAnimations(nowMs) && !this.hasRemoteTracks()`, retornar `this.lastRenderedLayers` directamente sin ejecutar `buildLayers()`.
   - Cuando `remoteTracks.length === 0`, omitir `computeAntiOverlapOffsets` y `filterVisiblePeers`, y devolver `lagging = null` solo si cambió respecto al último valor notificado a `onLaggingAlertChange`.
   - En `buildLayers()`, iterar directamente sobre `this.tracks.values()` al construir la lista para `computeLaggingAlert` en vez de `Array.from(...).map(...)`.

3. **A-03 (Compartir `cumulativeDistances` y búsqueda local `O(1)` amortizada)**:
   - Calcular `{ polyline, cumulativeDistances }` una sola vez al recibir/decodificar la ruta en `App.tsx` (o en `useRouteStore`) y propagar `cumulativeDistances` opcional a `TelemetryMapController.setRoutePolyline`, `LocationService.updateRoute`, `LiveRouteRerouter.updateRoute`, `projectPoisOntoRoute` y `DrivingScreen` (manteniendo cálculo interno como fallback si no se proporciona, para no romper firmas existentes ni tests).
   - Añadir soporte opcional de ventana local (`hintSegmentIndex?: number`, devolviendo `segmentIndex` en `PolylineProjectionResult`) en `projectPointOntoPolyline` (`packages/geo-core/src/linear-referencing.ts`), buscando primero en `[hint - 5, hint + 30]` y cayendo al escaneo completo `O(N)` solo si la distancia lateral supera un umbral razonable (ej. `> 50 m`).
   - Reusar `segmentIndex` dentro de `LocationService`, `LiveRouteRerouter` y `slicePolylineFromPoint` (donde también se puede empezar el slice desde `segmentIndex + 1` en lugar de volver a escanear toda la polilínea).
   - Aumentar `ROUTE_TRIM_MIN_MOVE_M` en `DrivingScreen.tsx` de `5` a `15`–`20` metros.

4. **A-04 (Memoización y optimización de capas de POIs en mapa)**:
   - Envolver `PoiMapLayer` y `FuelStopHighlightLayer` en `React.memo` y estabilizar `handlePress` con `useCallback`.
   - En `DrivingScreen.tsx`, memoizar `handleSelectPoi` con `useCallback` para pasarlo a `PoiMapLayer` y `FuelStopHighlightLayer`.
   - Derivar una clave estable de `waypoints` (por IDs/coordenadas) o memorizar `partitionPoisForMap` para evitar regenerar `backgroundPois` ante nuevas referencias equivalentes.
   - Evaluar (solo si se observa presión real en perfilado GPU) acotar los POIs mostrados en mapa por proximidad al usuario o limitar `SymbolLayer` no críticos.

**Alternatives**:
- Para **A-01**: Eliminar completamente `subscribeToGpsLocation` de `DrivingScreen.tsx` y exponer el último fix conocido desde `LocationService` mediante un método/callback. *Trade-off*: más limpio arquitectónicamente, pero requiere validar el caso en que `DrivingScreen` se renderice en tests/preview sin `LocationService` activo.
- Para **A-03**: Mantener `slicePolylineFromPoint` sin `segmentIndex` y solo subir `ROUTE_TRIM_MIN_MOVE_M` a `25 m`. *Trade-off*: menor cambio en `geo-core`, pero sigue pagando el escaneo `O(N)` en `LocationService` y `LiveRouteRerouter` en cada tick GPS.

**Files likely to change**:
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx`
- `apps/mobile/src/features/driving/services/telemetry-map-controller.ts`
- `apps/mobile/src/features/driving/services/location-service.ts`
- `apps/mobile/src/features/driving/services/live-route-rerouter.ts`
- `apps/mobile/src/App.tsx`
- `apps/mobile/src/features/pois/components/PoiMapLayer.tsx`
- `packages/geo-core/src/linear-referencing.ts`
- `packages/geo-core/src/pois.ts`

**Tests to add or update**:
- Unit tests en `packages/geo-core/src/__tests__/linear-referencing.test.ts`: verificar `segmentIndex` y búsqueda por ventana local en `projectPointOntoPolyline` (caso normal en ruta, retroceso, salto/off-route con fallback completo `O(N)` y consistencia de `slicePolylineFromPoint`).
- Unit tests en `apps/mobile/src/features/driving/__tests__/`: verificar que `TelemetryMapController.tick()` retorna la misma referencia en caché cuando no está *dirty* ni tiene animaciones/remotos, y que no llama redundantemente a `onLaggingAlertChange`.
- Unit test de ciclo de vida del watcher fallback en `DrivingScreen` (o helper asociado) verificando desuscripción al recibir el primer fix de telemetría.
- Test de render/memoización de `PoiMapLayer` y `FuelStopHighlightLayer`.

## Risks & Considerations

- **A-01 (Fallback de centrado inicial)**: Si se desactiva demasiado pronto `subscribeToGpsLocation` antes de que `LocationService` emita su primer fix (p. ej. permisos pendientes o arranque en frío en emulador), el mapa podría tardar unos segundos en centrarse al abrir `driving`.
- **A-03 (Ventana local en polilínea)**: Un `hintSegmentIndex` mal invalidado al cambiar de ruta o en bucles/ida-y-vuelta podría proyectar en el segmento equivocado. Debe resetearse siempre que cambie la referencia/longitud de `routePolyline` y hacer fallback al escaneo completo cuando el punto se aleje de la ventana local.
- **A-03 (API de `geo-core`)**: Los nuevos parámetros opcionales (`hintSegmentIndex`, `cumulativeDistances`) deben ser estrictamente opcionales para preservar compatibilidad hacia atrás con todos los consumidores y tests.
- **A-04 (`allowOverlap` / `pitch`)**: Desactivar `allowOverlap` en los marcadores de piloto (`self`, `leader`, `peers`) podría ocultar motos cercanas en grupo; cualquier cambio visual en `SymbolLayer` o `pitch` debe validarse manualmente en dispositivo/emulador antes de adoptarse.

## Open Questions

- [NEEDS CLARIFICATION: Para `A-01`, ¿se prefiere auto-cancelar `subscribeToGpsLocation` al recibir el primer `selfFeature` de `LocationService`, o eliminarlo por completo de `DrivingScreen` y depender solo de `LocationService`?]
- [NEEDS CLARIFICATION: Para `A-04`, ¿el objetivo en `driving` mantiene `pitch` 3D (`TELEMETRY_DEFAULTS.cameraPitchDeg`) y `allowOverlap` tal cual, limitando la corrección inicial a `React.memo`, callbacks estables y filtrado opcional de POIs lejanos?]
