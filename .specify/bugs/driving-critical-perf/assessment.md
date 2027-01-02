# Bug Assessment: Problemas críticos de rendimiento CPU/RAM y respuesta táctil en modo `driving`

- **Slug**: driving-critical-perf
- **Created**: 2027-01-02
- **Source**: Auditoría interna [`docs/auditoria_rendimiento_cpu_ram_driving.md`](../../../docs/auditoria_rendimiento_cpu_ram_driving.md) (solo hallazgos **Críticos**: `C-01`, `C-02`, `C-03`, `C-04`)
- **Verdict**: valid
- **Severity**: critical

## Report (verbatim or summarized)

Fuente de verdad: [`docs/auditoria_rendimiento_cpu_ram_driving.md`](../../../docs/auditoria_rendimiento_cpu_ram_driving.md). Esta evaluación cubre **únicamente** los 4 problemas clasificados como **Críticos**:

1. **C-01**: Bucle `setInterval(250 ms)` en `DrivingScreen.tsx` que ejecuta `controller.tick()` 4 veces por segundo, enviando `3× setNativeProps(GeoJSON)` y `cameraRef.current?.setCamera({ animationDuration: 200, animationMode: "easeTo" })` continuamente.
2. **C-02**: Suscripción global sin selector a `usePoisStore()` en `DrivingScreen.tsx` combinada con mutaciones incondicionales (`setUserProgressM`, `processDwellSample`, `tickReminder`) en `use-pois-store.ts` cada ~1 s.
3. **C-03**: `App.tsx` suscrito a `ownProgressSM` (se actualiza cada ~1 s al moverse), ejecutando `decodePolyline6(activeRoutePolyline)` síncronamente en el cuerpo del render y pasando closures inline a `<DrivingScreen />`.
4. **C-04**: Gestión de gestos de mapa defectuosa: `onTouchStart`/`onTouchMove` y `onRegion*Change` invocan `handleManualInteraction()` (`setState` + timers) sin guarda idempotente, `<MapLibreGL.Camera />` se desmonta durante el gesto en modo `"free"`, y `handleMapLongPress` no descarta eventos producidos tras un arrastre.

*(Los hallazgos de prioridad Alta `A-01..A-04`, Media `M-01..M-04` y Baja `B-01..B-02` quedan deliberadamente fuera del alcance de este assessment.)*

## Symptom

Durante el modo `driving`, el consumo de CPU, RAM/GC y GPU se dispara de forma sostenida y el emulador se ralentiza progresivamente. La latencia resultante al arrastrar el mapa hace que gestos de paneo se interpreten como pulsaciones largas (`onLongPress`), abriendo accidentalmente la tarjeta de "Añadir parada". Se espera que la navegación actualice únicamente los nodos nativos necesarios cuando cambian los datos reales, que el árbol React de `App`/`DrivingScreen` permanezca aislado de los ticks GPS, y que los arrastres del mapa sean fluidos sin disparar falsos `onLongPress`.

## Reproduction

1. Iniciar la app en un emulador Android y entrar en modo `driving` con una ruta activa (preferiblemente con líder o en solitario con capacidad de añadir waypoints).
2. Dejar la sesión corriendo en movimiento simulado o estático mientras se observa el hilo JS / CPU / memoria (React Native DevTools Profiler o `adb shell dumpsys gfxinfo`).
   - Se observan re-renders globales de `App` y `DrivingScreen` cada ~1 s (ticks de `ownProgressSM` + mutaciones incondicionales de `usePoisStore`) y 4 envíos GeoJSON/s desde el `setInterval(250 ms)`.
3. Realizar múltiples arrastres lentos sobre el mapa (>500–600 ms manteniendo el dedo durante el movimiento).
   - `onTouchStart` llama a `handleManualInteraction()` → `setCameraMode("free")` desmontando `<MapLibreGL.Camera />` en mitad del gesto, `onTouchMove` repite `setState`/timers y `handleMapLongPress` no comprueba si hubo desplazamiento previo, pudiendo abrir la tarjeta de "Añadir parada".
4. [NEEDS CLARIFICATION: Confirmar si los falsos `onLongPress` ocurren también en dispositivo físico o solo bajo la latencia del emulador Android con renderizado OpenGL por software.]

## Suspected Code Paths

Contrastados contra el código actual (con las líneas exactas verificadas; algunos números de línea en la auditoría están desplazados unas líneas respecto al archivo actual):

