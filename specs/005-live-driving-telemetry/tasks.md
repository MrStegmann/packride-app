---

description: "Task list for feature 005-live-driving-telemetry implementation"
---

# Tasks: Conducción en Vivo, Mapa 3D y Telemetría

**Input**: Design documents from `/specs/005-live-driving-telemetry/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/telemetry-broadcast.md](./contracts/telemetry-broadcast.md), [contracts/geo-core-api.md](./contracts/geo-core-api.md)

**Tests**: Se incluyen tareas de tests unitarios (`Vitest`), de contrato (Zod) y de seguridad RLS (`pgTAP`) alineadas con `CONST-QA-002` (`≥ 85%` cobertura en `@packride/geo-core`, `≥ 70%` en `useDrivingStore`/utilidades de `apps/mobile`).

**Organization**: Las tareas están agrupadas por historia de usuario (US1–US5) para permitir implementación y validación incremental e independiente.

## Format: `[ID] [P?] [Story?] Description`

- **[P]**: Puede ejecutarse en paralelo (archivos distintos, sin dependencias de tareas incompletas).
- **[Story]**: Historia de usuario a la que pertenece la tarea (`[US1]`–`[US5]`). Solo en fases de historia.
- Cada tarea incluye la ruta exacta de archivo y, para campos con restricciones, cita explícita a `data-model.md` (`Entity.field`).

## Path Conventions

- Contratos compartidos: `packages/shared-types/src/` (sincronizados en `supabase/functions/_shared/shared-types/`)
- Lógica pura de geometría y telemetría: `packages/geo-core/src/`
- Backend / RLS: `supabase/migrations/`, `supabase/tests/database/`
- App móvil: `apps/mobile/src/features/driving/`, `apps/mobile/src/shared/`

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Dependencias nativas, permisos de ubicación en segundo plano y redacción de coordenadas en logs operativos (`CONST-SEC-004`).

- [X] T001 Añadir dependencia `expo-location` en `apps/mobile/package.json` y actualizar configuración de *Foreground Service* Android (`FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION`, `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`) y `UIBackgroundModes: ["location", "audio"]` en iOS dentro de `apps/mobile/app.json`
- [X] T002 [P] Ampliar `SENSITIVE_KEY_NAMES` con `lat`, `lng`, `latitude` y `longitude` para redactar coordenadas GPS exactas (`FR-017`, `CONST-SEC-004`) en `apps/mobile/src/shared/safe-logger.ts`
- [X] T003 [P] Ampliar `SENSITIVE_KEY_NAMES` con `lat`, `lng`, `latitude` y `longitude` en paridad con móvil en `supabase/functions/_shared/safe-logger.ts`
- [X] T004 [P] Añadir tests unitarios de redacción de `lat`/`lng`/`latitude`/`longitude` en `apps/mobile/src/shared/__tests__/safe-logger.test.ts`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Contratos compartidos Zod, migración RLS en `realtime.messages`, referenciación lineal base en `@packride/geo-core` y store Zustand de baja frecuencia.

**⚠️ CRITICAL**: Ninguna historia de usuario puede comenzar hasta completar esta fase.

- [X] T005 [P] Crear `TelemetryFrameDTOSchema`, `TELEMETRY_EVENT`, `TELEMETRY_DEFAULTS` y `buildTelemetryChannelName` en `packages/shared-types/src/telemetry.ts` validando todos los campos según `data-model.md` (`TelemetryFrameDTO.member_id`, `TelemetryFrameDTO.seq`, `TelemetryFrameDTO.lat`, `TelemetryFrameDTO.lng`, `TelemetryFrameDTO.heading_deg`, `TelemetryFrameDTO.speed_kmh`, `TelemetryFrameDTO.progress_s_m`, `TelemetryFrameDTO.is_driving`, `TelemetryFrameDTO.is_off_route`, `TelemetryFrameDTO.is_estimated_dead_reckoning`, `TelemetryFrameDTO.estimated_range_km`, `TelemetryFrameDTO.ts`)
- [X] T006 [P] Añadir campo `peer_marker_opacity` en `GroupSettingsDTOSchema` y `DEFAULT_GROUP_SETTINGS` en `packages/shared-types/src/group.ts` según `data-model.md` (`GroupSettingsDTO.peer_marker_opacity`, manteniendo `GroupSettingsDTO.lagging_threshold_km` y `GroupSettingsDTO.lagging_threshold_min`)
- [X] T007 Re-exportar `telemetry.ts` desde `packages/shared-types/src/index.ts` (depende de T005)
- [X] T008 Sincronizar copias de `telemetry.ts`, `group.ts` e `index.ts` en `supabase/functions/_shared/shared-types/` (depende de T006, T007)
- [X] T009 [P] Crear suite de tests de contrato Zod para `TelemetryFrameDTOSchema`, `buildTelemetryChannelName` y `GroupSettingsDTOSchema.peer_marker_opacity` en `packages/shared-types/src/__tests__/telemetry-schemas.test.ts` (depende de T007)
- [X] T010 [P] Crear migración RLS en `supabase/migrations/20261230040000_telemetry_realtime_rls.sql` con políticas `telemetry_broadcast_select` y `telemetry_broadcast_insert` sobre `realtime.messages` restringidas a `extension = 'broadcast'`, regex UUID v4 para `group:{id}:telemetry` y `public.is_group_member(...)` (sin crear tablas GPS persistentes, `CONST-ARCH-004`, `CONST-SEC-002`)
- [X] T011 [P] Crear tests `pgTAP` verificando denegación a usuarios no miembros/anon/topics malformados, acceso permitido a miembros `claimed`, ausencia de tablas GPS persistentes nuevas en `public` y `0` filas insertadas en `public.*` tras operaciones de telemetría (`SC-001`, `CONST-ARCH-004`) en `supabase/tests/database/004_telemetry_realtime_rls.test.sql` (depende de T010)
- [X] T012 [P] Implementar `haversineDistanceMeters`, `computeCumulativeDistances`, `projectPointOntoPolyline` y `pointAtDistanceOnPolyline` en `packages/geo-core/src/linear-referencing.ts` conforme a `contracts/geo-core-api.md`
- [X] T013 [P] Crear tests unitarios de `linear-referencing.ts` (proyección, inversa, bordes `[0, totalLength]` y rumbo) en `packages/geo-core/src/__tests__/linear-referencing.test.ts` (depende de T012)
- [X] T014 [P] Crear store Zustand de baja frecuencia `useDrivingStore` en `apps/mobile/src/features/driving/store/use-driving-store.ts` conforme a `data-model.md` (`DrivingState.activeGroupId`, `DrivingState.activeRouteId`, `DrivingState.samplingIntervalMs`, `DrivingState.cameraMode`, `DrivingState.laggingAlert`, `DrivingState.gpsPermissionStatus`, `LaggingAlert.reason`, más `isTripActive`, `isDriving`, `currentSpeedKmh`, `speedLimitKmh`, `isSpeeding`, `ownProgressSM`, `isChannelConnected`, `ownSeq`)

**Checkpoint**: Contratos compartidos, RLS en Realtime, geometría lineal base y store de baja frecuencia listos. Las historias US1–US5 pueden avanzar en paralelo o por prioridad.

---

## Phase 3: User Story 1 - Vista de Mapa en Modo Conducción 3D y Orientación en Marcha (Priority: P1) 🎯 MVP

**Goal**: Vista de conducción en mapa 3D (*heading-up*, pitch `50°`, posición propia en tercio inferior), zoom automático según velocidad, control *"Recentrar"* con retorno automático tras `10 s` y aviso discreto en ámbar al superar `maxspeed + 5 km/h`.

**Independent Test**: Iniciar viaje con ruta activa, simular velocidades urbanas y de autopista, desplazar manualmente la cámara y comprobar aparición de *"Recentrar"* + retorno automático a los `10 s`, y superar el límite en `> 5 km/h` verificando el único estado ámbar sin tapar el mapa.

### Tests for User Story 1

- [X] T015 [P] [US1] Crear tests unitarios para `smoothGnssSample`, `getSpeedLimitFallbackKmh`, `isSpeeding` y `shouldAcceptTelemetryFrame` en `packages/geo-core/src/__tests__/telemetry-math.test.ts` (cubre EMA velocidad, EMA circular rumbo con congelación `< 5 km/h`, tabla DGT España y delta `+5 km/h`)

### Implementation for User Story 1

- [X] T016 [P] [US1] Implementar `smoothGnssSample`, `getSpeedLimitFallbackKmh`, `isSpeeding` y `shouldAcceptTelemetryFrame` en `packages/geo-core/src/telemetry-math.ts` conforme a `contracts/geo-core-api.md` y tabla DGT de `research.md`
- [X] T017 [P] [US1] Crear componente discreto `SpeedLimitBadge` (velocidad suavizada frente a `maxspeed` o respaldo legal, único estado de aviso en ámbar cuando `isSpeeding === true`) en `apps/mobile/src/features/driving/components/SpeedLimitBadge.tsx`
- [X] T018 [US1] Crear pantalla `DrivingScreen` en `apps/mobile/src/features/driving/components/DrivingScreen.tsx` con mapa MapLibre 3D (`pitch` `50°` vía `TELEMETRY_DEFAULTS.cameraPitchDeg`, *heading-up*, usuario en tercio inferior, zoom automático por velocidad, capas `ShapeSource`/`SymbolLayer` con `ref` desacoplados de React), manejo de interacción manual → `cameraMode: "free"` + botón *"Recentrar"* + temporizador de retorno automático de `10 s` (`TELEMETRY_DEFAULTS.cameraRecenterTimeoutMs`) e integración de `SpeedLimitBadge` (depende de T014, T016, T017)

**Checkpoint**: US1 funciona de forma independiente como MVP de navegación visual 3D con indicador de velocidad y recentrado automático.

---

## Phase 4: User Story 2 - Sincronización Efímera y Privada de Telemetría Grupal (Priority: P1)

**Goal**: Intercambio de paquetes `telemetry_frame` únicamente por el canal privado Supabase Realtime Broadcast `group:{id}:telemetry` (`0` escrituras en PostgreSQL), validación estricta Zod en recepción y descarte silencioso de paquetes fuera de orden (`seq <= last_seq`).

**Independent Test**: Con dos miembros activos y un usuario no miembro, comprobar denegación RLS al externo, intercambio en tiempo real entre miembros sin nuevas filas en PostgreSQL y descarte de cualquier paquete con `seq <= last_seq` sin retroceso visual.

### Tests for User Story 2

- [X] T019 [P] [US2] Crear tests unitarios del controlador imperativo (descarte `seq <= last_seq`, validación Zod inválida sin loguear coordenadas, actualización de buffer sin notificar React en cada paquete) en `apps/mobile/src/features/driving/__tests__/telemetry-map-controller.test.ts`

### Implementation for User Story 2

- [X] T020 [P] [US2] Implementar `TelemetryChannel` en `apps/mobile/src/features/driving/services/telemetry-channel.ts` gestionando el canal privado `group:{id}:telemetry` (`config: { private: true, broadcast: { self: false, ack: false } }`), evento `telemetry_frame`, validación con `TelemetryFrameDTOSchema.safeParse` en emisión y recepción (`data-model.md`: `TelemetryFrameDTO.member_id`, `TelemetryFrameDTO.seq`, `TelemetryFrameDTO.ts`), y métricas agregadas sin coordenadas vía `safeLogger` (depende de T002, T007)
- [X] T021 [US2] Implementar `TelemetryMapController` en `apps/mobile/src/features/driving/services/telemetry-map-controller.ts` manteniendo `Map<string, LiveMemberTrack>` y `lastSeqByMember` fuera de React (`data-model.md`: `LiveMemberTrack.memberId`, `LiveMemberTrack.role`, `LiveMemberTrack.markerColor`, `LiveMemberTrack.connectivityState`, `LiveMemberTrack.stoppedSinceMs`, `LiveMemberTrack.recoveryTransition`), aplicando `shouldAcceptTelemetryFrame` y emitiendo *FeatureCollections* GeoJSON con *throttling* `requestAnimationFrame` (`<= 16 ms`) hacia las refs de `ShapeSource` (depende de T016, T020)
- [X] T022 [US2] Conectar `TelemetryChannel` y `TelemetryMapController` con las refs de `ShapeSource` en `apps/mobile/src/features/driving/components/DrivingScreen.tsx` y reflejar únicamente estado de conectividad (`isChannelConnected`) y `ownSeq` en `useDrivingStore` (depende de T018, T021)

**Checkpoint**: US2 asegura sincronización Broadcast privada, cero escrituras GPS en DB, validación Zod y descarte estricto de paquetes fuera de orden.

---

## Phase 5: User Story 3 - Visibilidad de Compañeros, *Culling* Trasero y Alerta de Rezagados (Priority: P1)

**Goal**: *Culling* trasero estricto sobre progreso lineal `s` (incluido el Líder si `s_lider <= s_self`), respeto a `is_hidden_on_map` e `is_off_route`, jerarquía visual fija (`self` 100%, Líder con corona/halo, resto opacidad configurable desde `peer_marker_opacity` default `0.75`), *offset* anti-solapamiento y pastilla periférica de rezagado excluyendo copilotos y ocultos.

**Independent Test**: Situar sobre la polilínea al usuario, al Líder y a compañeros delante/detrás, ocultar uno, desviar otro (`is_off_route = true`) y alejar al último conductor visible `> 2 km` del Líder o detenerlo `> 2 min`; comprobar visibilidad, jerarquía de capas y alerta periférica.

### Tests for User Story 3

- [X] T023 [P] [US3] Crear tests unitarios para `filterVisiblePeers`, `computeLaggingAlert` y `computeAntiOverlapOffsets` en `packages/geo-core/src/__tests__/group-visibility.test.ts` (incluido *culling* de Líder trasero, excepción `is_off_route`, exclusión `is_hidden_on_map` y `is_copilot`, y `self` siempre en `[0, 0]`)

### Implementation for User Story 3

- [X] T024 [P] [US3] Implementar `filterVisiblePeers`, `computeLaggingAlert` y `computeAntiOverlapOffsets` en `packages/geo-core/src/group-visibility.ts` conforme a `contracts/geo-core-api.md` y reglas de `data-model.md` (`LaggingAlert.reason`, `GroupSettingsDTO.lagging_threshold_km`, `GroupSettingsDTO.lagging_threshold_min`)
- [X] T025 [P] [US3] Crear componente periférico no intrusivo `LaggingPill` en `apps/mobile/src/features/driving/components/LaggingPill.tsx` mostrando nombre, distancia detrás del Líder o tiempo detenido según `LaggingAlert.reason` (`data-model.md`)
- [X] T026 [US3] Integrar `filterVisiblePeers`, `computeAntiOverlapOffsets` y `computeLaggingAlert` en `apps/mobile/src/features/driving/services/telemetry-map-controller.ts` separando las colecciones GeoJSON `self`, `leader` y `peers` y notificando a `useDrivingStore` solo cuando cambie `laggingAlert` (depende de T021, T024)
- [X] T027 [US3] Renderizar las tres capas ordenadas (`peers` con `peer_marker_opacity`, `leader` con halo/corona, `self` al `100%` nunca tapado), paleta fija de 9 colores de motocicleta y componente `LaggingPill` en `apps/mobile/src/features/driving/components/DrivingScreen.tsx` (depende de T022, T025, T026)

**Checkpoint**: US3 entrega jerarquía visual limpia, *culling* trasero exacto y alerta periférica de rezagados.

---

## Phase 6: User Story 4 - Detección de Conducción, Muestreo Adaptativo y Continuidad sin Señal (*Dead Reckoning*) (Priority: P1)

**Goal**: Histéresis `IS_DRIVING` (`> 15 km/h` por `> 5 s` activa; `< 5 km/h` por `> 10 s` libera; pérdida GPS en marcha retiene `true`), muestreo adaptativo `2 s / 5 s / 30 s` y *Dead Reckoning* sobre la polilínea (`15 s` activación, `120 s` tope congelado *"Sin señal"*, interpolación suave `1200 ms` al reconectar).

**Independent Test**: Simular rampa de velocidad, pérdida de GPS en túnel y parada; verificar intervalos `2 s / 5 s / 30 s`; cortar emisión de un compañero por delante y comprobar proyección semitransparente a los `15 s`, congelación a los `120 s` y transición suave al volver.

### Tests for User Story 4

- [X] T028 [P] [US4] Crear tests unitarios para `updateDrivingHysteresis` (activación, liberación y retención en pérdida GPS) y `computeAdaptiveGpsIntervalMs` en `packages/geo-core/src/__tests__/driving-state.test.ts`
- [X] T029 [P] [US4] Crear tests unitarios para `computeDeadReckoningReferenceSpeedKmh`, `stepDeadReckoning` (`online` / `dead_reckoning` / `frozen_no_signal`) e `interpolateRecoveryPosition` en `packages/geo-core/src/__tests__/dead-reckoning.test.ts`

### Implementation for User Story 4

- [X] T030 [P] [US4] Implementar `updateDrivingHysteresis` y `computeAdaptiveGpsIntervalMs` en `packages/geo-core/src/driving-state.ts` conforme a `contracts/geo-core-api.md`
- [X] T031 [P] [US4] Implementar `computeDeadReckoningReferenceSpeedKmh`, `stepDeadReckoning` e `interpolateRecoveryPosition` en `packages/geo-core/src/dead-reckoning.ts` conforme a `contracts/geo-core-api.md` y `research.md` (depende de T012)
- [X] T032 [US4] Implementar `LocationService` en `apps/mobile/src/features/driving/services/location-service.ts` usando `expo-location` con *Foreground Service* Android, ajuste dinámico de intervalo (`2000`/`5000`/`30000 ms`), histéresis `IS_DRIVING` con retención segura ante lecturas nulas/inválidas, proyección `s`, suavizado GNSS y captura defensiva de errores de permisos, obteniendo `maxspeed`/`roadClass` del tramo activo (fallback `getSpeedLimitFallbackKmh("unknown")` = `90 km/h` si no está presente) y calculando `is_off_route` cuando `lateralDistanceM > TELEMETRY_DEFAULTS.offRouteThresholdM` (depende de T001, T012, T016, T030)
- [X] T033 [US4] Ampliar `TelemetryMapController` en `apps/mobile/src/features/driving/services/telemetry-map-controller.ts` con ciclo de evaluación *Dead Reckoning* (`15 s`–`120 s`), estado congelado `frozen_no_signal` (`>= 120 s`), interpolación de recuperación *ease-out* (`1200 ms`) y propiedades GeoJSON de etiqueta (*"Posición estimada (Sin señal)"* / *"Sin señal"*) y semitransparencia (depende de T026, T031)
- [X] T034 [US4] Añadir estilo semitransparente y etiquetas de estado (*"Posición estimada (Sin señal)"* / *"Sin señal"*) en la capa de compañeros de `apps/mobile/src/features/driving/components/DrivingScreen.tsx` (depende de T027, T033)

**Checkpoint**: US4 completa la continuidad en carretera, túneles y zonas sin cobertura con muestreo adaptativo y *Dead Reckoning* con recuperación suave.

---

## Phase 7: User Story 5 - Navegación en Segundo Plano al Lobby y Degradación Segura sin Permiso GPS (Priority: P2)

**Goal**: Permitir volver al Lobby (`P-04`) sin finalizar el viaje ni detener GPS/telemetría/audio hasta que el Líder finalice explícitamente, y degradar de forma segura (sin crash) ante permiso de ubicación revocado mostrando un banner no bloqueante con botón *"Abrir Ajustes"*.

**Independent Test**: Pulsar *"Volver al Lobby"* durante un viaje y verificar que `LocationService` y `TelemetryChannel` siguen activos; revocar el permiso GPS y confirmar ausencia de cierres inesperados, mapa visible en modo planificación y CTA *"Abrir Ajustes"* operativo.

### Tests for User Story 5

- [X] T035 [P] [US5] Crear tests unitarios de `useDrivingStore` (transiciones `isTripActive`, `isDriving`, `cameraMode`, `gpsPermissionStatus`, `samplingIntervalMs`, `laggingAlert`, cobertura `≥ 70%`) en `apps/mobile/src/features/driving/__tests__/use-driving-store.test.ts`

### Implementation for User Story 5

- [X] T036 [P] [US5] Crear componente no bloqueante `GpsPermissionBanner` con acción *"Abrir Ajustes"* (`Linking.openSettings()`) en `apps/mobile/src/features/driving/components/GpsPermissionBanner.tsx`
- [X] T037 [US5] Integrar la ruta/estado de vista `driving` (`P-06`) en `apps/mobile/src/App.tsx` elevando el ciclo de vida de `LocationService` y `TelemetryChannel` por encima del *unmount* de `DrivingScreen` para que *"Volver al Lobby"* mantenga activo el viaje, el seguimiento GPS y el audio hasta el cierre explícito (depende de T014, T020, T032)
- [X] T038 [US5] Mostrar `GpsPermissionBanner` y degradar el mapa a modo planificación sin crash cuando `gpsPermissionStatus === "denied"` en `apps/mobile/src/features/driving/components/DrivingScreen.tsx` (depende de T034, T036)

**Checkpoint**: US5 completa la navegación persistente al Lobby y la tolerancia segura a revocación de permisos GPS.

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: Exportaciones públicas, verificación de gates de calidad (`CONST-QA-001`, `CONST-QA-002`), cobertura mínima y validación de `quickstart.md`.

- [X] T039 Exportar todas las funciones y tipos públicos nuevos (`linear-referencing`, `driving-state`, `telemetry-math`, `group-visibility`, `dead-reckoning`) desde `packages/geo-core/src/index.ts` (depende de T012, T016, T024, T030, T031)
- [X] T040 [P] Verificar sincronía y ejecución de `pnpm turbo typecheck lint` sin errores en los paquetes afectados (`@packride/shared-types`, `@packride/geo-core`, `@packride/mobile`) (depende de T037, T038, T039)
- [X] T041 [P] Ejecutar suites y cobertura obligatoria: `pnpm --filter @packride/shared-types test`, `pnpm --filter @packride/geo-core test:coverage` (`≥ 85%`) y `pnpm --filter @packride/mobile test:coverage` (`≥ 70%`) corrigiendo cualquier brecha de cobertura o test fallido (depende de T009, T013, T015, T019, T023, T028, T029, T035, T039)
- [X] T042 Ejecutar `npx supabase db reset; npx supabase test db` para validar aplicación limpia de la migración `20261230040000_telemetry_realtime_rls.sql` y pasar los tests `pgTAP` de `realtime.messages` (depende de T010, T011)
- [X] T043 Revisar y ejecutar los puntos aplicables de `specs/005-live-driving-telemetry/quickstart.md` documentando el resultado de validación de extremo a extremo

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: Sin dependencias — puede iniciarse de inmediato.
- **Phase 2 (Foundational)**: Depende de Phase 1 (o en paralelo para contratos/SQL independientes); **BLOQUEA** el arranque de US1–US5.
- **Phase 3 (US1 - P1 MVP)**: Depende de Phase 2 (`T014`).
- **Phase 4 (US2 - P1)**: Depende de Phase 2 (`T007`, `T010`) y conecta con `DrivingScreen.tsx` de US1 (`T018`).
- **Phase 5 (US3 - P1)**: Depende de Phase 2 (`T006`, `T012`) y amplía `telemetry-map-controller.ts` / `DrivingScreen.tsx` de US2.
- **Phase 6 (US4 - P1)**: Depende de Phase 2 (`T001`, `T012`) y amplía `telemetry-map-controller.ts` / `DrivingScreen.tsx` de US3.
- **Phase 7 (US5 - P2)**: Depende de Phase 2 (`T014`), `LocationService` (`T032`), `TelemetryChannel` (`T020`) y `DrivingScreen` (`T034`).
- **Phase 8 (Polish)**: Depende de la finalización de las fases de historia deseadas.

### User Story Dependencies

- **US1 (P1)**: Independiente tras Foundational — entrega el MVP visual 3D.
- **US2 (P1)**: Independiente en capa de red/controlador (`telemetry-channel.ts`, `telemetry-map-controller.ts`); se integra en `DrivingScreen.tsx` tras T018.
- **US3 (P1)**: Lógica pura (`group-visibility.ts`) y `LaggingPill.tsx` son independientes; integración final en `TelemetryMapController` y `DrivingScreen` tras US2.
- **US4 (P1)**: Lógica pura (`driving-state.ts`, `dead-reckoning.ts`) y `LocationService` son independientes; integración final en `TelemetryMapController` y `DrivingScreen` tras US3.
- **US5 (P2)**: `GpsPermissionBanner.tsx` y tests de `useDrivingStore` son independientes; integración en `App.tsx` y `DrivingScreen` tras US4.

### Parallel Opportunities

- **Setup**: `T002`, `T003` y `T004` en paralelo junto con `T001`.
- **Foundational**: `T005`, `T006`, `T010`, `T012` y `T014` en paralelo; después `T009`, `T011` y `T013`.
- **Dentro de US1**: `T015`, `T016` y `T017` en paralelo antes de `T018`.
- **Dentro de US2**: `T019` y `T020` en paralelo antes de `T021` → `T022`.
- **Dentro de US3**: `T023`, `T024` y `T025` en paralelo antes de `T026` → `T027`.
- **Dentro de US4**: `T028`, `T029`, `T030` y `T031` en paralelo antes de `T032`/`T033` → `T034`.
- **Dentro de US5**: `T035` y `T036` en paralelo antes de `T037` y `T038`.

---

## Parallel Example: User Story 1 & User Story 4

```bash
# US1 - Lanzar en paralelo módulos independientes:
Task: "T015 [P] [US1] Tests telemetry-math.test.ts"
Task: "T016 [P] [US1] Implementar packages/geo-core/src/telemetry-math.ts"
Task: "T017 [P] [US1] Crear SpeedLimitBadge.tsx"

