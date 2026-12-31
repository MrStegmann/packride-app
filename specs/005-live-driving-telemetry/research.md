# Phase 0 Research: Conducción en Vivo, Mapa 3D y Telemetría

**Feature Branch**: `005-live-driving-telemetry` | **Date**: 2026-12-30

## 1. Decisiones Técnicas y Resolución de Incógnitas

### 1.1 Fórmula de *Dead Reckoning* (`v_ref`), ventana de activación y recuperación suave

- **Decision**:
  - **Ventana de activación**: `15 s` sin paquetes en vivo para un compañero por delante (`FR-014`).
  - **Tope de proyección**: `120 s` transcurridos desde el último paquete válido (`FR-014`). A partir de `120 s`, la proyección se detiene y el marcador permanece congelado en la última posición estimada con etiqueta *"Sin señal"*.
  - **Cálculo de `v_ref` (velocidad de referencia en `km/h`)**:
    1. Si existen compañeros activos en línea (`!is_estimated_dead_reckoning`, `is_driving = true`, `!is_copilot`, `!is_hidden_on_map`) con velocidad válida, se usa la **media aritmética** de sus velocidades suavizadas (acotada a `[5, 130] km/h`).
    2. Si no hay compañeros en línea en marcha, se usa la última `speed_kmh` válida del propio miembro perdido (si es `> 5 km/h`, acotada a `[5, 130] km/h`).
    3. Como último respaldo, se usa la velocidad media teórica de la ruta activa (`distance_m / eta_sec * 3.6`, si ambos son `> 0`), o `60 km/h` si no existe.
  - **Avance lineal**:
    - `s_est = min(s_last + (v_ref_kmh / 3.6) * elapsed_sec, route_total_length_m)` donde `elapsed_sec = clamp(now - last_ts, 0, 120)`.
    - Se proyecta `s_est` sobre la polilínea decodificada para obtener `{ lat, lng, heading_deg }` mediante interpolación por segmento.
  - **Recuperación suave al reconectar**:
    - Al recibir un paquete real con `seq > last_seq` para un miembro en modo `DeadReckoning`, se guarda el estado visual de origen (`estimated_lat`, `estimated_lng`) y se interpola linealmente hacia la posición real durante `1200 ms` (curva *ease-out* cúbica) usando el bucle de animación del buffer GeoJSON desacoplado de React.
- **Rationale**:
  - Evita saltos bruscos en túneles/puertos de montaña sin requerir llamadas a servidor ni almacenamiento persistente.
  - Usar la media del grupo en marcha refleja mejor el ritmo real en puertos de montaña que la velocidad máxima legal.
  - Acotar `v_ref` y `elapsed_sec <= 120 s` impide proyecciones absurdas si el usuario se ha detenido en un área sin cobertura.
- **Alternatives considered**:
  - Mantener el último punto congelado desde el segundo 0: rechazado porque el grupo percibe pérdida falsa de avance en túneles largos.
  - Extrapolación indefinida: rechazado porque puede proyectar al usuario hasta el destino aunque esté detenido.
  - Filtro de Kalman 2D fuera de ruta: rechazado por complejidad y deriva sobre carreteras con curvas; proyectar sobre la polilínea activa (`s`) es determinista y barato.

---

### 1.2 Tabla de Velocidades Legales de Respaldo en España (`maxspeed` fallback)

- **Decision**: Cuando el metadato `maxspeed` de OSM/Valhalla no está presente, `@packride/geo-core` expone `getSpeedLimitFallbackKmh(roadClass)` con la siguiente tabla basada en el Reglamento General de Circulación de España (DGT, límite para motocicletas/turismos):

| `roadClass` | Ejemplo en España | Límite de respaldo (`km/h`) |
| :--- | :--- | ---: |
| `motorway` | Autopista / Autovía | 120 |
| `trunk` | Vía rápida / Convencional principal | 90 |
| `primary` | Carretera nacional | 90 |
| `secondary` | Carretera autonómica | 90 |
| `tertiary` | Carretera provincial/local | 90 |
| `unclassified` | Carretera rural | 90 |
| `urban_multi_lane` | Avenida urbana (2+ carriles/sentido) | 50 |
| `residential` | Calle urbana (1 carril/sentido) | 30 |
| `living_street` | Zona residencial / plataforma única | 20 |
| `service` | Vía de servicio / parking | 30 |
| `unknown` | Sin clasificar (respaldo seguro) | 90 |

  - **Regla de aviso (`FR-013`)**: Un único estado discreto de aviso en **ámbar** cuando `smoothed_speed_kmh > limit_kmh + 5`.
- **Rationale**: Cubre de forma determinista y sin dependencias de red las vías de España; el margen `+5 km/h` absorbe ruido normal GNSS.
- **Alternatives considered**:
  - Doble nivel ámbar/rojo: descartado explícitamente en la clarificación `FR-013` del spec para evitar distracciones visuales en moto.
  - Asumir `120 km/h` por defecto cuando falta `maxspeed`: peligroso en carreteras secundarias de `90 km/h`.

