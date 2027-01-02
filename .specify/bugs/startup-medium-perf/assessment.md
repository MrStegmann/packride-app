# Bug Assessment: Auditoría de Rendimiento — Problemas de Prioridad MEDIO (M-01 a M-05)

- **Slug**: startup-medium-perf
- **Created**: 2027-01-02T12:42:00+01:00
- **Source**: `docs/auditoria_rendimiento_cpu_ram_driving.md` (sección Nivel: Medio — candidatos M-01 a M-05)
- **Verdict**: valid
- **Severity**: medium

## Report (verbatim or summarized)

Fuente de verdad: [auditoria_rendimiento_cpu_ram_driving.md](file:///d:/Github/PackRide/docs/auditoria_rendimiento_cpu_ram_driving.md)

Se solicita analizar exclusivamente los **5 hallazgos de nivel MEDIO**:

- **M-01**: `GroupLobbyScreen.tsx` (1686 líneas): cálculos `O(N²)` en render, `ScrollView` y 4 `<Modal>` montados permanentemente.
- **M-02**: `ProfileSettingsScreen.tsx` (885 líneas): `<Modal>` con `<ScrollView>` interno sin virtualizar.
- **M-03**: `SpeedLimitService`: `POST` `verbose: true` a Valhalla `/locate` cada 2.5 s / 25 m.
- **M-04**: `refreshPoiRouteDistances` reconstruye todo el array `pois` cada 15 s / 150 m.
- **M-05**: `Top3Widget`, `TripSummaryPanel` y `SpeedLimitBadge` sin `React.memo`.

> [!NOTE]
> Este assessment excluye explícitamente los hallazgos de nivel **Crítico** (`C-01..C-04`), **Alto** (`A-01..A-05`) y **Bajo** (`B-01..B-05`).

## Symptom

Durante el uso normal del Lobby de grupos, la pantalla de perfil/vehículos y el modo conducción (`driving`), la aplicación ejecuta trabajo innecesario de CPU, memoria y red:
1. En `GroupLobbyScreen`, cada render recalcula estructuras derivadas en `O(N²)`, monta 4 modales cerrados (incluyendo el SVG de `<QRCode>`) y renderiza la lista completa sin virtualizar.
2. En `ProfileSettingsScreen`, al expandir el catálogo completo de vehículos se renderiza dentro de un `<ScrollView>` sin virtualizar (con una imprecisión menor en el informe de auditoría sobre qué `<ScrollView>` contiene el catálogo).
3. En `driving`, `SpeedLimitService` consulta Valhalla `/locate` con `verbose: true` cada 2.5 s / 25 m, `refreshPoiRouteDistances` muta la referencia de todo el array `pois` cada 15 s / 150 m rompiendo el `memo()` de `PoiMapLayer`, y los 3 widgets HUD (`Top3Widget`, `TripSummaryPanel`, `SpeedLimitBadge`) carecen de `React.memo`.

Se espera que las pantallas secundarias y los widgets de conducción eviten cómputos redundantes, mantengan virtualización/montaje condicional en listas y modales, reduzcan la frecuencia de red/parseo JSON y preserven la memoización de capas de mapa y componentes HUD.

## Reproduction

1. **M-01 (Lobby)**: Abrir un grupo en `GroupLobbyScreen` con varios pilotos/copilotos y disparar cualquier cambio de estado local (ej. abrir un modal, copiar enlace, escribir en el input de alias). Se re-ejecutan todos los `.filter()/.reduce()/.find()/.sort()` en render y permanecen montados los 4 `<Modal>` (incluido `<QRCode>`).
2. **M-02 (Perfil / Vehículos)**: Abrir `ProfileSettingsScreen`, pulsar `"Ver los N modelos"` para expandir el catálogo (`showAllCatalog = true`). Todos los elementos de `filteredCatalog` se renderizan en un `<ScrollView>` sin virtualizar.
3. **M-03 (SpeedLimitService)**: Iniciar conducción en ruta con movimiento continuo (`>= 25 m` cada `>= 2.5 s`). Se envían peticiones `POST` con `verbose: true` a Valhalla `/locate` cada 2.5 s con celdas de caché de ~22 m.
4. **M-04 (POIs / MapLibre)**: Conducir `>= 150 m` tras `>= 15 s` con POIs cargados en `usePoisStore`. `refreshPoiRouteDistances` crea una nueva referencia de `state.pois` vía `.map()`, provocando que `PoiMapLayer` ignore su `memo()` y re-serialice GeoJSON.
5. **M-05 (HUD Widgets)**: Durante un viaje activo, cualquier re-render de `DrivingScreen` (ej. cambio de velocidad a 1 Hz) reconcilia `Top3Widget`, `TripSummaryPanel` (que además recibe `remainingDistanceM` y `remainingEtaSec` sin redondear) y `SpeedLimitBadge`.

## Suspected Code Paths

### M-01 — `GroupLobbyScreen.tsx` (1686 líneas) — **Validado**
- `apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx:140-245` — `selfMember`, `selfVehicle`, `eligibleSuccessors`, `availableVehicles` (usa `.reduce()` con `acc.some()` y `lobbyMembers.find()` → `O(N²)`), `selfLinkedPilot`, `selfLinkedCopilot` y `eligibleCopilotCandidates` (`.filter().sort()`) se recalculan en cada render sin `useMemo`.
- `apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx:485` — `<ScrollView style={styles.scroll}>` renderiza toda la pantalla y la lista de miembros sin virtualización ni `React.memo` por fila.
- `apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx:877-963` — `<Modal visible={showAddSeatModal}>` montado permanentemente.
- `apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx:966-989` — `<Modal visible={showQrModal}>` montado permanentemente (incluye `<QRCode value={inviteUrl} size={200} />` con renderizado SVG aunque esté cerrado).
- `apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx:992-1059` — `<Modal visible={copilotTargetMember !== null}>` montado permanentemente.
- `apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx:1062-1132` — `<Modal visible={showAssignMyCopilotModal}>` montado permanentemente.
- *(Nota: `GroupLobbyScreen.tsx` ya utiliza `ActionPressable`, por lo que ese punto crítico previo está cubierto.)*

### M-02 — `ProfileSettingsScreen.tsx` (885 líneas) — **Validado (con matiz respecto a la auditoría)**
- `apps/mobile/src/features/vehicle/components/ProfileSettingsScreen.tsx:42` — `INITIAL_CATALOG_PREVIEW_COUNT = 6`.
- `apps/mobile/src/features/vehicle/components/ProfileSettingsScreen.tsx:273` — `<ScrollView contentContainerStyle={styles.scrollContent}>` (pantalla principal) contiene el **catálogo de vehículos** en `ProfileSettingsScreen.tsx:363` (`visibleCatalog.map(...)`). Cuando `showAllCatalog` es `false` solo renderiza 6 elementos; al pulsar `"Ver los N modelos"` (`showAllCatalog = true`), renderiza **todo** `filteredCatalog` sin virtualización.
- `apps/mobile/src/features/vehicle/components/ProfileSettingsScreen.tsx:459-478` — El `<Modal visible={formModalVisible}>` sí contiene un `<ScrollView keyboardShouldPersistTaps="handled">` en la línea 478, **pero** su contenido es únicamente el formulario manual de alta/edición (4 campos: modelo, combustible, capacidad, consumo), **no** el catálogo de vehículos.

### M-03 — `SpeedLimitService` — **Validado exactamente**
- `apps/mobile/src/features/driving/services/speed-limit-service.ts:10-15` — `DEFAULT_SPEED_LIMIT_COOLDOWN_MS = 2_500`, `DEFAULT_SPEED_LIMIT_MIN_MOVE_M = 25`, `MAX_CACHE_ENTRIES = 250`, `CACHE_GRID_STEP_DEG = 0.0002` (~22 m).
- `apps/mobile/src/features/driving/services/speed-limit-service.ts:119-148` — `extractRoadMetaFromValhallaLocate` crea múltiples arrays intermedios en cada respuesta (`withDistance`, `motoAccessible`, `drivablePool`, `candidates` y `pool.map((e) => e.distance)`).
- `apps/mobile/src/features/driving/services/speed-limit-service.ts:294-305` — Envía `POST` con `verbose: true` a `https://valhalla1.openstreetmap.de/locate`.

### M-04 — `refreshPoiRouteDistances` — **Validado (líneas de `App.tsx` actualizadas)**
- `apps/mobile/src/App.tsx:769-784` — Dispara `refreshPoiRouteDistances` cada `15_000 ms` y `movedSinceMatrixM >= 150`. *(Nota: la auditoría cita líneas 830–855; en el estado actual de `App.tsx` de 2113 líneas está en 769–784, y también en 728/756 al cambiar de celda OSM.)*
- `apps/mobile/src/features/pois/store/use-pois-store.ts:469-480` — `set((state) => ({ pois: state.pois.map(...) }))` reemplaza la referencia del array `pois` y clona cada POI coincidente solo para actualizar `route_distance_m` y `route_duration_sec`.
- `apps/mobile/src/features/pois/components/PoiMapLayer.tsx:34` — Aunque `PoiMapLayer` está envuelto en `memo()`, el cambio de referencia de `pois` invalida la memoización y provoca re-procesado/re-serialización del GeoJSON en MapLibre aunque no hayan cambiado las coordenadas.

### M-05 — Widgets HUD sin `React.memo` — **Validado**
- `apps/mobile/src/features/pois/components/Top3Widget.tsx:185` — `export function Top3Widget(...)` sin `memo()`. Renderiza iconos SVG (`PoiCategoryIcon`) y crea lambdas inline `() => onSelectCandidate(c.poi)` por cada fila.
- `apps/mobile/src/features/driving/components/TripSummaryPanel.tsx:136` — `export function TripSummaryPanel(...)` sin `memo()`. Renderiza SVGs (`ChevronIcon`, `FocusIcon`, `TrashIcon`) y lambdas inline en las filas expandidas. Recibe `remainingDistanceM` y `remainingEtaSec` sin redondear desde `apps/mobile/src/features/driving/components/DrivingScreen.tsx:1853-1858`.
- `apps/mobile/src/features/driving/components/SpeedLimitBadge.tsx:13` — `export function SpeedLimitBadge(...)` sin `memo()`. *(Matiz menor: no renderiza `react-native-svg`, solo `View`/`Text`, pero igualmente se reconcilia en cada render de `DrivingScreen`.)*

## Root Cause Hypothesis

Los 5 hallazgos **MEDIO** son reales y están confirmados en el código actual (confianza: **alta**). Responden a tres patrones comunes:
1. **Trabajo de render no acotado** (`M-01`, `M-02`, `M-05`): falta de `useMemo` en derivados `O(N²)` de Lobby, falta de montaje condicional en `<Modal>` cerrados (especialmente `<QRCode>`), expansión completa del catálogo de vehículos sin virtualización y ausencia de `React.memo` en los 3 widgets HUD.
2. **Acoplamiento de métricas dinámicas con datos geométricos** (`M-04`): almacenar `route_distance_m` y `route_duration_sec` dentro de los objetos del array `pois` obliga a recrear `state.pois` en cada refresco de matriz de rutas, anulando el `memo()` de `PoiMapLayer`.
3. **Throttling agresivo en red/parsing** (`M-03`): `SpeedLimitService` consulta Valhalla `/locate` con `verbose: true` y celdas de caché muy finas (~22 m), generando tráfico y basura JSON innecesarios.

Ninguno de estos 5 puntos por sí solo explica los bloqueos iniciales de +4 s en Home (eso corresponde a los críticos `C-01..C-04`), pero juntos degradan de forma sostenida CPU, RAM, red y fluidez en Lobby, Perfil y `driving`.

## Proposed Remediation

**Preferred**: Aplicar las optimizaciones acotadas a cada hallazgo **MEDIO** en el orden de menor riesgo / mayor retorno:

1. **M-01 (`GroupLobbyScreen.tsx`)**:
   - Envolver `selfMember`, `selfVehicle`, `eligibleSuccessors`, `availableVehicles`, `selfLinkedPilot`, `selfLinkedCopilot` y `eligibleCopilotCandidates` en `useMemo`.
   - Indexar miembros por `vehicle_id` en un `Map` para eliminar el patrón `O(N²)` de `.reduce()` + `.some()` + `.find()`.
   - Renderizar condicionalmente los 4 `<Modal>` (`{showAddSeatModal && <Modal ... />}`, `{showQrModal && <Modal ... />}`, etc.) para evitar mantener `<QRCode>` y árboles de modales montados cuando están cerrados.
   - Evaluar extraer `<MemberRow />` con `React.memo` si la lista de miembros sigue creciendo.

2. **M-02 (`ProfileSettingsScreen.tsx`)**:
   - En lugar de migrar el `<ScrollView>` del **modal de formulario** (solo tiene 4 campos, no es el cuello de botella real), virtualizar la **lista del catálogo de vehículos** cuando `showAllCatalog` está activo (p. ej. abriendo un modal selector de catálogo basado en `<FlatList initialNumToRender={12} windowSize={5} />` o sustituyendo el `<ScrollView>` principal por `<FlatList>`/`<SectionList>`).
   - Mantener el `<ScrollView keyboardShouldPersistTaps="handled">` dentro del modal de alta/edición manual.

3. **M-03 (`speed-limit-service.ts`)**:
   - Ajustar `DEFAULT_SPEED_LIMIT_COOLDOWN_MS` de `2_500` a `8_000`–`10_000` ms, `DEFAULT_SPEED_LIMIT_MIN_MOVE_M` de `25` a `80`–`150` m y `CACHE_GRID_STEP_DEG` de `0.0002` (~22 m) a `0.0005` (~55 m).
   - Reducir los arrays intermedios en `extractRoadMetaFromValhallaLocate` usando un solo bucle de selección del mejor *edge*.

4. **M-04 (`App.tsx` y `use-pois-store.ts`)**:
   - Aumentar el intervalo de refresco de matriz en `App.tsx:769-771` de `15_000 ms` / `150 m` a `30_000 ms` / `300 m`.
   - Separar `routeMetricsByPoiId: Record<string, { distance_m: number; duration_sec: number }>` en `use-pois-store.ts` para que `refreshPoiRouteDistances` no reemplace `state.pois` y `PoiMapLayer` mantenga estable su `memo()` y su fuente GeoJSON.
   - Leer `routeMetricsByPoiId` únicamente en los consumidores textuales/ranking (`Top3Widget` / selección de candidatos).

5. **M-05 (`Top3Widget.tsx`, `TripSummaryPanel.tsx`, `SpeedLimitBadge.tsx`, `DrivingScreen.tsx`)**:
   - Envolver `Top3Widget`, `TripSummaryPanel` y `SpeedLimitBadge` con `React.memo`.
   - En `DrivingScreen.tsx`, cuantizar `remainingDistanceM` (p. ej. pasos de 50–100 m) y `remainingEtaSec` (a minutos) antes de pasarlos a `TripSummaryPanel`.
   - Estabilizar los callbacks pasados a `Top3Widget` / `TripSummaryPanel` cuando sea necesario para que `memo()` surta efecto real.

**Alternatives**:
- Para **M-02**: si el catálogo de vehículos en `@packride/vehicle-catalog` es pequeño (<50 entradas), mantener el preview de 6 elementos y mostrar un modal con `<FlatList>` solo al pulsar `"Ver los N modelos"` evita reestructurar la pantalla principal con `SectionList` y minimiza riesgo de regresión.
- Para **M-04**: si se quiere un cambio mínimo sin migrar aún todos los consumidores de `PoiDTO.route_distance_m`, se puede verificar primero en `refreshPoiRouteDistances` si algún valor cambió de forma significativa (p. ej. `>= 50 m` o `>= 10 s`) antes de crear un nuevo array `pois`.

**Files likely to change**:
- `apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx`
- `apps/mobile/src/features/vehicle/components/ProfileSettingsScreen.tsx`
- `apps/mobile/src/features/driving/services/speed-limit-service.ts`
- `apps/mobile/src/features/pois/store/use-pois-store.ts`
- `apps/mobile/src/App.tsx`
- `apps/mobile/src/features/pois/components/Top3Widget.tsx`
- `apps/mobile/src/features/driving/components/TripSummaryPanel.tsx`
- `apps/mobile/src/features/driving/components/SpeedLimitBadge.tsx`
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx`

**Tests to add or update**:
- Tests unitarios para `SpeedLimitService`: verificar nuevos thresholds (`cooldownMs`, `minMoveM`, `CACHE_GRID_STEP_DEG`) y que la selección de *edge* mantiene idéntico resultado tras eliminar arrays intermedios.
- Tests unitarios para `use-pois-store.ts`: verificar que `refreshPoiRouteDistances` actualiza métricas sin mutar la referencia del array `pois` (si se separa `routeMetricsByPoiId`).
- Tests de componentes/render para `GroupLobbyScreen` (que los modales no se monten cuando están cerrados y las asignaciones de piloto/copiloto sigan funcionando), `ProfileSettingsScreen` (expansión/búsqueda del catálogo) y los 3 widgets HUD (`Top3Widget`, `TripSummaryPanel`, `SpeedLimitBadge`).

## Risks & Considerations

- **M-01 (Montaje condicional de `<Modal>`)**: al desmontar el modal al cerrar, cualquier estado interno no elevado se pierde (en `GroupLobbyScreen` los estados ya viven en el componente padre, así que el riesgo es bajo).
- **M-02 (Virtualización en `ScrollView`)**: nunca anidar un `<FlatList>` vertical dentro de otro `<ScrollView>` vertical en React Native (provoca warnings y problemas de scroll). Si se usa `<FlatList>` para el catálogo, debe ser el contenedor principal o vivir dentro de un `<Modal>` propio.
- **M-03 (Throttling de límites de velocidad)**: subir `cooldownMs` a 8–10 s y `minMoveM` a 80–150 m puede introducir un ligero retraso (pocos segundos) al cambiar de carretera/límite en intersecciones urbanas rápidas; conviene validar que el límite siga sintiéndose oportuno.
- **M-04 (Separar `routeMetricsByPoiId`)**: requiere actualizar todos los lectores de `poi.route_distance_m` y `poi.route_duration_sec` para mantener consistencia en el ranking del `Top3Widget`.
- **M-05 (`React.memo`)**: `memo()` no tendrá efecto en `Top3Widget` o `TripSummaryPanel` si el padre (`DrivingScreen`) recrea sus objetos `top3`, `waypoints` o callbacks en cada render.

## Open Questions

- [NEEDS CLARIFICATION: En M-03, ¿se acepta un retraso potencial de hasta 8–10 s / 80–150 m al actualizar el límite de velocidad en cambios rápidos de vía urbana, o se prefiere un valor intermedio como 5 s / 60 m?]
- [NEEDS CLARIFICATION: En M-04, ¿se prefiere la refactorización limpia (`routeMetricsByPoiId` separado de `pois`) o un guard mínimo de cambio significativo antes de tocar consumidores de `PoiDTO.route_distance_m`?]
- [NEEDS CLARIFICATION: En M-02, ¿cuántas entradas tiene actualmente `@packride/vehicle-catalog` y se prefiere abrir un modal con `FlatList` al expandir o migrar la pantalla principal a `SectionList`/`FlatList`?]
