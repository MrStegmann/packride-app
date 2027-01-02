# Auditoría de Rendimiento Móvil (CPU, RAM y Respuesta Táctil) — Modo `driving`

**Fecha:** 2027-01-02  
**Ámbito:** `apps/mobile` (`@packride/mobile`, React Native 0.79.6, Expo 53, `@maplibre/maplibre-react-native` ^10.1.3, Zustand 5) y `packages/geo-core`  
**Síntoma reportado:** Consumo drástico de recursos durante el modo `driving`. El emulador se ralentiza progresivamente y tarda en responder a las interacciones táctiles, llegando a confundir arrastres/paneos sobre el mapa con pulsaciones largas (*long press* → abrir tarjeta "Añadir parada").

---

## 1. Diagnóstico Ejecutivo y Causa del Síntoma

El modo `driving` fue diseñado con una buena intención arquitectónica (`TelemetryMapController` imperativo fuera de React), pero en la práctica **esa separación está rota en varios puntos críticos**. En lugar de aislar las actualizaciones de alta frecuencia en el hilo nativo, la aplicación provoca una **tormenta continua de re-renders en cascada, serialización GeoJSON por el bridge/Fabric, doble seguimiento GPS concurrente y desmontaje/remontaje del nodo `<MapLibreGL.Camera />` en mitad de un gesto táctil**.

### Por qué un arrastre se confunde con un "mantener pulsado" (`onLongPress`)

En Android/MapLibre, un *long press* se dispara cuando el dedo permanece sobre la pantalla más de ~500 ms sin que el *gesture recognizer* nativo detecte suficiente desplazamiento (*touch slop*) y cancele el temporizador. En PackRide convergen tres factores que disparan este fallo:

1. **Bloqueo del hilo JS y caídas de FPS (>500 ms por frame):** los re-renders globales cada 1 s desde `App.tsx`, el `setInterval` cada 250 ms en `DrivingScreen.tsx` y los cálculos `O(N)` de polilínea saturan el hilo JS y el bridge.
2. **Desmontaje de `<MapLibreGL.Camera />` en mitad del toque:** `onTouchStart` llama a `handleManualInteraction()` → `setCameraMode("free")` → desmonta `<MapLibreGL.Camera />` (`DrivingScreen.tsx:1030`) mientras el dedo aún está arrastrando. Fabric ejecuta una mutación estructural del árbol de vistas nativo durante el gesto, interrumpiendo el flujo de eventos de movimiento.
3. **Ausencia de protección en `onLongPress`:** `handleMapLongPress` (`DrivingScreen.tsx:354-372`) no descarta eventos si el usuario estaba arrastrando o si el mapa estaba en transición reciente.

```mermaid
flowchart TD
    GPS1["LocationService (1 Hz, BestForNavigation)"] --> OLF["App.tsx onLocalFrame"]
    GPS2["subscribeToGpsLocation (1 Hz, High)"] --> DS_FB["DrivingScreen fallback marker"]
    OLF --> PS1["usePoisStore.setUserProgressM (set incondicional)"]
    OLF --> PS2["usePoisStore.processDwellSample (set incondicional)"]
    OLF --> DS_HUD["useDrivingStore.setHudTelemetry (ownProgressSM)"]
    DS_HUD --> APP_RR["Re-render COMPLETO de App.tsx (cada 1 s)"]
    APP_RR --> DEC["decodePolyline6 en render body + nuevas props inline"]
    PS1 --> DS_RR["Re-render COMPLETO de DrivingScreen (sin selector)"]
    PS2 --> DS_RR
    DEC --> DS_RR
    INT["setInterval 250 ms (4 Hz)"] --> CTRL["TelemetryMapController.tick()"]
    CTRL --> NP["3x setNativeProps(GeoJSON) + setCamera(easeTo 200 ms)"]
    DS_RR --> ML["Reconstrucción GeoJSON + re-render capas MapLibre/SVG"]
    NP --> ML
    ML --> STALL["Saturación CPU/RAM/GPU + Desmontaje Camera en onTouchStart"]
    STALL --> LP["Falso onLongPress ('Añadir parada') durante arrastre"]
```

---

## 2. Resumen Priorizado de Candidatos