---

### 1.3 Suavizado GNSS y *Offset* Anti-Solapamiento

- **Decision**:
  - **Velocidad GNSS suavizada**: media móvil exponencial (EMA) con `alpha = 0.3` (`smoothed = alpha * raw + (1 - alpha) * prev`). Se ignoran muestras con `!Number.isFinite(raw) || raw < 0`.
  - **Rumbo (`heading_deg`) suavizado**: EMA circular sobre `(cos(θ), sin(θ))` con `alpha = 0.25` únicamente cuando `raw_speed_kmh >= 5`. Por debajo de `5 km/h`, se congela el último rumbo válido para evitar giros erráticos de brújula en semáforos.
  - **Anti-solapamiento visual**:
    - La propia posición (`self`) siempre se renderiza en la capa superior (`z-index` máximo), opacidad `100%`, `iconOffset: [0, 0]`, `iconAllowOverlap: true`.
    - El Líder (si va por delante) se renderiza en la capa intermedia con halo/corona (`iconAllowOverlap: true`).
    - El resto de compañeros van en la capa inferior con `iconOpacity` configurable (por defecto `0.75`).
    - Si dos o más compañeros visibles comparten una distancia `< 15 m` respecto a `self` o entre sí, se aplica un *offset* determinista radial en píxeles (`±14 px` basado en hash/índice de `member_id`) solo a los marcadores no propios para mantener su legibilidad sin desplazar jamás la propia posición.
- **Rationale**: EMA en `(cos, sin)` resuelve correctamente la discontinuidad `359° -> 1°`. Los `SymbolLayer` / `ShapeSource` separados garantizan el orden de pintado en MapLibre GL Native sin depender del orden de las *features*.
- **Alternatives considered**:
  - Re-renderizar componentes `<MarkerView>` de React: rechazado por `CONST-ARCH-002` (mata los 60 FPS en actualizaciones de alta frecuencia).

---

### 1.4 Desacoplamiento React / MapLibre GL Native (`CONST-ARCH-002`)

- **Decision**:
  - `useDrivingStore` (Zustand) almacena únicamente **estado de baja frecuencia / UI**: `isDriving`, `cameraMode` (`"follow" | "free"`), `currentSpeedKmh`, `speedLimitKmh`, `isSpeeding`, `laggingAlert` (`{ memberId, displayName, distanceM, stoppedSec } | null`), `gpsPermissionStatus`, `isChannelConnected`, `ownProgressSM`, `activeGroupId`, `activeRouteId`.
  - Los datos de **alta frecuencia** (buffer `last_seq[member_id]`, posiciones reales/estimadas de todos los compañeros, *GeoJSON FeatureCollections* de `self`, `leader` y `peers`) residen en un controlador imperativo `TelemetryMapController` (objeto en memoria / `ref` fuera del ciclo de render de React) que:
    1. Actualiza las `ShapeSource` de MapLibre mediante `sourceRef.current?.setNativeProps(...)` o suscripción imperativa con *throttling* de `1 frame` (`requestAnimationFrame` / `<= 16 ms`).
    2. Solo notifica a Zustand cuando cambia un valor de UI discreto (p. ej. `Math.round(speedKmh)` o el estado booleano `isSpeeding` o `laggingAlert`).
- **Rationale**: Garantiza `60 FPS` constantes incluso con grupos de 9 motos emitiendo cada `2 s` y cumple estrictamente `CONST-ARCH-002`.
- **Alternatives considered**:
  - Guardar el diccionario completo de coordenadas en `useState` o en Zustand con selectores sin *ref*: provoca re-renders del árbol de mapa en cada paquete GPS.

---

### 1.5 Canal Realtime Broadcast Privado y RLS en `realtime.messages`

- **Decision**:
  - Canal privado por grupo: `group:{group_id}:telemetry` con configuración `{ config: { private: true, broadcast: { self: false, ack: false } } }`.
  - Evento Broadcast: `telemetry_frame`.
  - Políticas RLS en `realtime.messages` (nueva migración `supabase/migrations/20261230040000_telemetry_realtime_rls.sql`):
    - `FOR SELECT TO authenticated`: `extension = 'broadcast'` y `topic` coincide con `^group:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}:telemetry$` y `public.is_group_member(split_part(topic, ':', 2)::uuid)`.
    - `FOR INSERT TO authenticated`: misma validación (solo miembros activos `claimed` del grupo pueden emitir en su canal).
  - Ninguna tabla de PostgreSQL recibe `INSERT` por telemetría (`CONST-ARCH-004`).
  - Se valida el payload entrante con `TelemetryFrameDTOSchema.safeParse` y se descarta si `!success` o si `seq <= last_seq[member_id]`.