# US4 - Lanzar en paralelo lógica pura y sus tests:
Task: "T028 [P] [US4] Tests driving-state.test.ts"
Task: "T029 [P] [US4] Tests dead-reckoning.test.ts"
Task: "T030 [P] [US4] Implementar packages/geo-core/src/driving-state.ts"
Task: "T031 [P] [US4] Implementar packages/geo-core/src/dead-reckoning.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Completar **Phase 1: Setup** (`T001`–`T004`).
2. Completar **Phase 2: Foundational** (`T005`–`T014`).
3. Completar **Phase 3: User Story 1** (`T015`–`T018`).
4. **STOP & VALIDATE**: Verificar mapa 3D *heading-up*, recentrado automático a los `10 s` y aviso discreto en ámbar de velocidad.

### Incremental Delivery

1. Setup + Foundational → contratos, RLS, geometría lineal y store base listos.
2. **+ US1 (P1)** → Vista de conducción 3D y límite de velocidad (MVP).
3. **+ US2 (P1)** → Telemetría efímera privada Broadcast con descarte por `seq`.
4. **+ US3 (P1)** → *Culling* trasero estricto, jerarquía visual de 9 colores y alerta de rezagados.
5. **+ US4 (P1)** → Histéresis `IS_DRIVING`, muestreo adaptativo `2/5/30 s` y *Dead Reckoning*.
6. **+ US5 (P2)** → Navegación persistente al Lobby y degradación segura sin permiso GPS.
7. **Polish** → Barrel exports, `typecheck`, `lint`, cobertura (`≥ 85%` / `≥ 70%`) y `pgTAP`.

