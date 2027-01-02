# Auditoría de Rendimiento Móvil (CPU, RAM, Arranque y Respuesta Táctil) — PackRide

**Fecha:** 2027-01-02  
**Ámbito:** `apps/mobile` (`@packride/mobile`, React Native 0.79.6, React 19.0.0, Expo ~53.0.0, Fabric / `newArchEnabled=true`, Hermes, `@maplibre/maplibre-react-native ^10.1.3`, Zustand 5, `expo-sqlite`, `expo-secure-store`, `react-native-mmkv`, Zod 3) y `packages/*`.  
**Síntoma:** La aplicación parece consumir recursos drásticamente. El emulador comienza a ralentizarse y tardar en responder desde el principio (desde la ventana de inicio/home de la aplicación). Se presumen multiclics (sonido de múltiples clics detectados al interaccionar) en toda la aplicación, retardos prolongados de +4 segundos hasta que la aplicación reacciona. Stuttering constante.

---

## 1. Evidencia Cuantitativa del Repositorio

Métricas medidas directamente sobre el código de producción en `apps/mobile/src` (excluyendo `__tests__`):

| Métrica | Valor actual | Lectura de impacto |
| :--- | :---: | :--- |
| `<Pressable>` en toda la app | **140** | Ninguno tiene feedback táctil inmediato. |
| `<Pressable>` con `android_ripple` | **0 / 140** | Sin respuesta nativa del hilo UI en Android. |
| `<Pressable>` con `style={({ pressed }) => ...}` | **0 / 140** | Sin respuesta visual de pulsación mientras JS procesa. |
| `React.lazy` / `<Suspense>` | **0** | Toda la app se carga antes de pintar Home. |
| `inlineRequires` en [metro.config.js](file:///d:/Github/PackRide/apps/mobile/metro.config.js#L1-L16) | **No configurado** | Evaluación ansiosa (*eager*) de MapLibre, Camera, QR, SVG, SQLite, Supabase, Zod en arranque. |
| Componentes con `memo()` | **2** | Solo `PoiMapLayer` y `FuelStopHighlightLayer`. |
| `<ScrollView>` vs `<FlatList>`/`FlashList` | **11 vs 2** | Listas sin virtualización en Home, Lobby y Perfil. |
| `<Modal>` declarativos | **13** | Varios montados permanentemente aunque `visible={false}` (4 solo en `GroupLobbyScreen`). |
| Llamadas Zod `.parse()` / `.safeParse()` | **65 / 17 (82)** | Validación síncrona repetida en fronteras internas (SQLite, MMKV, servicios). |
| `enableProguardInReleaseBuilds` / `shrinkResources` | **`false` por defecto** | Sin reducción/optimización R8 en [build.gradle](file:///d:/Github/PackRide/apps/mobile/android/app/build.gradle#L64-L115). |
| Tamaño de los 4 archivos principales | **2319 / 1686 / 1623 / 1417 líneas** | `DrivingScreen.tsx`, `GroupLobbyScreen.tsx`, `App.tsx`, `RoutePlanningScreen.tsx`. |

---

## 2. Diagnóstico Ejecutivo: Por qué ocurre desde Home, los +4 s y los multiclics

El problema **no es exclusivo del modo `driving`** (de hecho, las fugas críticas del bucle de 250 ms, `decodePolyline6` en render, `ownProgressSM` en `App.tsx` y desmontaje de `Camera` ya se corrigieron en el commit `4220681`). El síntoma actual empieza **desde el primer segundo en Home** y afecta a toda la app por la convergencia de **cuatro fallos estructurales**:

1. **Carga ansiosa total antes de pintar Home:** [metro.config.js](file:///d:/Github/PackRide/apps/mobile/metro.config.js#L1-L16) no activa `inlineRequires: true` y [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L1-L390) importa estáticamente todas las pantallas y librerías nativas pesadas, instanciando ~16 servicios, abriendo SQLite (`PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;`) e inicializando MMKV **antes del primer frame**.
2. **Tormenta concurrente en el montaje de `App.tsx`:** al arrancar Home se lanzan en paralelo `auth.bootstrap()` (con lecturas chunked a Android Keystore/`expo-secure-store`), `NetInfo.addEventListener()` (que dispara `handleConnectivityChange` y `loadGroups`), el efecto de `isSessionReady` (que dispara `loadGroups` por segunda vez), `loadVehicle()`, `loadPreferences()`, `backfillOwnerId()` y `onResumeSync()`. Toda operación SQLite pasa por una única cola FIFO (`LocalRepository.opQueue`) ejecutando `DELETE + INSERT` y `Schema.parse()` fila por fila.
3. **Causa directa de los "múltiples clics" y retardos de +4 s:**
   - Android reproduce el sonido de clic en el **hilo nativo de UI** en cuanto se pulsa un `Pressable`, **antes** de que el evento se procese en el hilo JS.
   - Con el hilo JS bloqueado (por el arranque, SQLite/Keystore, Zod y re-renders globales de `App.tsx`) y **0 de 140 `<Pressable>` con `android_ripple` o estilo `pressed`**, el usuario no ve ninguna reacción y vuelve a pulsar.
   - Todos los toques quedan encolados y, cuando JS se libera segundos después, se ejecutan en ráfaga porque la mayoría de botones (navegación en Home, Lobby, modales) carecen de *lock* síncrono anti-reentrada.
4. **Stuttering continuo en toda la app:** `App.tsx` (1623 líneas) está suscrito a 20+ slices de estado y recrea lambdas inline hacia la pantalla activa. Las pantallas más grandes (`DrivingScreen`, `GroupLobbyScreen`, `RoutePlanningScreen`) son monolitos sin `React.memo` ni virtualización de listas; en `driving`, `syncMapHeading` sigue disparando `setState` en cada `onRegionIsChanging`.

```mermaid
flowchart TD
    BOOT["Arranque JS (sin inlineRequires ni React.lazy)"] --> EAGER["Carga + evaluación de MapLibre, Camera, QR, SVG, SQLite, MMKV, Supabase, Zod"]
    EAGER --> INST["16 servicios instanciados síncronamente en App.tsx"]
    INST --> STORM["Tormenta de montaje: bootstrap() + NetInfo + isSessionReady + loadVehicle + backfill"]
    STORM --> KEY["SecureStore chunked (Keystore lento en emulador)"]
    STORM --> SQLQ["LocalRepository.opQueue (FIFO única) + DELETE/INSERT + 82 usos de Zod"]
    KEY --> BLOCK["Bloqueo del hilo JS (+4 s en emulador)"]
    SQLQ --> BLOCK
    BLOCK --> TAP["Usuario toca -> Android suena clic en hilo UI"]
    TAP --> NOFB["0/140 Pressable con ripple/pressed -> parece congelada"]
    NOFB --> MULTI["Usuario repite toque -> múltiples sonidos de clic encolados"]
    MULTI --> BURST["Al liberarse JS: handlers sin lock se ejecutan en ráfaga"]
```

---

## 3. Estado de Mejoras Previas (Ya aplicadas en `4220681`)

Verificado directamente en el código actual (se descartan como causa activa):

| Componente | Estado verificado |
| :--- | :--- |
| `ownProgressSM` en render de `App.tsx` | **Ya corregido** (`useDrivingStore.subscribe` en [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L1057-L1065)). |
| `decodePolyline6` sin `useMemo` en `App.tsx` | **Ya corregido** ([App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L502-L509)). |
| `usePoisStore()` sin selector en `DrivingScreen` | **Ya corregido** (selectores atómicos en [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L254-L280)). |
| Guardas de igualdad en `use-pois-store.ts` | **Ya corregido** (`setUserProgressM` cuantizado a 25 m, `processDwellSample` y `tickReminder` con early-return). |
| `setInterval(250 ms)` incondicional en `DrivingScreen` | **Ya corregido** (solo activo si `controller.hasActiveAnimations()` es `true`). |
| Desmontaje de `<MapLibreGL.Camera />` y `onLongPress` | **Ya corregido** (cámara siempre montada + `shouldIgnoreLongPressAfterPan`). |
| `PoiMapLayer` / `FuelStopHighlightLayer` sin `memo` | **Ya corregido** (envueltos en `memo()`). |
| `projectPointOntoPolyline` siempre `O(N)` | **Ya corregido** (ventana local `[idx - 5, idx + 30]` con fallback `O(N)`). |
| Doble watcher GPS en `DrivingScreen` | **Mitigado** (se desuscribe al llegar el primer `selfFeature`). |

---

## 4. Resumen Priorizado de Candidatos Actuales

| ID | Candidato | Ubicación | Prioridad | Impacto principal |
| :--- | :--- | :--- | :--- | :--- |
| **C-01** | Sin `inlineRequires` en Metro + imports estáticos totales + 16 servicios creados en *module scope* | [metro.config.js](file:///d:/Github/PackRide/apps/mobile/metro.config.js#L1-L16), [index.ts](file:///d:/Github/PackRide/apps/mobile/index.ts#L1-L5), [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L1-L390) | **Crítico** | TTI en Home, CPU y RAM desde el arranque |
| **C-02** | Tormenta de arranque (`NetInfo` + `isSessionReady` + `bootstrap` + `loadVehicle` + `backfill`) sobre `LocalRepository.opQueue` y `SecureStore` chunked | [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L976-L1026), [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L1150-L1157), [use-group-store.ts](file:///d:/Github/PackRide/apps/mobile/src/features/groups/store/use-group-store.ts#L137-L157), [local-repository.ts](file:///d:/Github/PackRide/apps/mobile/src/features/sync/db/local-repository.ts#L186-L202), [secure-storage.ts](file:///d:/Github/PackRide/apps/mobile/src/features/auth/services/secure-storage.ts#L80-L133) | **Crítico** | Retardos +4 s al iniciar y abrir Home |
| **C-03** | **0/140 `<Pressable>`** con `android_ripple` o feedback `pressed` y falta de lock anti-reentrada en navegación y acciones | [HomeGroupsScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/groups/components/HomeGroupsScreen.tsx#L82-L215), [GroupLobbyScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx#L415-L700), [AccountSettingsScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/auth/components/AccountSettingsScreen.tsx#L140-L370), [JoinConfirmationModal.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/groups/components/JoinConfirmationModal.tsx#L50-L170) | **Crítico** | Multiclics (sonidos repetidos), navegación/peticiones duplicadas |
| **C-04** | `App.tsx` (1623 líneas) suscrito a 20+ slices de estado + lambdas inline + efecto de `driving` disparado en Home | [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L412-L445), [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L539-L580), [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L1285-L1550) | **Crítico** | Re-renders globales y stuttering en toda la app |
| **A-01** | Triple validación Zod síncrona (65 `.parse()` + 17 `.safeParse()`) en SQLite, MMKV y servicios | [local-repository.ts](file:///d:/Github/PackRide/apps/mobile/src/features/sync/db/local-repository.ts#L98-L184), [mmkv-prefs.ts](file:///d:/Github/PackRide/apps/mobile/src/shared/mmkv-prefs.ts#L250-L300), [group-service.ts](file:///d:/Github/PackRide/apps/mobile/src/features/groups/services/group-service.ts#L204-L226) | **Alto** | CPU síncrono y presión GC en Hermes |
| **A-02** | `HomeGroupsScreen.tsx` usa `ScrollView` + doble `.filter()` sin memoizar + closures inline | [HomeGroupsScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/groups/components/HomeGroupsScreen.tsx#L47-L215) | **Alto** | CPU/RAM en Home y stuttering en scroll |
| **A-03** | `syncMapHeading` hace `setState` en cada `onRegionIsChanging` + `onTouchMove` llama `handleManualInteraction` en cada píxel | [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L803-L816), [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L1239-L1290) | **Alto** | Re-renders de 2319 líneas durante gestos de mapa |
| **A-04** | Monolito `DrivingScreen.tsx` (2319 líneas) + `pitch 50°` 3D + `SymbolLayer` con `allowOverlap` en emulador | [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L1170-L1520) | **Alto** | GPU/OpenGL por software y reconciliación React |
| **A-05** | Build Android de desarrollo (`dev-client` sin minificar, 4 ABIs, R8/`shrinkResources` desactivados en release) | [gradle.properties](file:///d:/Github/PackRide/apps/mobile/android/gradle.properties#L30-L42), [build.gradle](file:///d:/Github/PackRide/apps/mobile/android/app/build.gradle#L64-L115) | **Alto** | Penalización 4×–8× en CPU/TTI del emulador |
| **M-01** | `GroupLobbyScreen.tsx` (1686 líneas): cálculos `O(N²)` en render, `ScrollView` y 4 `<Modal>` montados permanentemente | [GroupLobbyScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx#L140-L240), [GroupLobbyScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx#L877-L1062) | **Medio** | CPU/RAM y stutter al abrir/editar Lobby |
| **M-02** | `ProfileSettingsScreen.tsx` (885 líneas) usa `<Modal>` con `<ScrollView>` interno sin virtualizar | [ProfileSettingsScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/vehicle/components/ProfileSettingsScreen.tsx#L273-L478) | **Medio** | RAM y scroll lag en catálogo de vehículos |
| **M-03** | `SpeedLimitService` hace `POST` `verbose: true` a Valhalla `/locate` cada 2.5 s / 25 m | [speed-limit-service.ts](file:///d:/Github/PackRide/apps/mobile/src/features/driving/services/speed-limit-service.ts#L10-L15) | **Medio** | CPU (JSON parse), red y GC en ruta |
| **M-04** | `refreshPoiRouteDistances` reconstruye todo el array `pois` cada 15 s / 150 m | [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L830-L855), [use-pois-store.ts](file:///d:/Github/PackRide/apps/mobile/src/features/pois/store/use-pois-store.ts#L430-L470) | **Medio** | Re-serialización de GeoJSON en MapLibre |
| **M-05** | `Top3Widget`, `TripSummaryPanel` y `SpeedLimitBadge` sin `React.memo` | [Top3Widget.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/pois/components/Top3Widget.tsx#L183-L236), [TripSummaryPanel.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/TripSummaryPanel.tsx#L130-L290), [SpeedLimitBadge.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/SpeedLimitBadge.tsx#L13-L32) | **Medio** | Reconciliación React y `react-native-svg` |
| **B-01** | `LocationService.staleSpeedTimer` usa `setInterval(1000 ms)` permanente | [location-service.ts](file:///d:/Github/PackRide/apps/mobile/src/features/driving/services/location-service.ts#L393-L398) | **Bajo** | Despertares JS innecesarios durante viaje |
| **B-02** | Doble validación Zod en `telemetry-channel.ts` (`sendFrame` + recepción) | [telemetry-channel.ts](file:///d:/Github/PackRide/apps/mobile/src/features/driving/services/telemetry-channel.ts#L63-L108) | **Bajo** | CPU menor en grupos grandes |
| **B-03** | `RoutePlanningScreen.tsx` (1417 líneas) importado estáticamente desde `App.tsx` | [RoutePlanningScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/route-planning/components/RoutePlanningScreen.tsx#L118-L148) | **Bajo** | Tamaño del arranque inicial |
| **B-04** | Asignaciones `.map()` en `TelemetryMapController.buildLayers()` con remotos | [telemetry-map-controller.ts](file:///d:/Github/PackRide/apps/mobile/src/features/driving/services/telemetry-map-controller.ts#L565-L645) | **Bajo** | Presión menor GC en grupos |
| **B-05** | `fullRangeKm` / `remainingFuelPct` duplicados en 4 sitios | [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L1030-L1065), [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L390-L410) | **Bajo** | Mantenibilidad y cálculo redundante |

---

## 5. Análisis Independiente y Plan de Mejoras por Candidato

### Nivel: Crítico

---

#### C-01 — Carga ansiosa total en `metro.config.js`, `index.ts` y `App.tsx`
- **Archivos:** [metro.config.js](file:///d:/Github/PackRide/apps/mobile/metro.config.js#L1-L16), [index.ts](file:///d:/Github/PackRide/apps/mobile/index.ts#L1-L5), [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L1-L390)
- **Por qué es candidato:**
  - `metro.config.js` carece de `transformer.getTransformOptions` con `inlineRequires: true`. Hermes ejecuta todos los módulos importados antes de renderizar `HomeGroupsScreen`.
  - En *module scope* de `App.tsx` se cargan estáticamente `@maplibre/maplibre-react-native`, `expo-camera`, `react-native-qrcode-svg`, `react-native-svg`, `expo-speech`, `expo-location`, `expo-task-manager` y se instancian ~16 servicios (`LocationService`, `SpeedLimitService`, `LiveRouteRerouter`, `TelemetryMapController`, `SyncEngine`, realtime managers, etc.) aunque el usuario esté en Home.
- **Plan de mejora:**
  1. Activar `inlineRequires: true` en `apps/mobile/metro.config.js` dentro de `config.transformer.getTransformOptions`.
  2. Cargar pantallas secundarias (`DrivingScreen`, `RoutePlanningScreen`, `GroupLobbyScreen`, `QrScannerScreen`, `AccountSettingsScreen`, `ProfileSettingsScreen`, `PreferencesSettingsScreen`) con `React.lazy()` + `<Suspense fallback={<LoadingScreen />}>`.
  3. Diferir la instanciación de servicios de conducción (`LocationService`, `SpeedLimitService`, `LiveRouteRerouter`, `TelemetryMapController`, `telemetryChannel`) a getters *lazy singleton* que solo se creen al iniciar/reanudar un viaje.
- **Por qué mejorará:** Reduce de forma inmediata el tiempo de evaluación JS en arranque (TTI), la CPU inicial y la memoria RAM consumida en Home antes de abrir ningún mapa.

---

#### C-02 — Tormenta de arranque sobre `LocalRepository.opQueue`, `loadGroups()` y `SecureStore` chunked
- **Archivos:** [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L976-L1026), [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L1150-L1157), [use-group-store.ts](file:///d:/Github/PackRide/apps/mobile/src/features/groups/store/use-group-store.ts#L137-L157), [local-repository.ts](file:///d:/Github/PackRide/apps/mobile/src/features/sync/db/local-repository.ts#L186-L202), [secure-storage.ts](file:///d:/Github/PackRide/apps/mobile/src/features/auth/services/secure-storage.ts#L80-L133)
- **Por qué es candidato:**
  - En el primer montaje compiten `auth.bootstrap()`, `NetInfo.addEventListener()` → `handleConnectivityChange` + `loadGroups`, el efecto de `isSessionReady` → **segunda** llamada a `loadGroups`, `loadVehicle()`, `loadPreferences()` y `backfillOwnerId()`.
  - `useGroupStore.loadGroups()` carece de *dedupe* (`inFlight`), siempre lee toda la tabla local y al recibir datos de Supabase ejecuta `DELETE FROM groups_cache` + `INSERT` fila por fila.
  - Todas las lecturas/escrituras SQLite se encolan en una única promesa FIFO (`LocalRepository.opQueue`). En paralelo, `secureStorageAdapter.getItem()` lee `chunk_count` y luego cada chunk de Android Keystore de forma secuencial (muy lento en emuladores), y `splitByByteSize` instancia `new TextEncoder()` por cada `setItem()` codificando carácter a carácter.
- **Plan de mejora:**
  1. En `useGroupStore.loadGroups()`: deduplicar llamadas en vuelo con una promesa `inFlightLoadGroups` y añadir un cooldown mínimo (ej. 5 s).
  2. En `App.tsx`: dentro de `NetInfo.addEventListener`, ignorar eventos donde `online` no haya cambiado respecto al valor anterior.
  3. En `LocalRepository`: sustituir `replaceCachedGroups` incondicional por un *diff* (`id:updated_at`) o `upsert` solo cuando haya cambios reales.
  4. En `secure-storage.ts`: reutilizar un único `TextEncoder` en *module scope* y cachear el valor leído en memoria (invalidado en `setItem`/`removeItem`).
  5. Ejecutar `backfillOwnerId` una sola vez (persistir flag en MMKV tras completarse).
- **Por qué mejorará:** Despeja el cuello de botella de I/O serializado y Keystore durante el primer segundo en Home, atacando directamente los retardos de +4 s.

---

#### C-03 — `0/140 <Pressable>` con feedback táctil inmediato y falta de protección anti-reentrada (Multiclics)
- **Archivos:** [HomeGroupsScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/groups/components/HomeGroupsScreen.tsx#L82-L215), [GroupLobbyScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx#L415-L700), [AccountSettingsScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/auth/components/AccountSettingsScreen.tsx#L140-L370), [JoinConfirmationModal.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/groups/components/JoinConfirmationModal.tsx#L50-L170)
- **Por qué es candidato:**
  - La búsqueda en todo `apps/mobile/src` confirma **0 usos de `android_ripple`** y **0 usos de `style={({ pressed }) => ...}`** sobre **140 `<Pressable>`**.
  - Los botones de navegación (`Perfil`, `Escanear QR`, tarjetas de grupo, `Mapa`, `Mostrar QR`) y muchas acciones (`Copiar enlace`, `Compartir`, `Añadir integrante`) no bloquean reentradas mientras el hilo JS está ocupado.
  - Cuando JS tarda >500 ms–4 s, el usuario escucha el clic nativo de Android pero no ve cambio alguno, repite el toque y provoca **múltiples clics** y ejecuciones en ráfaga al desbloquearse el hilo.
- **Plan de mejora:**
  1. Crear un componente compartido `<ActionPressable />` con `android_ripple={{ color: "rgba(0,0,0,0.12)" }}`, feedback de opacidad inmediato en `({ pressed })` y *guard* síncrono con `useRef` (cooldown de 400 ms para navegación y bloqueo hasta finalizar promesa en acciones async).
  2. Reemplazar los `<Pressable>` interactivos de `HomeGroupsScreen`, `GroupLobbyScreen`, `AccountSettingsScreen`, `JoinConfirmationModal` y `DrivingScreen` por `<ActionPressable />`.
- **Por qué mejorará:** Aporta respuesta visual inmediata al primer toque en el hilo nativo (evitando que el usuario toque varias veces) y elimina navegaciones/peticiones duplicadas.

---

#### C-04 — `App.tsx` suscrito a 20+ slices de estado + efectos de `driving` activos en Home
- **Archivos:** [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L412-L445), [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L539-L580), [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L1285-L1550)
- **Por qué es candidato:**
  - `App.tsx` escucha simultáneamente `auth`, `vehicles`, `groups`, `lobbyMembers`, `membersByGroupId`, `activeRoute*`, `driving`, `refuelPrompt*`, pasando lambdas inline a cada pantalla. Cualquier actualización de background dispara un re-render raíz.
  - El `useEffect` de línea 539 ejecuta `telemetryMapController.setMemberDirectory(...)` y `usePoisStore.getState().initializeForGroup(...)` cada vez que cambia `groups` o `activeTripMembers`, incluso en Home/Lobby.
- **Plan de mejora:**
  1. Dividir `App.tsx` en contenedores por pantalla (`HomeRouteContainer`, `LobbyRouteContainer`, `MapRouteContainer`, `DrivingRouteContainer`). `App.tsx` solo debe suscribirse a `screen` e `invitationPreview`.
  2. Estabilizar callbacks de navegación con `useCallback`.
  3. Añadir `if (!isTripActive) return;` al inicio del `useEffect` de sincronización de telemetría/POIs.
- **Por qué mejorará:** Detiene los re-renders globales en cascada cuando llegan datos de red o cambian stores de otras pantallas.

---

### Nivel: Alto

---

#### A-01 — Validación Zod síncrona redundante (82 llamadas en producción)
- **Archivos:** [local-repository.ts](file:///d:/Github/PackRide/apps/mobile/src/features/sync/db/local-repository.ts#L98-L184), [mmkv-prefs.ts](file:///d:/Github/PackRide/apps/mobile/src/shared/mmkv-prefs.ts#L250-L300), [group-service.ts](file:///d:/Github/PackRide/apps/mobile/src/features/groups/services/group-service.ts#L204-L226)
- **Por qué es candidato:** Un `GroupDTO` se valida con `GroupDTOSchema.parse()` tres veces (al llegar de Supabase, al escribir en SQLite y al leer de SQLite). `mmkv-prefs.ts` parsea JSON y valida **todo** el array de POIs síncronamente con `PoiDTOSchema` en cada acceso al caché del corredor.
- **Plan de mejora:** Validar con Zod estrictamente en fronteras externas (red/Supabase/deep links); en `LocalRepository` (datos locales ya validados al escribir) omitir `.parse()` en producción o ejecutarlo solo en `__DEV__`; añadir caché en memoria para `getPoiCorridorCache`.
- **Por qué mejorará:** Libera CPU síncrona del hilo JS y reduce asignaciones temporales que disparan el GC de Hermes.

---

#### A-02 — `HomeGroupsScreen.tsx`: `ScrollView` + doble `.filter()` + closures inline
- **Archivo:** [HomeGroupsScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/groups/components/HomeGroupsScreen.tsx#L47-L215)
- **Por qué es candidato:** Filtra `groups` dos veces en cada render y monta todas las tarjetas dentro de un `ScrollView` sin virtualización ni `React.memo`.
- **Plan de mejora:** Memoizar `activeGroups`/`archivedGroups` con `useMemo`, extraer `<GroupCard />` con `React.memo` y migrar a `SectionList` / `FlatList`.
- **Por qué mejorará:** Mantiene el uso de memoria y tiempo de render constantes en Home aunque el usuario acumule decenas de grupos.

---

#### A-03 — `syncMapHeading` hace `setState` en `onRegionIsChanging` y `onTouchMove` sin early-return
- **Archivos:** [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L803-L816), [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L1239-L1290)
- **Por qué es candidato:** Cada cambio ≥1° de heading dispara `setMapHeadingDeg`, re-renderizando las 2319 líneas de `DrivingScreen` en cada frame de gesto o `easeTo`. `onTouchMove` invoca `handleManualInteraction()` en cada movimiento.
- **Plan de mejora:** Aislar `<CompassButton />` usando `Animated.Value` (`useNativeDriver: true`) o ref imperativo; hacer *early-return* en `onTouchMove` si ya está en modo `"free"`.
- **Por qué mejorará:** Elimina los re-renders durante arrastre/rotación y suaviza los gestos sobre el mapa.

---

#### A-04 — Monolito `DrivingScreen.tsx` (2319 líneas) + `pitch 50°` 3D y `allowOverlap`
- **Archivo:** [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L1170-L1520)
- **Por qué es candidato:** Cualquier actualización de velocidad (`currentSpeedKmh` cada 1 s) reconcilia todo el componente de 2319 líneas. En emulador, `pitch = 50°` más múltiples `SymbolLayer` con `iconAllowOverlap`, `iconIgnorePlacement` y `textAllowOverlap` saturan la rasterización OpenGL por software/ANGLE.
- **Plan de mejora:** Dividir en subcomponentes con selectores propios (`DrivingMapView`, `DrivingSpeedHud`, `DrivingTop3Overlay`, `DrivingReminderOverlay`, `DrivingTripSummaryContainer`), limitar POIs renderizados por distancia y desactivar `textAllowOverlap` donde no sea crítico.
- **Por qué mejorará:** Acota cada render de 1 Hz al widget mínimo y reduce el trabajo de composición GPU.

---

#### A-05 — Configuración Android (`dev-client`, 4 ABIs, sin R8 ni `shrinkResources`)
- **Archivos:** [gradle.properties](file:///d:/Github/PackRide/apps/mobile/android/gradle.properties#L30-L42), [build.gradle](file:///d:/Github/PackRide/apps/mobile/android/app/build.gradle#L64-L115)
- **Por qué es candidato:** El emulador en modo `dev-client` ejecuta JS sin minificar con `__DEV__ = true` y checks extra de React 19/Fabric (4×–8× más lento). Además, `build.gradle` deja `enableProguardInReleaseBuilds` y `shrinkResources` en `false` por defecto, y `gradle.properties` compila las 4 ABIs.
- **Plan de mejora:** Validar el rendimiento en build `release` (`-PreactNativeArchitectures=x86_64` para emulador, `arm64-v8a` para dispositivo físico) y activar `android.enableProguardInReleaseBuilds=true` y `android.enableShrinkResourcesInReleaseBuilds=true` en `release`.
- **Por qué mejorará:** Separa con exactitud el overhead de desarrollo del rendimiento real y reduce tamaño de APK/bytecode.

---

### Nivel: Medio

---

#### M-01 — `GroupLobbyScreen.tsx` (1686 líneas): cálculos `O(N²)` en render y 4 `<Modal>` permanentes
- **Archivos:** [GroupLobbyScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx#L140-L240), [GroupLobbyScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx#L877-L1062)
- **Por qué es candidato:** Recalcula `eligibleSuccessors`, `availableVehicles` (con `.some()`/`.find()`), `selfLinkedPilot`, `selfLinkedCopilot` y `eligibleCopilotCandidates.sort()` en cada render, usa `ScrollView` sin virtualizar y mantiene 4 `<Modal>` declarados en el árbol aunque estén cerrados.
- **Plan de mejora:** Memoizar derivados con `useMemo`, indexar miembros por `vehicle_id` en un `Map`, extraer `<MemberRow />` con `React.memo` y renderizar condicionalmente el contenido de los `<Modal>` (`{open && <Modal ... />}`).
- **Por qué mejorará:** Aligera la apertura y cada interacción del Lobby.

---

#### M-02 — `ProfileSettingsScreen.tsx` (885 líneas): `<Modal>` con `<ScrollView>` sin virtualizar
- **Archivo:** [ProfileSettingsScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/vehicle/components/ProfileSettingsScreen.tsx#L273-L478)
- **Por qué es candidato:** Renderiza el catálogo completo de vehículos dentro de un `<ScrollView>` anidado en un `<Modal>`.
- **Plan de mejora:** Sustituir el `<ScrollView>` interno por `<FlatList>` con `initialNumToRender={12}` y `windowSize={5}`.
- **Por qué mejorará:** Reduce el uso de memoria nativa y los saltos de scroll al buscar vehículos.

---

#### M-03 — `SpeedLimitService`: `POST` `verbose: true` a Valhalla cada 2.5 s / 25 m
- **Archivo:** [speed-limit-service.ts](file:///d:/Github/PackRide/apps/mobile/src/features/driving/services/speed-limit-service.ts#L10-L15)
- **Por qué es candidato:** Frecuencia alta, payload JSON verboso, celdas de caché pequeñas (~22 m) y 4 arrays intermedios por respuesta.
- **Plan de mejora:** Subir `cooldownMs` a `8_000–10_000 ms`, `minMoveM` a `80–150 m` y `CACHE_GRID_STEP_DEG` a `0.0005` (~55 m).
- **Por qué mejorará:** ~70 % menos tráfico de red, parseo JSON y basura en Hermes.

---

#### M-04 — `refreshPoiRouteDistances` reconstruye todo el array `pois` cada 15 s / 150 m
- **Archivos:** [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L830-L855), [use-pois-store.ts](file:///d:/Github/PackRide/apps/mobile/src/features/pois/store/use-pois-store.ts#L430-L470)
- **Por qué es candidato:** Cambia la referencia de `state.pois` con `.map()` aunque las coordenadas no cambien, provocando re-serialización de `PoiMapLayer`.
- **Plan de mejora:** Separar `routeMetricsByPoiId` del array geométrico `pois` y aumentar el intervalo a `30_000 ms` / `300 m`.
- **Por qué mejorará:** Evita actualizar MapLibre cuando solo cambian distancias/ETAs en texto.

---

#### M-05 — Widgets HUD (`Top3Widget`, `TripSummaryPanel`, `SpeedLimitBadge`) sin `React.memo`
- **Archivos:** [Top3Widget.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/pois/components/Top3Widget.tsx#L183-L236), [TripSummaryPanel.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/TripSummaryPanel.tsx#L130-L290), [SpeedLimitBadge.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/SpeedLimitBadge.tsx#L13-L32)
- **Por qué es candidato:** Se reconcilian (junto a iconos `react-native-svg`) en cada render de `DrivingScreen`.
- **Plan de mejora:** Envolver los tres con `memo()` y redondear `remainingDistanceM` (pasos de 50–100 m) y `remainingEtaSec` (a minutos).
- **Por qué mejorará:** Reduce trabajo de reconciliación React y paso de props SVG cada segundo.

---

### Nivel: Bajo

---

#### B-01 — `LocationService.staleSpeedTimer` con `setInterval(1000 ms)` continuo
- **Archivo:** [location-service.ts](file:///d:/Github/PackRide/apps/mobile/src/features/driving/services/location-service.ts#L393-L398)
- **Plan de mejora:** Sustituir por un único `setTimeout(STALE_SPEED_TIMEOUT_MS)` reseteado en cada muestra GPS válida.
- **Por qué mejorará:** Elimina despertares JS cada segundo cuando el GPS responde con normalidad.

---

#### B-02 — Doble validación Zod en `telemetry-channel.ts`
- **Archivo:** [telemetry-channel.ts](file:///d:/Github/PackRide/apps/mobile/src/features/driving/services/telemetry-channel.ts#L63-L108)
- **Plan de mejora:** Validar con Zod solo en recepción (frontera de red) y en `sendFrame` únicamente bajo `if (__DEV__)`.
- **Por qué mejorará:** Menor overhead por frame en grupos con varios pilotos.

---

#### B-03 — `RoutePlanningScreen.tsx` (1417 líneas) importado estáticamente desde `App.tsx`
- **Archivo:** [RoutePlanningScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/route-planning/components/RoutePlanningScreen.tsx#L118-L148)
- **Plan de mejora:** Incluir en la carga `React.lazy()` (C-01) y separar la capa de mapa de la lógica de planificación.
- **Por qué mejorará:** Arranque más ligero y mantenimiento más sencillo.

---

#### B-04 — Asignaciones `.map()` en `TelemetryMapController.buildLayers()` con remotos
- **Archivo:** [telemetry-map-controller.ts](file:///d:/Github/PackRide/apps/mobile/src/features/driving/services/telemetry-map-controller.ts#L565-L645)
- **Plan de mejora:** Construir objetos mínimos en lugar de hacer spread `{ ...t }` y limitar `computeLaggingAlert` a 1 Hz.
- **Por qué mejorará:** Menor presión sobre el GC en grupos grandes.

---

#### B-05 — Fórmula duplicada de `fullRangeKm` / `remainingFuelPct` en 4 sitios
- **Archivos:** [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L1030-L1065), [DrivingScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/driving/components/DrivingScreen.tsx#L390-L410)
- **Plan de mejora:** Extraer `computeRemainingFuelPct(vehicle, progressKm)` en `@packride/vehicle-catalog`.
- **Por qué mejorará:** Elimina duplicación y garantiza consistencia del cálculo.

---

## 6. Orden Recomendado de Implementación

1. **Fase 1 — Arranque, Home y Multiclics (impacto directo en el síntoma):**
   - **C-01:** Activar `inlineRequires: true` en `metro.config.js`, `React.lazy()` en pantallas secundarias y *lazy singletons* en servicios de conducción.
   - **C-02:** Deduplicar `loadGroups()`, filtrar eventos sin cambio en `NetInfo`, cachear `SecureStore` en memoria y evitar `DELETE + INSERT` incondicional en SQLite.
   - **C-03:** Crear `<ActionPressable />` con `android_ripple`, feedback `pressed` y lock anti-reentrada en los 140 botones críticos.
   - **C-04:** Separar contenedores de pantalla fuera de `App.tsx` y proteger efectos de `driving` con `if (!isTripActive) return;`.
2. **Fase 2 — Fluidez y consumo sostenido:**
   - **A-01:** Quitar validación Zod duplicada en SQLite y cachear JSON de MMKV.
   - **A-02:** Virtualizar y memoizar `HomeGroupsScreen`.
   - **A-03 & A-04:** Aislar `<CompassButton />`, *early-return* en `onTouchMove` y trocear `DrivingScreen`.
   - **A-05:** Habilitar R8/`shrinkResources` en release y perfilar en build `release` `x86_64`.
3. **Fase 3 — Pulido:** **M-01 a M-05** y **B-01 a B-05**.

---

## 7. Metodología de Verificación (Antes vs. Después)

1. **Arranque en frío (TTI en Home):** `adb shell am start -W com.packride.app/.MainActivity` en build `release` del emulador. Objetivo: pasar de **>4 s** a **<1.5 s**.
2. **React Native DevTools Profiler:**
   - Grabar 15 s en Home al arrancar (sin tocar) y verificar **≤2 commits** en `HomeGroupsScreen`.
   - Grabar 15 s arrastrando/rotando el mapa en `DrivingScreen` y confirmar **0 commits** causados por `syncMapHeading`.
3. **Prueba de multiclics:** pulsar rápidamente 3 veces `Perfil`, `Escanear QR`, tarjeta de grupo y `Mapa` en emulador bajo carga; verificar feedback visual inmediato en el primer toque y **1 sola navegación / 1 sola petición**.
4. **Android Studio Profiler / `adb shell dumpsys gfxinfo com.packride.app`:** verificar <5 % *janky frames*, uso de CPU y memoria PSS durante 2 min en Home y 2 min en `driving`.