- **Rationale**: Cumple `CONST-ARCH-004`, `CONST-SEC-002` y `CONST-CTR-002`. El chequeo regex previo a `::uuid` evita errores de cast ante topics malformados.
- **Alternatives considered**:
  - Canal público Broadcast con filtrado en cliente: rechazado porque vulnera `CONST-SEC-002` (cualquiera con el UUID podría escuchar o inyectar posiciones).
  - Postgres Changes sobre una tabla `member_locations`: prohibido por `CONST-ARCH-004` y agotaría la cuota gratuita de Supabase.

---

### 1.6 Servicio GPS en Primer Plano (`LocationService`) y Permisos

- **Decision**:
  - Incorporar `expo-location` en `apps/mobile` para obtener:
    - Comprobación fiable de estado de permisos (`granted` / `denied` / `undetermined`) sin lanzar excepciones fatales.
    - Actualizaciones continuas con `timeInterval` adaptativo (`2000 ms` ciudad/cruces, `5000 ms` autopista `> 80 km/h`, `30000 ms` detenido).
    - Configuración de *Foreground Service* en Android (`ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION`, notificación persistente discreta) y `UIBackgroundModes: ["location", "audio"]` en iOS (`app.json`).
  - **Degradación segura (`FR-016`)**: Si el permiso está revocado o denegado, la app no colapsa; mantiene el mapa visible en modo planificación y muestra un banner no bloqueante con acción *"Abrir Ajustes"* (`Linking.openSettings()`).
  - **Navegación atrás al Lobby (`FR-015`)**: El ciclo de vida de `LocationService` y de la suscripción Broadcast se gestiona a nivel de App/store (fuera del *unmount* de `DrivingScreen`), de modo que volver al Lobby (`P-04`) no detiene el GPS ni el audio en segundo plano; solo se detiene cuando el viaje cambia a estado `completed` / `archived` (acción explícita del Líder).
- **Rationale**: `@maplibre/maplibre-react-native` `LocationManager` no ofrece control de `timeInterval` adaptativo ni configuración de *Foreground Service* Android para segundo plano al volver al Lobby.
- **Alternatives considered**:
  - Usar únicamente `MapLibreGL.LocationManager`: no permite ajustar `2 s / 5 s / 30 s`, no gestiona notificaciones de primer plano en Android 14+, ni expone estado detallado de permisos.

---

### 1.7 Privacidad en Logs (`CONST-SEC-004` / `FR-017`)

- **Decision**:
  - Ampliar `SENSITIVE_KEY_NAMES` en `apps/mobile/src/shared/safe-logger.ts` (y su equivalente en `supabase/functions/_shared/safe-logger.ts` para paridad) con `lat`, `lng`, `latitude`, `longitude` para que cualquier coordenada GPS exacta pasada accidentalmente al logger estructurado sea redactada como `[REDACTED]`.
  - Los logs operativos de telemetría únicamente pueden registrar contadores/métricas agregadas (`seq`, `connected`, `interval_ms`, `peer_count`, `dropped_count`, `is_driving`).
- **Rationale**: Protege por construcción contra fugas accidentales de PII/ubicación en logs (`CONST-SEC-004`).
- **Alternatives considered**:
  - Confiar solo en disciplina de revisión de PR: más frágil que una redacción automática en el logger central.

---

### 1.8 Preferencia de opacidad de marcadores no líderes (`GroupSettingsDTO`)

- **Decision**:
  - Añadir el campo opcional con default `peer_marker_opacity: z.number().min(0.2).max(1).default(0.75)` en `GroupSettingsDTOSchema` (`packages/shared-types/src/group.ts`), preservando retrocompatibilidad total con grupos existentes cuyo JSONB no incluya la clave (Zod aplica `0.75`).
- **Rationale**: `FR-011` y `US-03` especifican opacidad configurable (por defecto `75%`) para marcadores no líderes.
- **Alternatives considered**:
  - Hardcodear `0.75` sin exponerlo en `GroupSettingsDTO`: impediría configurarlo desde ajustes del grupo.

## 2. Resumen de Riesgos y Mitigaciones

| Riesgo | Mitigación |
| :--- | :--- |
| Pérdida de precisión GPS en túneles apaga `IS_DRIVING` | Histéresis estricta + retención de estado `IS_DRIVING = true` cuando llegan lecturas nulas/inválidas (`FR-003`). |
| Tormenta de re-renders React por telemetría de 9 motos | Buffer imperativo `TelemetryMapController` + actualización directa a `ShapeSource` fuera de React (`CONST-ARCH-002`). |
| Saltos visuales tras reconexión de *Dead Reckoning* | Interpolación lineal suave (`1200 ms` ease-out) desde la posición estimada hasta la real. |
| Exposición de ubicación de grupo a terceros | RLS obligatoria en `realtime.messages` verificando `public.is_group_member(...)` + `pgTAP` test de denegación. |
| Crash al revocar permiso GPS desde ajustes del SO | Chequeo defensivo de permisos + captura de errores + modo planificación con CTA `Linking.openSettings()`. |