### C-01 — Bucle `setInterval(250 ms)` y `easeTo` continuo
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx:849-895` — `useEffect` que ejecuta `setInterval(() => applyLayers(controller.tick()), 250)` de forma incondicional. En cada tick invoca `setNativeProps({ shape })` en las 3 `ShapeSource` (`self`, `leader`, `peers`) sin *dirty check* por capa, y llama a `moveCameraToSelf` si `canFollowCamera()`.
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx:422-444` — `applyCameraTarget` invoca `cameraRef.current?.setCamera({ ..., animationDuration: 200, animationMode: "easeTo" })`. Re-disparar una animación de 200 ms cada 250 ms mantiene el loop de renderizado 3D activo permanentemente.
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx:149-160` — `hasCameraTargetChanged` usa umbrales estrictos (`latDiff > 1e-5 || lngDiff > 1e-5 || zoomDiff >= 0.05 || headingDiff >= 2`).
- `apps/mobile/src/features/driving/services/telemetry-map-controller.ts:334-352` — `tick()` llama `this.buildLayers(currentMs)` **y** además dispara `this.onRenderLayers?.(layers)` y devuelve `layers` (duplicando el despacho si hubiera suscriptor).

### C-02 — Suscripción global a `usePoisStore()` + mutaciones incondicionales cada ~1 s
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx:198` *(auditoría: línea 183)* — `const poisState = poisStoreHook ? poisStoreHook() : null;` suscribe el componente completo `DrivingScreen` a **cualquier** mutación de `usePoisStore`.
- `apps/mobile/src/features/pois/store/use-pois-store.ts:258-260` — `setUserProgressM(progressM)` ejecuta `set({ userProgressM: Math.max(0, progressM) })` sin comprobar si el valor cambió (invocado tanto en `App.tsx:852` con `frame.progress_s_m` como en `App.tsx:1039` con `ownProgressSM`).
- `apps/mobile/src/features/pois/store/use-pois-store.ts:469-493` — `processDwellSample` ejecuta `set(patch)` siempre. Además, `evaluateDwellSample` (`apps/mobile/src/features/pois/services/refuel-detector.ts:50-61,120-131`) **siempre** construye y devuelve un objeto `DwellDetectorState` nuevo, incluso cuando `!input.acceptedStopPoi || !isSlowEnough`.
- `apps/mobile/src/features/pois/store/use-pois-store.ts:411-417` — `tickReminder` ejecuta `set({ reminder: res.state })` incluso cuando `evaluateReminderTick` (`apps/mobile/src/features/pois/services/reminder-engine.ts:89-91,125-135`) devuelve exactamente la misma referencia `state` sin cambios (`didTrigger === false && didTimeout === false`).
- `apps/mobile/src/App.tsx:852-860` y `apps/mobile/src/App.tsx:1039-1050` — Ambas vías disparan mutaciones incondicionales de `usePoisStore` en cada cambio de `progress_s_m` / `ownProgressSM` (cada ~1 s en movimiento).

### C-03 — `App.tsx` suscrito a `ownProgressSM` + `decodePolyline6` en render + props inline
- `apps/mobile/src/App.tsx:460` *(auditoría: línea 421)* — `const ownProgressSM = useDrivingStore((s) => s.ownProgressSM);` provoca re-renders del componente raíz `App` cada vez que el progreso redondeado al metro (`use-driving-store.ts:137-155`) cambia.
- `apps/mobile/src/App.tsx:1399-1401` *(auditoría: línea 1383)* — `decodePolyline6(activeRoutePolyline)` se ejecuta síncronamente dentro del cuerpo del render en cada re-render de `App` en modo `driving`, generando un nuevo array de objetos `{ lat, lng }`. (Además, en `App.tsx:566` existe otra llamada a `decodePolyline6`.)
- `apps/mobile/src/App.tsx:1435-1522` — Los callbacks `onProposePoiStop`, `onToggleExclusion`, `onChangeDestination`, `onAddWaypoint`, `onRemoveWaypoint`, `onBackToLobby` y `onEndTrip` se crean como closures inline en cada render, invalidando memoizaciones y referencias en `<DrivingScreen />`.

