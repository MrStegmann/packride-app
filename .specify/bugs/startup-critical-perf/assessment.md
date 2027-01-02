# Bug Assessment: Problemas críticos de arranque, respuesta táctil y re-renders globales (C-01 a C-04)

- **Slug**: startup-critical-perf
- **Created**: 2027-01-02
- **Source**: [auditoria_rendimiento_cpu_ram_driving.md](file:///d:/Github/PackRide/docs/auditoria_rendimiento_cpu_ram_driving.md) (solo candidatos **Críticos**: C-01, C-02, C-03, C-04)
- **Verdict**: valid
- **Severity**: critical

## Report (verbatim or summarized)

Fuente de verdad: [auditoria_rendimiento_cpu_ram_driving.md](file:///d:/Github/PackRide/docs/auditoria_rendimiento_cpu_ram_driving.md).

Síntoma reportado:
> La aplicación parece consumir recursos drásticamente. El emulador comienza a ralentizarse y tardar en responder desde el principio (desde la ventana de inicio/home de la aplicación). Se presumen multiclics (sonido de múltiples clics detectados al interaccionar) en toda la aplicación, retardos prolongados de +4 segundos hasta que la aplicación reacciona. Stuttering constante.

Alcance de esta evaluación: **únicamente los 4 candidatos clasificados como Crítico**:

1. **C-01** — Sin `inlineRequires` en Metro + imports estáticos totales + ~16 servicios creados en *module scope*.
2. **C-02** — Tormenta de arranque (`NetInfo` + `isSessionReady` + `bootstrap` + `loadVehicle` + `backfill`) sobre `LocalRepository.opQueue` y `SecureStore` chunked.
3. **C-03** — **0/140 `<Pressable>`** con `android_ripple` o feedback `pressed` y falta de lock anti-reentrada en navegación y acciones.
4. **C-04** — `App.tsx` (1623 líneas) suscrito a 20+ slices de estado + lambdas inline + efecto de `driving` activo en Home.

*(Los candidatos de prioridad Alto, Medio y Bajo quedan explícitamente fuera de esta evaluación.)*

## Symptom

Desde el primer segundo en Home (y a lo largo de toda la app), la aplicación presenta retardos de >4 s al responder, stuttering continuo y sonidos de múltiples clics porque el hilo JS arranca sobrecargado evaluando toda la app de forma ansiosa, compitiendo en una única cola SQLite y Keystore, y re-renderizando `App.tsx` completo ante cambios globales, mientras ninguno de los 140 `<Pressable>` ofrece feedback táctil nativo inmediato (`android_ripple` / `pressed`) ni protección anti-reentrada. Se esperaba un arranque ligero de Home (<1.5 s en release), respuesta visual inmediata en el primer toque y ejecuciones únicas por acción.

## Reproduction

1. Abrir la app en frío en Android (emulador o dispositivo físico) aterrizando en `HomeGroupsScreen`.
2. Durante la carga inicial en Home, observar el retardo de respuesta (>4 s en emulador) mientras corren `bootstrap()`, `NetInfo`, `loadGroups()`, `loadVehicle()`, `loadPreferences()` y `backfillOwnerId()`.
3. Tocar rápidamente varias veces botones de navegación o acciones (`Perfil`, `Escanear QR`, tarjeta de grupo, `Crear nuevo grupo`, etc.) antes de que responda la UI.
4. Se escuchan múltiples clics nativos sin feedback visual inmediato; al liberarse el hilo JS, los handlers sin lock anti-reentrada pueden dispararse en ráfaga.

## Suspected Code Paths

### C-01 — Carga ansiosa total en arranque (Metro + `index.ts` + `App.tsx`)

- [metro.config.js](file:///d:/Github/PackRide/apps/mobile/metro.config.js#L1-L16) — Verificado: no define `config.transformer.getTransformOptions` ni `inlineRequires: true`.
- [index.ts](file:///d:/Github/PackRide/apps/mobile/index.ts#L1-L5) — Carga `./src/features/driving/services/background-location-task` y `./src/App` antes de registrar el componente raíz.
- [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L22-L74) — Verificado: importa estáticamente **todas** las pantallas (`AccountSettingsScreen`, `DrivingScreen`, `GroupLobbyScreen`, `HomeGroupsScreen`, `JoinConfirmationModal`, `QrScannerScreen`, `RoutePlanningScreen`, `PreferencesSettingsScreen`, `ProfileSettingsScreen`) y librerías nativas/de dominio. Búsqueda en `apps/mobile/src` confirma **`React.lazy` / `<Suspense>`: 0**.
- [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L149-L360) — Verificado: instancia síncronamente en *module scope* `sqliteExecutor`, `localRepo`, `refuelRepository`, `vehicleService`, `authService`, `groupService`, `groupRealtimeManager`, `routeProxyClient`, `poisProxyClient`, `reminderSpeaker`, `groupRouteService`, `groupRouteRealtimeManager`, `locationService`, `telemetryChannel`, `liveRouteRerouter`, `speedLimitService`, `telemetryMapController` y `syncEngine` antes del primer frame de Home.

### C-02 — Tormenta de arranque sobre `LocalRepository.opQueue`, `loadGroups()` y `SecureStore` chunked

- [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L980-L1032) — Verificado: en el montaje inicial dispara en paralelo `useAuthStore.getState().bootstrap()`, suscripción `NetInfo.addEventListener(...)` (que **incondicionalmente** ejecuta `handleConnectivityChange(online)` y `loadGroups(online)` aunque `online` no haya cambiado), `loadVehicle()`, `loadPreferences()` y `backfillOwnerId(currentUserId)` al estar `isSessionReady`.
- [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L1246-L1250) — Verificado: segundo `useEffect` que vuelve a llamar `useGroupStore.getState().loadGroups(isOnline)` en cuanto `isSessionReady` es `true`, duplicando la carga de grupos en arranque.
- [use-group-store.ts](file:///d:/Github/PackRide/apps/mobile/src/features/groups/store/use-group-store.ts#L137-L157) — Verificado: `loadGroups()` no tiene deduplicación en vuelo (`inFlight`) ni cooldown; siempre lee `listCachedGroups()` de SQLite y al recibir `remote` ejecuta `replaceCachedGroups(remote)`.
- [local-repository.ts](file:///d:/Github/PackRide/apps/mobile/src/features/sync/db/local-repository.ts#L193-L214) — Verificado: `LocalRepository.opQueue` serializa **todas** las lecturas, escrituras y transacciones en una única cadena FIFO de promesas.
- [local-repository.ts](file:///d:/Github/PackRide/apps/mobile/src/features/sync/db/local-repository.ts#L556-L563) — Verificado: `replaceCachedGroups()` ejecuta siempre `DELETE FROM groups_cache` seguido de `INSERT/ON CONFLICT` fila por fila con `GroupDTOSchema.parse(group)` en [upsertCachedGroupRaw](file:///d:/Github/PackRide/apps/mobile/src/features/sync/db/local-repository.ts#L473-L498).
- [secure-storage.ts](file:///d:/Github/PackRide/apps/mobile/src/features/auth/services/secure-storage.ts#L29-L52) — Verificado: `splitByByteSize` instancia `new TextEncoder()` en cada llamada y codifica carácter a carácter (`for (const char of value)`).
- [secure-storage.ts](file:///d:/Github/PackRide/apps/mobile/src/features/auth/services/secure-storage.ts#L80-L100) — Verificado: `getItem()` lee `chunk_count` y cada chunk secuencialmente desde Android Keystore sin caché en memoria.

### C-03 — 0/140 `<Pressable>` con feedback táctil inmediato y falta de lock anti-reentrada

- Métrica verificada sobre `apps/mobile/src` (excluyendo `__tests__`): **`Pressable=140 | android_ripple=0 | pressed_style=0 | lazy_suspense=0`**. Coincide exactamente con la auditoría.
- [HomeGroupsScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/groups/components/HomeGroupsScreen.tsx#L87-L208) — Verificado: `Perfil`, `Crear nuevo grupo`, `Escanear QR` y tarjetas de grupo (`onOpenLobby`) carecen de `android_ripple`, feedback `pressed` y guard síncrono anti-reentrada.
- [AccountSettingsScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/auth/components/AccountSettingsScreen.tsx#L142-L208) — Verificado: `← Volver` y acciones de formulario sin feedback táctil inmediato.
- [JoinConfirmationModal.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/groups/components/JoinConfirmationModal.tsx#L70-L170) — Verificado: opciones de plaza, selector Piloto/Copiloto, `Cancelar` y `Confirmar y unirse` sin `android_ripple` ni `pressed` (solo `disabled={isSubmitting}` en aceptar).
- [GroupLobbyScreen.tsx](file:///d:/Github/PackRide/apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx) — *(Citado en la auditoría en líneas 415-700; misma ausencia global de `android_ripple`/`pressed` confirmada por el conteo `0/140`.)*

### C-04 — `App.tsx` suscrito a 20+ slices de estado + efectos de `driving` activos en Home

- [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L430-L465) — Verificado: la raíz `App()` se suscribe simultáneamente a 20+ slices de `useAuthStore`, `useVehicleStore`, `useGroupStore`, `useRouteStore`, `useDrivingStore` y `usePoisStore`. Cualquier actualización en cualquiera de esos stores re-renderiza el árbol raíz.
- [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L604-L641) — Verificado: el `useEffect` que ejecuta `telemetryMapController.setMemberDirectory(...)`, `setGroupSettings(...)` y `usePoisStore.getState().initializeForGroup(...)` **no** tiene `if (!isTripActive) return;` al inicio, por lo que corre incluso en Home/Lobby cuando cambian `groups`, `activeTripMembers` o `currentUserId`. *(Nota positiva verificada: el `useEffect` de `ownProgressSM` en [App.tsx:1036-1080](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L1036-L1080) sí tiene guarda `if (!isTripActive || !activeDrivingGroupId) return;` antes de `tickReminder`, y `App.tsx` no se suscribe a `ownProgressSM`.)*
- [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L1297-L1570) — Verificado: recrea callbacks/lambdas inline para `HomeGroupsScreen`, `AccountSettingsScreen`, `ProfileSettingsScreen`, `PreferencesSettingsScreen`, `QrScannerScreen`, `GroupLobbyScreen`, `RoutePlanningScreen`, `DrivingScreen` y `JoinConfirmationModal` en cada render raíz.

## Root Cause Hypothesis

Los 4 hallazgos críticos forman una cadena causal directa verificada en el código fuente: (1) al no tener `inlineRequires: true` ni `React.lazy`, Hermes evalúa toda la app e instancia ~18 servicios síncronamente antes del primer frame (**C-01**); (2) al montarse `App.tsx`, múltiples efectos concurrentes (incluyendo un doble `loadGroups`, `NetInfo` sin deduplicación de estado y `bootstrap` con `SecureStore` chunked sin caché) compiten por la única cola FIFO `LocalRepository.opQueue` y Android Keystore (**C-02**); (3) la raíz `App.tsx` está suscrita a más de 20 slices de estado, pasa lambdas inline y mantiene un efecto de sincronización de telemetría/POIs sin guarda `isTripActive`, amplificando el stuttering en cascada (**C-04**); y (4) con **0/140 `<Pressable>`** provistos de `android_ripple` o feedback `pressed` y sin locks anti-reentrada en navegación, el usuario escucha el clic nativo de Android sin ver reacción visual mientras JS está ocupado, repite el toque y desencadena multiclics en ráfaga (**C-03**). **Confidence: high.**

## Proposed Remediation

**Preferred** (solo fase crítica, en el orden C-01 → C-02 → C-04 → C-03):

1. **C-01 (Arranque lazy):** Activar `inlineRequires: true` en `config.transformer.getTransformOptions` dentro de [metro.config.js](file:///d:/Github/PackRide/apps/mobile/metro.config.js). Envolver las pantallas secundarias (`DrivingScreen`, `RoutePlanningScreen`, `GroupLobbyScreen`, `QrScannerScreen`, `AccountSettingsScreen`, `ProfileSettingsScreen`, `PreferencesSettingsScreen`) con `React.lazy()` y `<Suspense fallback={...}>`. Mover la instanciación de servicios pesados de conducción (`LocationService`, `SpeedLimitService`, `LiveRouteRerouter`, `TelemetryMapController`, `telemetryChannel`) a getters *lazy singleton* inicializados solo al entrar/reanudar un viaje.
2. **C-02 (Eliminar tormenta de arranque):**
   - Añadir deduplicación `inFlightLoadGroups` y un cooldown mínimo (p. ej. 5 s) en [use-group-store.ts](file:///d:/Github/PackRide/apps/mobile/src/features/groups/store/use-group-store.ts).
   - En [App.tsx](file:///d:/Github/PackRide/apps/mobile/src/App.tsx), dentro de `NetInfo.addEventListener`, comparar `online` contra `isNetworkOnline` antes de llamar `setIsOnline`, `handleConnectivityChange` y `loadGroups`.
   - En [local-repository.ts](file:///d:/Github/PackRide/apps/mobile/src/features/sync/db/local-repository.ts), reemplazar `DELETE FROM groups_cache` incondicional en `replaceCachedGroups` por una actualización incremental (diff por `id`/`updated_at` y borrado solo de IDs ausentes).
   - En [secure-storage.ts](file:///d:/Github/PackRide/apps/mobile/src/features/auth/services/secure-storage.ts), elevar `new TextEncoder()` a *module scope* y añadir caché en memoria (invalidada en `setItem`/`removeItem`) para evitar lecturas repetidas secuenciales al Android Keystore.
   - Persistir en MMKV un flag de completado para ejecutar `backfillOwnerId` una sola vez por usuario.
3. **C-03 (Feedback táctil y anti-reentrada):** Crear un componente compartido `<ActionPressable />` con `android_ripple={{ color: "rgba(0,0,0,0.12)" }}`, feedback de opacidad inmediato vía `style={({ pressed }) => ...}` y guard síncrono basado en `useRef` (cooldown ~400 ms para navegación y bloqueo hasta resolver promesa en acciones async). Migrar primero los botones críticos de `HomeGroupsScreen`, `GroupLobbyScreen`, `AccountSettingsScreen`, `JoinConfirmationModal` y `DrivingScreen`.
4. **C-04 (Aislar `App.tsx`):** Extraer contenedores de ruta (`HomeRouteContainer`, `LobbyRouteContainer`, `MapRouteContainer`, `DrivingRouteContainer`) para que `App.tsx` solo se suscriba a `screen` e `invitationPreview`. Estabilizar callbacks con `useCallback` y añadir `if (!isTripActive) return;` al inicio del `useEffect` de [App.tsx:604-641](file:///d:/Github/PackRide/apps/mobile/src/App.tsx#L604-L641).

**Alternatives**:
- Para **C-03**, en vez de reemplazar los 140 `<Pressable>` de golpe en un solo PR, introducir `<ActionPressable />` y migrar primero las rutas principales (Home, Lobby, Perfil, JoinConfirmationModal, Driving) y el resto de forma incremental. *Trade-off:* menor riesgo de regresiones visuales/de tests, pero el resto de botones seguiría sin ripple temporalmente.
- Para **C-01**, mantener `DrivingScreen` con import estático si `React.lazy` generara un parpadeo perceptible al iniciar viaje en dispositivos lentos, apoyándose solo en `inlineRequires: true` y lazy singletons. *Trade-off:* transición instantánea al modo driving, pero algo más de carga en el bundle inicial de Home que con `React.lazy`.

**Files likely to change**:
- `apps/mobile/metro.config.js`
- `apps/mobile/src/App.tsx`
- `apps/mobile/src/features/groups/store/use-group-store.ts`
- `apps/mobile/src/features/sync/db/local-repository.ts`
- `apps/mobile/src/features/auth/services/secure-storage.ts`
- `apps/mobile/src/shared/components/ActionPressable.tsx` (nuevo)
- `apps/mobile/src/features/groups/components/HomeGroupsScreen.tsx`
- `apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx`
- `apps/mobile/src/features/auth/components/AccountSettingsScreen.tsx`
- `apps/mobile/src/features/groups/components/JoinConfirmationModal.tsx`

**Tests to add or update**:
- Unit test de `useGroupStore.loadGroups()`: llamadas concurrentes solo realizan 1 fetch remoto y respetan el cooldown.
- Unit test de `LocalRepository.replaceCachedGroups()`: no borra/reinserta filas sin cambios de `updated_at`.
- Unit test de `createSecureStorageAdapter()`: caché en memoria en `getItem()` e invalidación en `setItem()`/`removeItem()`.
- Unit test de `<ActionPressable />`: bloquea doble toque rápido dentro del cooldown y re-ejecuciones mientras una promesa async está pendiente.
- Verificación manual / `adb shell am start -W` en build `release` de emulador y prueba de triple toque rápido en Home y Lobby.

## Risks & Considerations

- **`inlineRequires: true` y efectos secundarios de módulo:** verificar que ningún servicio (especialmente `background-location-task` en `index.ts` o suscripciones Zustand) dependa del orden de evaluación en *module scope*.
- **Caché en memoria de `secure-storage.ts`:** debe invalidarse estrictamente en `setItem` y `removeItem` para evitar sesiones obsoletas tras logout/expiración/cambio de cuenta.
- **Anti-reentrada en `<ActionPressable />`:** un cooldown demasiado largo puede sentirse lento en botones legítimamente repetibles (controles de mapa/incremento); permitir configurar `lockMs` o desactivar el lock explícitamente.
- **Compatibilidad de tests con `React.lazy`:** asegurar `<Suspense>` en el árbol raíz y en los tests que monten `App.tsx`.
- **División de `App.tsx`:** mantener sin cambios los contratos de navegación, deep links y el orden de `useEffect` de ciclo de vida de viaje/GPS/telemetría.

## Open Questions

- [NEEDS CLARIFICATION: Confirmar si el valor de `cooldown` por defecto en `useGroupStore.loadGroups()` (p. ej. 5 s) debe permitir override explícito en acciones pull-to-refresh o tras crear/unirse a un grupo.]
- [NEEDS CLARIFICATION: Confirmar si se prefiere migrar los 140 `<Pressable>` a `<ActionPressable />` en una sola iteración o empezar solo por Home/Lobby/Perfil/JoinConfirmationModal/Driving.]