---

## Notes

- Todas las tareas cumplen `- [ ] [TaskID] [P?] [Story?] Descripción con ruta`.
- **Cero escrituras GPS en PostgreSQL** (`CONST-ARCH-004`): únicamente la migración RLS sobre `realtime.messages`.
- Los PRs que incluyan `supabase/migrations/20261230040000_telemetry_realtime_rls.sql` requieren revisión adicional de seguridad/backend (`CONST-QA-003`).
- Al finalizar, confirmar cero coordenadas GPS en logs (`safe-logger.ts`) y cobertura mínima obligatoria (`CONST-QA-002`).

## Phase 9: Convergence

- [X] T044 Conectar la transición hacia `DrivingScreen` (`P-06`) y la llamada a `useDrivingStore.getState().startTrip({ groupId, routeId })` desde `apps/mobile/src/App.tsx` (al iniciar viaje en `RoutePlanningScreen.tsx` y al reentrar desde `GroupLobbyScreen.tsx` si `isTripActive === true`) per FR-015 / US1 / US5 (missing)
- [X] T045 Añadir soporte real de *Foreground Service* Android y tarea de ubicación en segundo plano (`startLocationUpdatesAsync` con `foregroundService`) en `apps/mobile/src/features/driving/services/location-service.ts` para mantener el muestreo adaptativo con pantalla bloqueada o app en segundo plano per FR-001 (partial)
- [X] T046 Blindar el cast UUID en `supabase/migrations/20261230040000_telemetry_realtime_rls.sql` usando `CASE WHEN realtime.topic() ~ '...' THEN public.is_group_member(split_part(realtime.topic(), ':', 2)::uuid) ELSE false END` y ejecutar `npx supabase db reset; npx supabase test db` (`T042`) para verificar `pgTAP` y `0` escrituras persistentes GPS per FR-007 / SC-001 / CONST-SEC-002 (partial)
- [X] T047 Sustituir los marcadores `CircleLayer` por iconografía fija de motocicleta rotada por `headingDeg` en `apps/mobile/src/features/driving/components/DrivingScreen.tsx` y corregir `circleTranslate` para pasar el vector `[offsetX, offsetY]` (en lugar del escalar `offsetX`) per FR-011 / US3/AC3 (partial)
- [X] T048 Conservar el último `ownProgressSM` conocido (en lugar de reiniciarlo a `0`) cuando `location?.coords` sea nulo durante una pérdida temporal de GPS en `apps/mobile/src/features/driving/services/location-service.ts` per FR-003 (partial)