### C-04 — Gestión de gestos, desmontaje de `<MapLibreGL.Camera />` y `onLongPress` sin guarda
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx:970-993` — `onTouchStart` y `onTouchMove` invocan `handleManualInteraction()` en **cada evento táctil**.
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx:559-574` — `handleManualInteraction()` llama incondicionalmente a `setFocusRequest(null)`, `clearRecenterTimer()` y `setCameraMode("free")`, aunque `cameraMode` ya sea `"free"` e `isFollowingRef.current` ya sea `false`.
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx:1012-1027` — `onRegionWillChange`, `onRegionIsChanging` y `onRegionDidChange` vuelven a invocar `handleManualInteraction()` cuando `isUserTouchingRef.current || isGenuineUserGesture(feature?.properties)`.
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx:1031-1044` — `{cameraMode === "follow" || focusRequest !== null ? <MapLibreGL.Camera ... /> : null}` desmonta el nodo nativo de cámara al pasar a `"free"` (el comentario en `DrivingScreen.tsx:476` explica que se hizo originalmente para limpiar una prop `stop` obsoleta en Fabric, aunque actualmente `<MapLibreGL.Camera />` solo usa `defaultSettings` y `ref`).
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx:382-401` *(auditoría: líneas 354-372)* — `handleMapLongPress` solo comprueba `isLeader`, callbacks y geometría `Point`, sin verificar si hubo paneo/desplazamiento reciente ni si la región del mapa estaba cambiando.

## Root Cause Hypothesis

La separación imperativa diseñada para aislar los ticks GPS de React mediante `TelemetryMapController` está rota en cuatro puntos simultáneos que se retroalimentan: (1) `App.tsx` y `DrivingScreen.tsx` reciben re-renders completos cada ~1 s debido a `ownProgressSM` y mutaciones sin guarda en `usePoisStore`, (2) cada re-render de `App` decodifica de nuevo toda la polilínea e invalida referencias y memos en `DrivingScreen`, (3) un `setInterval` fijo de 250 ms serializa 3 `FeatureCollection` GeoJSON completas y relanza `easeTo(200 ms)` 4 veces/s aunque no haya cambios, y (4) durante un gesto táctil, `onTouchStart`/`onTouchMove` ejecutan `setState`/timers repetidamente mientras desmontan `<MapLibreGL.Camera />` en Fabric y `onLongPress` carece de guarda anti-paneo. **Confidence: high** (todos los mecanismos fueron confirmados directamente en el código actual).

## Proposed Remediation

**Preferred**: Aplicar las cuatro correcciones de forma coordinada manteniendo la compatibilidad funcional:

1. **C-04 (Gestos y estabilidad de cámara)**:
   - Mantener `<MapLibreGL.Camera />` montado permanentemente (ya no recibe prop declarativa `stop`, solo `defaultSettings` inicial y comandos imperativos vía `cameraRef.current?.setCamera(...)`). Verificar en Android/Fabric que no haya *snap-back* al arrastrar antes de darlo por cerrado.
   - Hacer `handleManualInteraction()` idempotente: si `!isFollowingRef.current && useDrivingStore.getState().cameraMode === "free"`, actualizar únicamente `userInteractionLockUntilRef.current` sin llamar a `setFocusRequest(null)`, `clearRecenterTimer()` ni `setCameraMode("free")` (y evitar re-armar el timer en `onTouchMove` mientras `isUserTouchingRef.current` sea `true`).
   - Añadir guarda anti-falso `onLongPress` usando coordenadas de toque inicial (`pageX`/`pageY` en `onTouchStart` vs. `onTouchMove` con umbral ~12–16 px) y un timestamp `lastRegionChangeAtRef` actualizado en `onRegionIsChanging`; descartar `handleMapLongPress` si hubo paneo significativo o cambio de región en los últimos ~300 ms.

2. **C-02 (Guardas en `usePoisStore` y selectores atómicos)**:
   - En `use-pois-store.ts`:
     - `setUserProgressM`: cuantizar (p. ej., `Math.round(Math.max(0, progressM) / 25) * 25`) y retornar sin llamar a `set()` si no cambió respecto a `get().userProgressM`.
     - `processDwellSample`: comparar los campos de `dwellState` antes y después (o no llamar a `set()` si no hay `acceptedStopPoi` y ya está en estado inicial, ni hubo `emitStopCompleted`/`emitRefuelPrompt`).
     - `tickReminder`: no llamar a `set()` si `res.state === get().reminder` (cuando no hay trigger ni timeout).
   - En `DrivingScreen.tsx`: reemplazar `poisStoreHook()` sin selector por selectores atómicos (o aislar la suscripción de Top 3 / POIs en subcomponentes contenedores) y acciones estables obtenidas vía `getState()` o selectores individuales.

3. **C-03 (Aislar `ownProgressSM`, memoizar ruta y estabilizar callbacks en `App.tsx`)**:
   - Eliminar la suscripción reactiva a `ownProgressSM` del cuerpo de `App.tsx` (mover el cálculo de `currentDistanceKm` / `currentFuelPct` al propio `DrivingScreen` o a un hook/contenedor hijo aislado, y leer `useDrivingStore.getState().ownProgressSM` en los effects/timers).
   - Memoizar `decodedRoute` con `useMemo(() => activeRoutePolyline ? decodePolyline6(activeRoutePolyline) : [], [activeRoutePolyline])`.
   - Estabilizar con `useCallback` los handlers pasados a `<DrivingScreen />` (`onProposePoiStop`, `onToggleExclusion`, `onChangeDestination`, `onAddWaypoint`, `onRemoveWaypoint`, `onBackToLobby`, `onEndTrip`).

4. **C-01 (Eliminar polling fijo de 250 ms y `easeTo` redundante)**:
   - Sustituir el `setInterval(..., 250)` incondicional en `DrivingScreen.tsx` por suscripción a los renders reales de `TelemetryMapController` (vía `onRenderLayers`), ejecutando un ticker periódico únicamente mientras exista animación activa (interpolación de `self`, recuperación o *Dead Reckoning*).
   - Aplicar *dirty check* por capa antes de llamar a `setNativeProps({ shape })` en `self`, `leader` y `peers`.
   - Relajar `hasCameraTargetChanged` (ej. `latDiff > 2e-5 || lngDiff > 2e-5 || zoomDiff >= 0.1 || headingDiff >= 3`) y alinear `animationDuration` de `easeTo` con la cadencia real del GPS (~800–1000 ms) para evitar animación 3D perpetua.

**Alternatives**:
- Para C-02, usar `useShallow` sobre un subconjunto mínimo de `usePoisStore` en `DrivingScreen` en lugar de subcomponentes contenedores. *Trade-off*: cambio más pequeño en el árbol JSX, aunque cambios en `pois` seguirán re-renderizando `DrivingScreen`.
- Para C-01, mantener un `setInterval` pero subirlo a 1000 ms y añadir *skip* cuando el controlador indique que está inactivo. *Trade-off*: más simple, pero sigue despertando el hilo JS en reposo y añade latencia a las interpolaciones de `self`.

**Files likely to change**:
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx`
- `apps/mobile/src/features/driving/services/telemetry-map-controller.ts`
- `apps/mobile/src/features/pois/store/use-pois-store.ts`
- `apps/mobile/src/App.tsx`