| ID | Candidato | Ubicación | Prioridad | Impacto principal |
| :--- | :--- | :--- | :--- | :--- |
| **C-01** | Bucle `setInterval(250 ms)` con `buildLayers()`, `3× setNativeProps` y `setCamera(easeTo)` continuos | [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L849-L891) | **Crítico** | CPU, GPU (3D 50°), Bridge, RAM/GC |
| **C-02** | Suscripción sin selector a `usePoisStore()` + mutaciones incondicionales cada 1 s | [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L183), [use-pois-store.ts](file:///d:/Github/PackRide/apps/mobile/src/features/pois/store/use-pois-store.ts#L257-L259) | **Crítico** | Re-renders en cascada, CPU, GC |
| **C-03** | `App.tsx` suscrito a `ownProgressSM` + `decodePolyline6` en el cuerpo del render + props inline | [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L421), [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L1383-L1522) | **Crítico** | CPU, RAM/GC, Re-renders globales |
| **C-04** | Gestión de gestos: `onTouchMove`/`onRegionIsChanging` disparan `setState` + desmontaje de `<MapLibreGL.Camera />` + `onLongPress` sin guarda | [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L354-L372), [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L965-L1044) | **Crítico** | Latencia táctil, falsos *long press* |
| **A-01** | Doble suscripción GPS simultánea de alta precisión | [location-service.ts](file:///d:/Github/PackRide/apps/mobile/src/features/driving/services/location-service.ts#L310-L370), [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L808-L832), [current-location.ts](file:///d:/Github/PackRide/apps/mobile/src/features/route-planning/services/current-location.ts#L179-L189) | **Alto** | CPU, batería, IPC nativo Android |
| **A-02** | Asignaciones masivas por frame y recálculo sin *dirty check* en `TelemetryMapController` | [telemetry-map-controller.ts](file:///d:/Github/PackRide/apps/mobile/src/features/driving/services/telemetry-map-controller.ts#L346-L561) | **Alto** | RAM, presión sobre el GC de Hermes |
| **A-03** | Decodificación y proyección `O(N)` de polilínea redundantes (hasta 7× por actualización) | [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L511-L535), [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L251-L300), [linear-referencing.ts](file:///d:/Github/PackRide/packages/geo-core/src/linear-referencing.ts#L77-L152) | **Alto** | CPU, RAM, *stalls* en rutas largas |
| **A-04** | Renderizado continuo de `DrivingScreen` en mapa 3D (`pitch 50°`) + `PoiMapLayer` sin `React.memo` y `SymbolLayer` con `allowOverlap` | [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L1061-L1249), [PoiMapLayer.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/pois/components/PoiMapLayer.tsx#L35-L286) | **Alto** | GPU/OpenGL ES del emulador, CPU |
| **M-01** | `SpeedLimitService` consulta HTTP POST `verbose: true` a Valhalla `/locate` cada 2.5 s / 25 m | [speed-limit-service.ts](file:///d:/Github/PackRide/apps/mobile/src/features/driving/services/speed-limit-service.ts#L10-L12), [speed-limit-service.ts](file:///d:/Github/PackRide/apps/mobile/src/features/driving/services/speed-limit-service.ts#L285-L331) | **Medio** | CPU (JSON parse), red, GC |
| **M-02** | `refreshPoiRouteDistances` cada 15 s / 150 m muta todo el array `pois` | [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L830-L845), [use-pois-store.ts](file:///d:/Github/PackRide/apps/mobile/src/features/pois/store/use-pois-store.ts#L397-L409) | **Medio** | Re-renders de mapa, red |
| **M-03** | Subcomponentes HUD y SVG sin `React.memo` (`Top3Widget`, `TripSummaryPanel`, `SpeedLimitBadge`) | [Top3Widget.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/pois/components/Top3Widget.tsx#L183-L236), [TripSummaryPanel.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/TripSummaryPanel.tsx#L126-L270), [SpeedLimitBadge.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/SpeedLimitBadge.tsx#L13-L32) | **Medio** | CPU (reconciliación React y `react-native-svg`) |
| **M-04** | `syncMapHeading` actualiza estado React (`setMapHeadingDeg`) en cada `onRegionIsChanging` | [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L560-L574), [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L1006-L1027) | **Medio** | Frame drops durante arrastre/rotación |
| **B-01** | Doble validación Zod (`TelemetryFrameDTOSchema.safeParse`) en envío y recepción | [telemetry-channel.ts](file:///d:/Github/PackRide/apps/mobile/src/features/driving/services/telemetry-channel.ts#L63-L108) | **Bajo** | CPU en grupos grandes |
| **B-02** | `tickReminder` duplicado (efecto por `ownProgressSM` + `setInterval(5_000)`) | [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L1018-L1035), [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L1072-L1102) | **Bajo** | CPU, mutaciones de estado innecesarias |

---

## 3. Análisis Detallado y Plan de Mejoras por Candidato

### Nivel: Crítico

---

#### C-01 — Bucle `setInterval(250 ms)` en `DrivingScreen.tsx`
- **Archivo:** [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L849-L891) y [applyCameraTarget](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L407-L426)
- **Por qué es un candidato:**
  - Ejecuta `controller.tick()` **4 veces por segundo** de forma incondicional, incluso cuando el dispositivo está quieto o en un emulador sin movimiento.
  - En cada tick llama 3 veces a `ShapeSource.setNativeProps({ shape })` (`self`, `leader`, `peers`), serializando y enviando 3 `FeatureCollection` GeoJSON completas desde JS al hilo nativo de MapLibre.
  - Además, cuando `canFollowCamera()` es verdadero, llama a `cameraRef.current?.setCamera({ ... animationDuration: 200, animationMode: "easeTo" })`. Una animación de 200 ms re-disparada cada 250 ms mantiene el motor gráfico 3D de MapLibre en **renderizado continuo permanente**, disparando el uso de CPU/GPU del emulador.
- **Plan de mejora:**
  1. Sustituir el `setInterval` fijo de 250 ms por una suscripción al callback `onRenderLayers` de `TelemetryMapController`, ejecutando un tick periódico **solo cuando existan animaciones activas** (interpolación de `self`, recuperación o *Dead Reckoning* en marcha).
  2. Emitir `setNativeProps` únicamente para la capa (`self`, `leader`, `peers`) cuyo contenido haya cambiado realmente.
  3. Aumentar el umbral de `hasCameraTargetChanged` (ej. `latDiff > 2e-5 || lngDiff > 2e-5 || headingDiff >= 3 || zoomDiff >= 0.1`) y desacoplar el `easeTo` para que coincida con la cadencia real del GPS (`~800–1000 ms`) o usar `animationDuration` acorde al intervalo real.
- **Por qué va a mejorar:** Elimina hasta un 75–90 % de las serializaciones JS→Nativo innecesarias y deja descansar el loop de rasterización OpenGL/ANGLE cuando no hay cambios reales en la posición o el rumbo.

---

#### C-02 — Suscripción global a `usePoisStore()` + mutaciones incondicionales cada 1 s
- **Archivos:** [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L183), [use-pois-store.ts](file:///d:/Github/PackRide/apps/mobile/src/features/pois/store/use-pois-store.ts#L257-L259), [use-pois-store.ts](file:///d:/Github/PackRide/apps/mobile/src/features/pois/store/use-pois-store.ts#L417-L423), [use-pois-store.ts](file:///d:/Github/PackRide/apps/mobile/src/features/pois/store/use-pois-store.ts#L468-L493), [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L850-L858)
- **Por qué es un candidato:**
  - En `DrivingScreen.tsx:183` se ejecuta `const poisState = poisStoreHook ? poisStoreHook() : null;` **sin selector**. En Zustand, llamar al hook sin selector suscribe el componente completo a **cualquier** mutación de cualquier campo del store.
  - En `use-pois-store.ts`:
    - `setUserProgressM(progressM)` hace `set({ userProgressM: ... })` sin comprobar si cambió (y en `App.tsx` se llama con el valor bruto `frame.progress_s_m` cada 1 s).
    - `processDwellSample(...)` hace `set({ dwellState: res.state })` **siempre**, aunque `!input.acceptedStopPoi || !isSlowEnough` devuelva un nuevo objeto inicial vacío cada segundo.
    - `tickReminder(...)` hace `set({ reminder: res.state })` aunque `res.state === get().reminder`.
  - Resultado: **2 a 3 re-renders completos garantizados de `DrivingScreen` (más todas sus capas de mapa y widgets) cada segundo**, aunque no haya ningún POI ni recordatorio activo.
- **Plan de mejora:**
  1. Añadir guardas de igualdad en `use-pois-store.ts`:
     - `setUserProgressM`: cuantizar a pasos (ej. `Math.round(progressM / 25) * 25`) y retornar sin `set()` si no cambió.
     - `processDwellSample`: no llamar a `set()` si el estado anterior y el nuevo son equivalentes (o si no hay `acceptedStopPoi` y `dwellState` ya está en estado inicial).
     - `tickReminder`: no llamar a `set()` si `res.state === current` y `!res.didTrigger`.
  2. Eliminar la llamada sin selector `poisStoreHook()` en `DrivingScreen.tsx` y sustituirla por **selectores atómicos** (`usePoisStore((s) => s.acceptedStopPoi)`, `usePoisStore((s) => s.pois)`, etc.) o encapsular la lógica de POIs/Top3/Reminder en componentes hijos aislados (`DrivingTop3Container`, `DrivingReminderContainer`, `DrivingPoisLayerContainer`).
  3. Usar `useShallow` de `zustand/react/shallow` donde se seleccionen varios valores primitivos.
- **Por qué va a mejorar:** Rompe el acoplamiento entre los ticks de GPS y el árbol de renderizado de `DrivingScreen`, reduciendo los re-renders de ~2–3/s continuos a solo cuando cambian datos visibles relevantes (una parada nueva, cambio de categoría, o cada 25–50 m para el Top 3).

---

#### C-03 — `App.tsx` suscrito a `ownProgressSM` + `decodePolyline6` en render + props inline
- **Archivo:** [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L421), [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L1383-L1522)
- **Por qué es un candidato:**
  - `App.tsx` es el componente raíz y se suscribe a `ownProgressSM` (`line 421`), que cambia **cada 1 segundo** mientras el usuario se mueve (porque `useDrivingStore.setHudTelemetry` redondea al metro).
  - En cada re-render de `App.tsx`:
    - Ejecuta `decodePolyline6(activeRoutePolyline)` **síncronamente en el render body** (`line 1383`), creando un array totalmente nuevo de objetos `{ lat, lng }`.
    - Recrea las funciones `onProposePoiStop`, `onToggleExclusion`, `onChangeDestination`, `onAddWaypoint`, `onBackToLobby`, `onEndTrip` como closures inline.
  - Al pasar referencias nuevas de `routePolyline` y callbacks a `<DrivingScreen />`, se invalidan los `useMemo` y `useCallback` internos de `DrivingScreen` (como `computeCumulativeDistances(routePolyline)` en `line 251` y `routeGeoJson` en `line 287`).
- **Plan de mejora:**
  1. Eliminar la suscripción a `ownProgressSM` de `App.tsx`; mover el cálculo de autonomía/recordatorio y `currentDistanceKm` a un *effect/componente* aislado o leerlo con `useDrivingStore.getState().ownProgressSM` dentro del timer existente.
  2. Memoizar `decodedRoute` con `useMemo(() => activeRoutePolyline ? decodePolyline6(activeRoutePolyline) : [], [activeRoutePolyline])` (o almacenarlo ya decodificado en `useRouteStore` una sola vez al recibir la ruta).
  3. Estabilizar todos los handlers pasados a `DrivingScreen` con `useCallback`.
- **Por qué va a mejorar:** `App.tsx` deja de re-renderizarse cada segundo, desaparece la decodificación de polilínea en cada frame, y los `useMemo` internos de `DrivingScreen` vuelven a ser efectivos.

---

#### C-04 — Gestos de mapa defectuosos: `setState` en `onTouchMove`/`onRegionIsChanging`, desmontaje de `<MapLibreGL.Camera />` y `onLongPress` sin guarda
- **Archivo:** [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L354-L372), [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L522-L537), [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L965-L1044)
- **Por qué es un candidato:**
  - `onTouchStart` y `onTouchMove` invocan `handleManualInteraction()` en **cada evento táctil**. Esto llama repetidamente a `clearRecenterTimer()`, `setCameraMode("free")`, `setFocusRequest(null)` y `scheduleAutoRecenter()`.
  - `cameraMode === "follow" || focusRequest !== null ? <MapLibreGL.Camera .../> : null` (`line 1030`) **desmonta la vista nativa de cámara** en mitad del gesto táctil en Android/Fabric.
  - `handleMapLongPress` (`line 354`) no verifica si hubo desplazamiento reciente (`lastTouchMoveAtRef`), ni si el mapa está en `onRegionIsChanging`, por lo que cualquier *frame stall* >500 ms durante un arrastre convierte el toque en "Añadir parada".
- **Plan de mejora:**
  1. **No desmontar `<MapLibreGL.Camera />` durante el gesto:** mantener `<MapLibreGL.Camera />` montado permanentemente y controlar el seguimiento estrictamente por `ref` (`setCamera`) + `isFollowingRef` (sin pasar prop `stop` declarativa que cause *snap-back* en Fabric).
  2. **Debouncer/idempotencia en `handleManualInteraction()`:** en `onTouchMove`, si `!isFollowingRef.current` ya está activo y el estado `cameraMode` ya es `"free"`, hacer *early return* inmediato (solo actualizar `userInteractionLockUntilRef.current` sin llamar a `setCameraMode`, `setFocusRequest` ni `clearTimeout/setTimeout`).
  3. **Guarda anti-falso `onLongPress`:** registrar `touchStartPosRef` / `didPanSignificantlyRef` en `onTouchStart`/`onTouchMove` (umbral ~12–16 px) y un `lastRegionChangeAtRef`. En `handleMapLongPress`, ignorar el evento si `didPanSignificantlyRef.current` es `true` o si el mapa se desplazó en los últimos 300 ms.
- **Por qué va a mejorar:** Elimina la mutación estructural del árbol Fabric en mitad del arrastre, suprime las decenas de llamadas a `setState`/timers por segundo durante un *pan*, y **resuelve directamente el síntoma de añadir paradas accidentalmente al arrastrar**.

---

### Nivel: Alto

---

#### A-01 — Doble watcher GPS simultáneo de alta precisión
- **Archivos:** [location-service.ts](file:///d:/Github/PackRide/apps/mobile/src/features/driving/services/location-service.ts#L310-L370), [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L808-L832), [current-location.ts](file:///d:/Github/PackRide/apps/mobile/src/features/route-planning/services/current-location.ts#L179-L189)
- **Por qué es un candidato:**
  - Durante el modo `driving`, `LocationService` ya mantiene un *Foreground Service* o `watchPositionAsync` con `Location.Accuracy.BestForNavigation` y `timeInterval: 1000, distanceInterval: 0`.
  - Al mismo tiempo, `DrivingScreen.tsx` monta `subscribeToGpsLocation()`, que abre un **segundo** `watchPositionAsync` con `Location.Accuracy.High`, `timeInterval: 1000, distanceInterval: 1`.
  - Ambos compiten por el *LocationProvider* del emulador/Android, duplicando eventos IPC, wakes de JS y consumo de CPU/batería.
- **Plan de mejora:**
  1. Eliminar `subscribeToGpsLocation` de `DrivingScreen.tsx` cuando `LocationService` esté activo (o desuscribirlo automáticamente en cuanto `latestSelfFeatureRef.current` exista / se reciba el primer fix de `LocationService`).
  2. Unificar el fallback inicial usando `Location.getLastKnownPositionAsync()` una sola vez desde `LocationService`.
- **Por qué va a mejorar:** Reduce exactamente a la mitad el tráfico IPC nativo de geolocalización y el procesamiento de muestras GPS en el hilo principal.

---

#### A-02 — Asignaciones masivas por tick en `TelemetryMapController`
- **Archivo:** [telemetry-map-controller.ts](file:///d:/Github/PackRide/apps/mobile/src/features/driving/services/telemetry-map-controller.ts#L346-L561)
- **Por qué es un candidato:**
  - En cada llamada a `buildLayers()`, se asignan nuevos arrays (`onlinePeerSpeedsKmh`, `remoteTracks`, `visibleRemotes`, `selfFeatures`, `leaderFeatures`, `peerFeatures`), un nuevo `Map` de offsets, copias de tracks (`...t`), nuevos objetos GeoJSON `Feature`, y `Array.from(this.tracks.values()).map(...)` para `computeLaggingAlert`.
  - Aunque `this.tracks` solo tenga 1 elemento (`self`) o esté en reposo, genera basura constantemente en el heap de Hermes, disparando pausas periódicas de *Garbage Collection* (GC).
  - Además, llama a `this.onLaggingAlertChange?.(lagging)` en cada tick aunque ya esté protegido en el store.
- **Plan de mejora:**
  1. Añadir un flag de *dirty state* y retornar las mismas referencias en caché si no han llegado frames nuevos, no hay `recoveryTransition` activa y no hay miembros en estado `dead_reckoning`.
  2. Saltar el cálculo de `computeAntiOverlapOffsets` y `computeLaggingAlert` cuando `remoteTracks.length === 0` (conducción en solitario) o limitarlo a 1 Hz en lugar de 4 Hz.
  3. Evitar `Array.from(...).map(...)` iterando directamente sobre `this.tracks.values()`.
- **Por qué va a mejorar:** Reduce drásticamente la tasa de *allocations/s* en Hermes y las pausas de GC durante sesiones largas de navegación.

---

#### A-03 — Cálculos geométricos `O(N)` de polilínea redundantes
- **Archivos:** [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L511-L535), [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L251-L300), [linear-referencing.ts](file:///d:/Github/PackRide/packages/geo-core/src/linear-referencing.ts#L77-L152)
- **Por qué es un candidato:**
  - Una ruta larga tiene fácilmente miles de vértices. `projectPointOntoPolyline` realiza un bucle lineal `O(N)` sobre **todos** los segmentos y calcula `Math.hypot` + `computeBearingDeg` (`Math.atan2`, `Math.sin`, `Math.cos`) para cada nuevo mínimo.
  - Cuando cambia `activeRoutePolyline`, `computeCumulativeDistances` se ejecuta hasta **7 veces** (en el efecto de `App.tsx`, en `telemetryMapController`, en `locationService`, en `liveRouteRerouter`, en `usePoisStore.setRoutePolyline` → `projectPoisOntoRoute`, y en `DrivingScreen`).
  - Además, en cada tick de GPS se llama a `projectPointOntoPolyline` en `location-service.ts`, en `live-route-rerouter.ts` y en `slicePolylineFromPoint` dentro de `DrivingScreen.tsx` (que además genera un nuevo array completo de coordenadas `[lng, lat]` para MapLibre cada 5 m).
- **Plan de mejora:**
  1. Calcular `{ polyline, cumulativeDistances }` **una sola vez** al decodificar la ruta en `useRouteStore` y compartir esas referencias inmutables hacia los servicios y pantallas.
  2. Mantener un `lastSegmentIndex` en `LocationService` / `slicePolylineFromPoint` para buscar primero en una ventana local (`[idx - 5, idx + 30]`) y hacer el escaneo completo `O(N)` solo si el punto se aleja del segmento esperado.
  3. Aumentar `ROUTE_TRIM_MIN_MOVE_M` de `5 m` a `15–20 m` (o recortar solo el prefijo visual sin reenviar toda la polilínea cuando no hay cambio apreciable en pantalla).
- **Por qué va a mejorar:** Pasa el coste geométrico por tick GPS de `O(N)` repetido 3–4× a `O(1)` amortizado, reduciendo tanto el uso de CPU como la memoria temporal generada por arrays de coordenadas.

---

#### A-04 — Coste GPU de mapa 3D + `PoiMapLayer` sin `React.memo` y `SymbolLayer` con `allowOverlap`
- **Archivos:** [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L1061-L1249), [PoiMapLayer.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/pois/components/PoiMapLayer.tsx#L35-L286)
- **Por qué es un candidato:**
  - `PoiMapLayer` y `FuelStopHighlightLayer` no están envueltos en `React.memo`, y reciben callbacks inline (`onSelectPoi={(poi) => { void onProposePoiStop?.(poi); }}`) en `DrivingScreen.tsx`.
  - En cada re-render de `DrivingScreen`, `PoiMapLayer` reconstruye expresiones de estilo y propaga cambios a `MapLibreGL.ShapeSource`.
  - La cámara con inclinación 3D (`pitch = 50°`) combinada con múltiples `SymbolLayer` (`iconAllowOverlap: true`, `iconIgnorePlacement: true`, `textAllowOverlap: true`, halos de texto) obliga al emulador (que usa renderizado OpenGL por software/ANGLE) a recalcular colisiones, sombras y proyección de perspectiva de tiles vectoriales en cada frame.
- **Plan de mejora:**
  1. Envolver `PoiMapLayer` y `FuelStopHighlightLayer` en `React.memo` y memorizar `onSelectPoi` con `useCallback` en `DrivingScreen`.
  2. Filtrar los POIs que se pasan a `PoiMapLayer` por proximidad/bbox relevante o limitar la cantidad máxima en memoria/capa para no enviar cientos de nodos innecesarios a MapLibre.
  3. En `DrivingScreen`, consolidar el `partitionPoisForMap` para que `backgroundPois` solo cambie cuando cambie el array `pois`, el `acceptedStopPoi` o el set de `waypoints` IDs (no por cada referencia nueva de `waypoints`).
- **Por qué va a mejorar:** Evita actualizaciones redundantes de fuentes vectoriales en MapLibre y aligera significativamente el trabajo de composición OpenGL en emuladores y dispositivos de gama media/baja.

---

### Nivel: Medio

---

#### M-01 — Consultas HTTP `POST` frecuentes de `SpeedLimitService` a Valhalla `/locate`
- **Archivo:** [speed-limit-service.ts](file:///d:/Github/PackRide/apps/mobile/src/features/driving/services/speed-limit-service.ts#L10-L12), [speed-limit-service.ts](file:///d:/Github/PackRide/apps/mobile/src/features/driving/services/speed-limit-service.ts#L285-L331)
- **Por qué es un candidato:** Cada `2.5 s` y `25 m` lanza un `fetch` `POST` con `verbose: true` a `valhalla1.openstreetmap.de/locate`. Cada respuesta JSON verbosa se parsea en el hilo JS, se filtra y reduce con múltiples arrays temporales (`withDistance`, `motoAccessible`, `drivablePool`, `candidates`). Además, las celdas de caché de ~22 m (`0.0002°`) tienen una tasa de aciertos baja en carretera.
- **Plan de mejora:**
  1. Subir `cooldownMs` a `8_000–10_000 ms` y `minMoveM` a `80–150 m` (o ajustar dinámicamente según velocidad: menos consultas en autovía recta).
  2. Ampliar `CACHE_GRID_STEP_DEG` a `0.0005` (~55 m) para aumentar la reutilización en zonas urbanas/paradas.
  3. Mantener un `AbortController` limpio y evitar crear múltiples arrays intermedios en `extractRoadMetaFromValhallaLocate`.
- **Por qué va a mejorar:** Reduce un ~70 % el tráfico de red, el trabajo de parseo JSON y la presión sobre el GC durante la conducción.

---

#### M-02 — `refreshPoiRouteDistances` cada 15 s / 150 m reconstruye todo `pois`
- **Archivos:** [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L830-L845), [use-pois-store.ts](file:///d:/Github/PackRide/apps/mobile/src/features/pois/store/use-pois-store.ts#L397-L409)
- **Por qué es un candidato:** Aunque `route_distance_m` y `route_duration_sec` solo se usan para ordenar y mostrar el texto del widget `Top3Widget`, la actualización hace `.map()` sobre todo `state.pois`, creando un array nuevo que dispara el re-render de `PoiMapLayer` y la re-serialización de todos los puntos GeoJSON en el mapa (a pesar de que las coordenadas no cambiaron).
- **Plan de mejora:**
  1. Separar los `routeMetricsByPoiId` (`Record<string, { distanceM: number; durationSec: number }>`) del array geométrico `pois` en `usePoisStore`.
  2. Incrementar el umbral de refresco de matriz (ej. `30_000 ms` y `300 m`).
- **Por qué va a mejorar:** Cuando se actualizan las distancias de carretera, solo se re-renderiza el pequeño `Top3Widget` y no las capas del mapa ni `DrivingScreen`.

---

#### M-03 — Widgets HUD y componentes SVG sin `React.memo`
- **Archivos:** [Top3Widget.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/pois/components/Top3Widget.tsx#L183-L236), [TripSummaryPanel.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/TripSummaryPanel.tsx#L126-L270), [SpeedLimitBadge.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/SpeedLimitBadge.tsx#L13-L32)
- **Por qué es un candidato:** Cada vez que `DrivingScreen` se re-renderiza, todos estos widgets (junto con múltiples iconos `<Svg>`, `<Path>`, `<Circle>` de `react-native-svg`) se reconcilian de nuevo. Además, `Top3Widget` crea closures inline `() => onSelectCandidate(c.poi)` por cada fila.
- **Plan de mejora:**
  1. Envolver `Top3Widget`, `TripSummaryPanel` y `SpeedLimitBadge` en `React.memo`.
  2. En `DrivingScreen`, pasar props primitivas ya formateadas o redondeadas (ej. `remainingDistanceM` redondeado a pasos de 50–100 m y `remainingEtaSec` redondeado a minutos) para que no invaliden `memo`.
- **Por qué va a mejorar:** Reduce la carga de reconciliación React y el puente de props SVG cuando solo cambia una parte aislada del HUD (por ejemplo, la velocidad).

---

#### M-04 — `syncMapHeading` provoca `setState` durante el gesto de mapa
- **Archivo:** [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L560-L574), [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L1006-L1027)
- **Por qué es un candidato:** Se llama en `onRegionWillChange`, `onRegionIsChanging` y `onRegionDidChange`. Cada cambio ≥1° dispara `setMapHeadingDeg(normalized)`, re-renderizando **todo** `DrivingScreen` mientras el usuario está rotando/arrastrando el mapa o mientras la cámara ejecuta `easeTo`.
- **Plan de mejora:**
  1. Extraer la brújula a un componente `<CompassButton />` con un ref imperativo (o usando `Animated.Value` / `useNativeDriver: true` o un store/emitter aislado), evitando que el rumbo del mapa dispare re-renders de `DrivingScreen`.
  2. Alternativamente, aplicar `throttle` (ej. 100 ms) y umbral ≥3° si se mantiene en estado React.
- **Por qué va a mejorar:** Mantiene el mapa fluido durante rotaciones y animaciones de cámara sin provocar re-renders en el contenedor principal.

---

### Nivel: Bajo

---

#### B-01 — Doble validación Zod en `telemetry-channel.ts`
- **Archivo:** [telemetry-channel.ts](file:///d:/Github/PackRide/apps/mobile/src/features/driving/services/telemetry-channel.ts#L63-L108)
- **Por qué es un candidato:** En `sendFrame` se valida con `TelemetryFrameDTOSchema.safeParse(frame)` un objeto ya tipado y construido por `LocationService`, y al recibir un frame remoto se vuelve a validar con Zod en `telemetry-channel.ts:63`. Si `ingestRawFrame` también se llama externamente, hay validación redundante.
- **Plan de mejora:** Validar con Zod estrictamente en la frontera de entrada (red), y en `sendFrame` usar comprobaciones ligeras en tiempo de desarrollo (`if (__DEV__) safeParse(...)`).
- **Por qué va a mejorar:** Menor overhead de CPU y menos objetos temporales creados por Zod en grupos con varios pilotos.

---

#### B-02 — `tickReminder` ejecutado por doble vía
- **Archivo:** [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L1018-L1035), [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L1072-L1102)
- **Por qué es un candidato:** Se llama tanto en un `useEffect` que depende de `[activeVehicle, ownProgressSM, isTripActive, activeDrivingGroupId, groups, isCopilot]` como dentro de un `setInterval(..., 5_000)`. Además, ambos bloques duplican exactamente el mismo cálculo de `fullRangeKm` y `remainingFuelPct`.
- **Plan de mejora:** Unificar en una sola función auxiliar y ejecutar la evaluación únicamente dentro del `setInterval` (o al cambiar de vehículo/parada), sin disparar el `useEffect` en cada metro de `ownProgressSM`.
- **Por qué va a mejorar:** Elimina trabajo duplicado y reduce dependencias reactivas en `App.tsx`.

---

## 4. Orden Recomendado de Implementación

1. **Fase 1 (Impacto inmediato — resuelve lag táctil y falsos *long press*):**
   - **C-04:** Mantener `<MapLibreGL.Camera />` montado, hacer `handleManualInteraction` idempotente y añadir guarda anti-falso `onLongPress`.
   - **C-02:** Guardas de igualdad en `use-pois-store.ts` y selectores atómicos en `DrivingScreen.tsx`.
   - **C-03:** Sacar `ownProgressSM` del render de `App.tsx`, memoizar `decodePolyline6` y estabilizar callbacks.
   - **C-01:** Eliminar el polling incondicional de 250 ms en `DrivingScreen.tsx` y enviar solo cambios reales.
2. **Fase 2 (Reducción sostenida de CPU, RAM y batería):**
   - **A-01:** Eliminar el segundo watcher GPS (`subscribeToGpsLocation`) cuando `LocationService` está activo.
   - **A-02:** Añadir *dirty flag* y omitir trabajo innecesario en `TelemetryMapController.buildLayers()`.
   - **A-03:** Compartir `{ polyline, cumulativeDistances }` y añadir búsqueda local por ventana en `projectPointOntoPolyline`.
   - **A-04:** `React.memo` en `PoiMapLayer` y `FuelStopHighlightLayer`.
3. **Fase 3 (Pulido y eficiencia en viajes largos):**
   - **M-01, M-02, M-03, M-04** y finalmente **B-01, B-02**.

---

## 5. Metodología de Verificación (Antes vs. Después)

Para validar cuantitativamente las mejoras siguiendo el ciclo **Medir → Optimizar → Volver a medir**:

1. **React Native DevTools Profiler:** grabar 30 segundos en modo `driving` (15 s en movimiento simulado + 15 s arrastrando el mapa). Comparar:
   - Número de *commits* por segundo en `App` y `DrivingScreen` (objetivo: pasar de ~3–4 commits/s a <0.5 commits/s en reposo y ~1/s solo en componentes HUD numéricos).
   - Duración máxima de render de JS thread (<16 ms para 60 fps).
2. **Android Studio Profiler / `adb shell dumpsys gfxinfo`:** verificar frames perdidos (*janky frames*) y uso sostenido de CPU y memoria heap (PSS/JS heap) durante 2 minutos de simulación de ruta.
3. **Prueba funcional de gestos:** realizar 10 arrastres lentos (>600 ms manteniendo el dedo antes y durante el movimiento) en el emulador durante modo `driving` y confirmar **0 disparos falsos** de la tarjeta "Añadir parada" (`onLongPress`), manteniendo funcional la pulsación larga estática.