## Phase 10: Convergence

- [X] T049 Añadir `expo-task-manager` en `apps/mobile/package.json` y registrar la tarea de fondo `TaskManager.defineTask(BACKGROUND_LOCATION_TASK_NAME, ...)` invocando `dispatchBackgroundLocations` al arrancar la app (`apps/mobile/index.ts` o módulo importado en `apps/mobile/src/App.tsx`) para que `Location.startLocationUpdatesAsync` funcione en Android/iOS en segundo plano per FR-001 (partial)
- [X] T050 Registrar `moto-marker.png` como imagen SDF (`sdf: true`) en `MapLibreGL.Images` dentro de `apps/mobile/src/features/driving/components/DrivingScreen.tsx` (o proveer variantes/tinte SDF) para que `iconColor: ["get", "markerColor"]` coloree cada motocicleta con la paleta fija de 9 colores de PackRide per FR-011 / US3/AC3 (partial)
- [X] T051 Acotar `progressSM` en el retorno de `stepDeadReckoning` (`packages/geo-core/src/dead-reckoning.ts`) a la longitud total de la polilínea cuando `projectedSM` exceda `totalLength`, evitando desfases en `s_lider - s_ultimo` y en el *culling* trasero per FR-014 / FR-012 (partial)

## Phase 11: Convergence

- [X] T052 Incluir `src/features/driving/store/use-driving-store.ts` (y `src/features/driving/services/telemetry-map-controller.ts`) en `coverage.include` de `apps/mobile/vitest.config.ts` y ejecutar `pnpm --filter @packride/mobile test:coverage` para medir y exigir el umbral obligatorio `≥ 70%` en líneas y ramas sobre `useDrivingStore` per CONST-QA-002 (partial)