**Tests to add or update**:
- `apps/mobile/src/features/pois/__tests__/use-pois-store.test.ts`: verificar que `setUserProgressM`, `processDwellSample` y `tickReminder` **no** notifican suscriptores (`store.subscribe`) cuando no hay cambios reales o dentro de la misma cuantización.
- `apps/mobile/src/features/driving/__tests__/telemetry-map-controller.test.ts`: verificar que `tick()` no emite actualizaciones redundantes cuando no hay interpolaciones/DR activos y que mantiene el comportamiento correcto cuando sí hay animaciones o nuevos frames.
- Pruebas unitarias (si aplica) para la guarda anti-falso `onLongPress` y la idempotencia de `handleManualInteraction` (extraídas como helpers puros si resulta conveniente).

## Risks & Considerations

- **Comportamiento de `<MapLibreGL.Camera />` en Fabric**: El comentario en `DrivingScreen.tsx:476` advierte que la cámara se desmontaba en modo `"free"` para limpiar una prop `stop` obsoleta en Fabric. Aunque `<MapLibreGL.Camera />` hoy no declara `stop`, debe verificarse manualmente en Android (emulador y, si es posible, dispositivo real) que arrastrar el mapa en `"free"` no provoca *snap-back*.
- **Cuantización de `userProgressM` (C-02)**: Cuantizar a pasos de 25 m afecta el orden/distancia mostrada en Top 3 y el disparo del recordatorio por km en ±12.5 m (aceptable frente a la resolución GPS y el umbral de `refuel-detector` / `reminder-engine`). Confirmar que `processDwellSample` y `locationService` siguen recibiendo el `progress_s_m` exacto del frame.
- **Doble despacho de `onRenderLayers` (C-01)**: Al cambiar `DrivingScreen` para suscribirse a `onRenderLayers`, asegurar que `controller.tick()` no llame simultáneamente dos veces a `applyLayers` (una vía callback y otra vía valor de retorno).
- **Guardas de `onLongPress` (C-04)**: Un umbral de movimiento demasiado bajo podría bloquear pulsaciones largas legítimas en dedos con ligero temblor; mantener ~12–16 px y una ventana temporal corta (~300 ms tras fin de cambio de región).

## Open Questions

- [NEEDS CLARIFICATION: ¿El síntoma de falso `onLongPress` al arrastrar se ha reproducido también en un dispositivo Android físico o únicamente en el emulador?]
- [NEEDS CLARIFICATION: ¿Se desea cuantizar `setUserProgressM` a 25 m (como sugiere la auditoría) o a un paso distinto (p. ej. 10 m o 50 m)?]
- [NEEDS CLARIFICATION: ¿Confirmas si `<MapLibreGL.Camera />` debe mantenerse montado permanentemente validándolo manualmente en Android/Fabric contra posibles *snap-backs*?]
