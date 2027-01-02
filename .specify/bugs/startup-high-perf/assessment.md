# Bug Assessment: Problemas de prioridad ALTO en rendimiento, CPU, RAM y renderizado (A-01 a A-05)

- **Slug**: startup-high-perf
- **Created**: 2027-01-02
- **Source**: [auditoria_rendimiento_cpu_ram_driving.md](file:///d:/Github/PackRide/docs/auditoria_rendimiento_cpu_ram_driving.md) (solo candidatos **ALTO**: A-01, A-02, A-03, A-04, A-05)
- **Verdict**: valid
- **Severity**: high

## Report (verbatim or summarized)

Fuente de verdad: [auditoria_rendimiento_cpu_ram_driving.md](file:///d:/Github/PackRide/docs/auditoria_rendimiento_cpu_ram_driving.md).

Alcance de esta evaluación: **únicamente los 5 candidatos clasificados como Alto**:

1. **A-01** — Validación Zod síncrona redundante (auditada como 65 `.parse()` + 17 `.safeParse()` = 82) en SQLite, MMKV y servicios.
2. **A-02** — `HomeGroupsScreen.tsx` usa `ScrollView` + doble `.filter()` sin memoizar + closures inline.
3. **A-03** — `syncMapHeading` hace `setState` en cada `onRegionIsChanging` + `onTouchMove` llama `handleManualInteraction` en cada píxel.
4. **A-04** — Monolito `DrivingScreen.tsx` (~2320 líneas) + `pitch 50°` 3D y `SymbolLayer` con `allowOverlap`.
5. **A-05** — Build Android de desarrollo (`dev-client` sin minificar, 4 ABIs, R8/`shrinkResources` desactivados en release).

*(Los candidatos Crítico, Medio y Bajo quedan explícitamente fuera de esta evaluación. Nota: en el árbol de trabajo actual ya se aplicaron partes de `startup-critical-perf`, p. ej. `ActionPressable` en `HomeGroupsScreen.tsx` y diff `id:updated_at` en `LocalRepository.replaceCachedGroups`.)*

## Symptom

Incluso tras las mitigaciones críticas previas, la aplicación mantiene sobrecarga innecesaria de CPU, presión de GC en Hermes, re-renders costosos y trabajo GPU elevado: en Home por doble filtrado y ausencia de virtualización de tarjetas, en la capa de datos por validación Zod redundante en lecturas/escrituras locales, en `DrivingScreen` por reconciliar un monolito de 2320 líneas en cada giro de cámara o actualización de 1 Hz con `pitch 50°` y `allowOverlap`, y en emulador/release por compilar 4 ABIs con R8/`shrinkResources` desactivados por defecto. Se esperaba validación Zod solo en fronteras externas, listas memoizadas/virtualizadas, gestos de mapa sin re-renders raíz y una configuración Android optimizada para release/profiling.

## Reproduction

1. **A-01 (Zod redundante)**: Cargar o refrescar grupos/miembros desde Supabase y luego leerlos desde caché local en `LocalRepository`; cada `GroupDTO`/`GroupLobbyMemberDTO` pasa por `.parse()` en red, al escribir en SQLite y al leer de SQLite. Al invocar `uiPrefs.getPoiCorridorCache(groupId)`, se ejecuta `JSON.parse` + `PoiDTOSchema.safeParse` por cada POI de forma síncrona.
2. **A-02 (HomeGroupsScreen)**: Abrir Home con múltiples grupos activos/archivados; cada re-render filtra `groups` dos veces y monta todas las tarjetas dentro de un `<ScrollView>` con closures `onPress` recreadas.
3. **A-03 (`syncMapHeading` / `onTouchMove`)**: En `DrivingScreen`, arrastrar o rotar el mapa; cada cambio de rumbo ≥1° llama `setMapHeadingDeg`, re-renderizando las 2320 líneas de `DrivingScreen`, y cada píxel de `onTouchMove` invoca `handleManualInteraction()`.
4. **A-04 (`DrivingScreen` monolito / 3D / `allowOverlap`)**: Conducir con el mapa activo en emulador (OpenGL por software/ANGLE); cada tick de 1 Hz reconcilia `DrivingScreen` completo mientras `pitch: 50` y las capas `SymbolLayer` (telemetría y POIs) fuerzan solapamiento de iconos/etiquetas.
5. **A-05 (Build Android)**: Revisar `apps/mobile/android/gradle.properties` y `apps/mobile/android/app/build.gradle`; el build compila las 4 ABIs con `EX_DEV_CLIENT_NETWORK_INSPECTOR=true` y en `release` deja `minifyEnabled` y `shrinkResources` en `false` por defecto.

`[NEEDS CLARIFICATION: Confirmar en profiling real con React Native DevTools y adb shell dumpsys gfxinfo qué porcentaje exacto del tiempo de frame corresponde a A-03/A-04 frente al overhead de dev-client (A-05).]`

## Suspected Code Paths

### A-01 — Validación Zod síncrona redundante
- **Conteo actual verificado** en `apps/mobile/src` (excluyendo `__tests__`): **67 `.parse()` + 17 `.safeParse()` = 84 llamadas** (la auditoría reportó 65 / 17 = 82; +2 por evolución menor del código).
- `apps/mobile/src/features/groups/services/group-service.ts:206` y `group-service.ts:221` — Frontera de red legítima: valida `GroupDTOSchema.parse(row)` en `listGroups()` y `GroupLobbyMemberDTOSchema.parse(row)` en `getLobbyMembers()`.
- `apps/mobile/src/features/sync/db/local-repository.ts:102-186` — `mapProfile`, `mapVehicle`, `mapTripLog`, `mapOutboxEvent`, `mapGroup` y `mapGroupLobbyMember` ejecutan `.parse()` en **cada lectura** de SQLite.
- `apps/mobile/src/features/sync/db/local-repository.ts:238,266,331,401,465,492` — `upsertProfile`, `upsertVehicleRaw`, `upsertTripLogRaw`, `enqueueOutboxEvent`, `upsertCachedGroupRaw` y `upsertCachedLobbyMemberRaw` vuelven a ejecutar `.parse()` en **cada escritura** a SQLite. *(Nota: `replaceCachedGroups` en L551-579 ya implementa diff por `id:updated_at`, reduciendo escrituras pero no eliminando el doble/triple parseo cuando hay cambios o lecturas.)*
- `apps/mobile/src/shared/mmkv-prefs.ts:304-335` — `getPoiCorridorCache` hace `JSON.parse` + `PoiDTOSchema.safeParse(item)` por cada POI y `setPoiCorridorCache` hace `PoiDTOSchema.parse(poi)` sin caché en memoria. *(Nota: actualmente `App.tsx:211-212` es el único punto que conecta este adaptador; el impacto depende de la frecuencia de lectura del corredor y su tamaño.)*

### A-02 — `HomeGroupsScreen.tsx` (`ScrollView` + doble `.filter()` + closures)
- `apps/mobile/src/features/groups/components/HomeGroupsScreen.tsx:56-57` — Ejecuta `groups.filter(...)` dos veces por render para derivar `activeGroups` y `archivedGroups` sin `useMemo`.
- `apps/mobile/src/features/groups/components/HomeGroupsScreen.tsx:149-222` — Usa `<ScrollView>` en lugar de `SectionList`/`FlatList`, montando todas las tarjetas a la vez y recreando `onPress={() => onOpenLobby(group.id)}` en cada `.map()` (L175 y L205) sin un componente `<GroupCard />` envuelto en `memo()`.
- *(Contraste positivo: el archivo ya utiliza `<ActionPressable />`, por lo que el feedback táctil y el lock anti-reentrada de C-03 ya no faltan aquí.)*

### A-03 — `syncMapHeading` y `onTouchMove` en `DrivingScreen.tsx`
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx:371,803-817,1294-1310` — `syncMapHeading` llama `setMapHeadingDeg(normalized)` cuando la variación es ≥1° dentro de `onRegionWillChange`, `onRegionIsChanging` y `onRegionDidChange`.
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx:1740-1743` — `mapHeadingDeg` solo se consume en la brújula (`accessibilityLabel` y `transform: [{ rotate: ... }]`), pero dispara un re-render de las 2320 líneas completas.
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx:1251-1258` — `onTouchMove` llama `handleManualInteraction()` en cada píxel de movimiento.
- **Contraste con el código actual (`DrivingScreen.tsx:745-769`)**: `handleManualInteraction()` sí evalúa `shouldTransitionToFreeCamera(...)` y evita llamar `setCameraMode("free")` cuando ya está en modo `"free"`, pero sigue llamando `useDrivingStore.getState()`, actualizando `userInteractionLockUntilRef.current = Date.now() + ...` y re-evaluando la guardia en cada evento de `onTouchMove` en lugar de hacer *early-return* al inicio del handler cuando `!isFollowingRef.current`.

### A-04 — Monolito `DrivingScreen.tsx` + `pitch 50°` 3D y `allowOverlap`
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx` — **2320 líneas** (la auditoría reportó 2319). Cualquier cambio de estado local o de store (`currentSpeedKmh`, `mapHeadingDeg`, `showRouteOptions`) reconcilia todo el árbol.
- `packages/shared-types/src/telemetry.ts:15` — Confirma `cameraPitchDeg: 50`, consumido en `DrivingScreen.tsx:623` y `DrivingScreen.tsx:1322`.
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx:1414-1535` — Múltiples `SymbolLayer` con `iconAllowOverlap: true`, `iconIgnorePlacement: true` y `textAllowOverlap: true` en capas de `peers`, `leader` y `self`.
- **Hallazgo adicional relacionado**: `apps/mobile/src/features/pois/components/PoiMapLayer.tsx:183-184` y `PoiMapLayer.tsx:286-287` también declaran `iconAllowOverlap: true` e `iconIgnorePlacement: true` para POIs y paradas de combustible.

### A-05 — Configuración Android (`dev-client`, 4 ABIs, sin R8 ni `shrinkResources`)
- `apps/mobile/android/gradle.properties:31` — `reactNativeArchitectures=armeabi-v7a,arm64-v8a,x86,x86_64` (4 ABIs).
- `apps/mobile/android/gradle.properties:53` — `EX_DEV_CLIENT_NETWORK_INSPECTOR=true`.
- `apps/mobile/android/app/build.gradle:69` — `def enableProguardInReleaseBuilds = (findProperty('android.enableProguardInReleaseBuilds') ?: false).toBoolean()`.
- `apps/mobile/android/app/build.gradle:115-116` — `shrinkResources` también en `false` por defecto; `minifyEnabled enableProguardInReleaseBuilds`.

## Root Cause Hypothesis

Los 5 hallazgos de prioridad **ALTO** están confirmados en el código actual con ligeras variaciones numéricas (84 llamadas Zod vs. 82; `DrivingScreen.tsx` con 2320 líneas vs. 2319; `handleManualInteraction` ya protege `setCameraMode` pero sigue ejecutándose por píxel en `onTouchMove`). En conjunto, introducen trabajo síncrono redundante en Hermes (Zod en SQLite/MMKV y doble `.filter()` en Home), re-renders de pantalla completa durante gestos/ticks en `DrivingScreen`, presión de rasterización GPU por `pitch: 50` + `allowOverlap` (extendido también a `PoiMapLayer`), y una configuración Android sin optimización R8/shrinkResources ni recorte de ABIs. **Confianza: high.**

## Proposed Remediation

**Preferred**:
1. **A-01 (Zod y caché MMKV)**: Mantener validación Zod estricta en fronteras externas (Supabase, Edge Functions, deep links). En `LocalRepository`, omitir `.parse()` en lecturas/escrituras de producción (o envolverlo bajo `if (__DEV__)` con mapeo directo desde `Raw*Row` en release) asumiendo que los datos fueron validados antes de persistirse. En `mmkv-prefs.ts`, añadir caché en memoria por `groupId` para `getPoiCorridorCache` (invalidada en `setPoiCorridorCache`) y validar en `__DEV__` al leer o al escribir.
2. **A-02 (`HomeGroupsScreen.tsx`)**: Memoizar `activeGroups` y `archivedGroups` en un solo `useMemo` con un único recorrido de `groups`. Extraer `<GroupCard />` envuelto en `React.memo` con callback estable y migrar el `<ScrollView>` a `<SectionList>` (o `<FlatList>` con encabezados).
3. **A-03 (`syncMapHeading` / `onTouchMove`)**: Extraer `<CompassButton />` para actualizar la rotación con `Animated.Value` / `useNativeDriver: true` o ref imperativo (evitando `setState` en `DrivingScreen` en cada evento `onRegion*`). En `onTouchMove`, añadir *early-return* si `!isFollowingRef.current && useDrivingStore.getState().cameraMode === "free"` (o throttle de actualización del ref de interacción).
4. **A-04 (Descomposición de `DrivingScreen` + GPU)**: Extraer subcomponentes con selectores atómicos (`DrivingMapView`, `DrivingSpeedHud`, `DrivingTop3Overlay`, `DrivingReminderOverlay`, `DrivingTripSummaryContainer`). Revisar `textAllowOverlap` en capas de etiquetas secundarias (`telemetry-peers-labels`) y evaluar limitar POIs visibles por distancia/zoom (incluyendo `PoiMapLayer.tsx`). Para el `pitch: 50`, valorar reducirlo en dispositivos/emuladores con bajo rendimiento gráfico o hacerlo configurable.
5. **A-05 (Android release & profiling)**: Habilitar `android.enableProguardInReleaseBuilds=true` y `android.enableShrinkResourcesInReleaseBuilds=true` en `gradle.properties` (verificando reglas de `proguard-rules.pro` para MapLibre/Hermes/SQLite/MMKV) y documentar/usar `-PreactNativeArchitectures=x86_64` para emulador y `arm64-v8a` para dispositivo físico en builds de profiling `release`.

**Alternatives**:
- En **A-01**, en lugar de omitir Zod completamente en SQLite en producción, usar un esquema ligero o validar únicamente en `upsert` (nunca en `map*` al leer). Reduce riesgo ante migraciones corruptas pero mantiene costo en escrituras.
- En **A-04**, mantener `pitch: 50` en dispositivos físicos reales y bajar `pitch` solo cuando se detecte emulador o modo ahorro. Evita degradar la UX 3D en teléfonos potentes.

**Files likely to change**:
- `apps/mobile/src/features/sync/db/local-repository.ts`
- `apps/mobile/src/shared/mmkv-prefs.ts`
- `apps/mobile/src/features/groups/components/HomeGroupsScreen.tsx`
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx`
- `apps/mobile/src/features/pois/components/PoiMapLayer.tsx` (si se ajusta `allowOverlap` en POIs)
- `packages/shared-types/src/telemetry.ts` (solo si se ajusta `cameraPitchDeg`)
- `apps/mobile/android/gradle.properties`
- `apps/mobile/android/app/build.gradle`
- `apps/mobile/android/app/proguard-rules.pro` (si R8 requiere reglas keep)

**Tests to add or update**:
- Unit tests en `local-repository` verificando que lecturas/escrituras siguen devolviendo DTOs válidos y sin regresiones en `backfillOwnerId`, `replaceCachedGroups` y `replaceGroupSnapshot`.
- Unit tests en `mmkv-prefs` verificando invalidación de caché en memoria de `getPoiCorridorCache` tras `setPoiCorridorCache`.
- Tests de `HomeGroupsScreen` verificando render de secciones activas/archivadas, estado vacío y navegación estable con `SectionList`/`FlatList`.
- Tests de `DrivingScreen` / `<CompassButton />` verificando que la rotación de brújula no provoca re-renders del contenedor y que `onTouchMove` respeta el modo `"free"`.
- Smoke test de build `release` Android con R8 y `shrinkResources` habilitados para confirmar que MapLibre, MMKV, SQLite y SecureStore no fallan por ofuscación.

## Risks & Considerations

- **A-01 (Seguridad/integridad de datos locales)**: Quitar Zod en lecturas SQLite/MMKV asume datos confiables escritos por la propia app. Si en el futuro cambia el esquema local sin migración limpia, los errores se manifestarán más tarde en tiempo de ejecución; mitigación: mantener `__DEV__` validation y migraciones explícitas de `sqlite-schema.ts`.
- **A-03 (Accesibilidad)**: Si `<CompassButton />` pasa a `Animated.Value`/ref, mantener actualizada la `accessibilityLabel` solo cuando el cambio sea significativo (ej. en `onRegionDidChange` o con throttle) para no perder accesibilidad.
- **A-04 (Regresiones visuales en mapa)**: Desactivar `textAllowOverlap` en `peers`/`leader` podría ocultar nombres de pilotos en pelotón compacto; probar con múltiples marcadores cercanos antes de decidir qué capas lo desactivan.
- **A-05 (R8 / Proguard)**: Activar `minifyEnabled` y `shrinkResources` en Android puede eliminar clases nativas invocadas por reflexión (especialmente `@maplibre/maplibre-react-native`, `expo-sqlite`, `react-native-mmkv` o `expo-secure-store`). Exige validación manual en un APK `release` antes de fusionar.

## Open Questions

- [NEEDS CLARIFICATION: ¿Se desea mantener `pitch: 50` en dispositivos físicos reales y degradarlo solo en emulador, o reducirlo globalmente?]
- [NEEDS CLARIFICATION: Para A-01 en `LocalRepository`, ¿se prefiere validación Zod solo en `__DEV__` o mantener validación ligera en `upsert` y omitirla únicamente en lecturas (`map*`)?]
- [NEEDS CLARIFICATION: Para A-05, ¿qué ABI de emulador/dispositivo se usa habitualmente para perfilar (`x86_64`, `arm64-v8a`)?]
