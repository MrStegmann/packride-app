# Data Model: Conducción en Vivo, Mapa 3D y Telemetría

**Feature Branch**: `005-live-driving-telemetry` | **Date**: 2026-12-30

> **Nota arquitectónica (`CONST-ARCH-004`)**: Esta funcionalidad NO crea tablas persistentes para posiciones GPS. La telemetría en vivo es 100% efímera (Supabase Realtime Broadcast + estado en memoria en cliente). La única migración SQL añade políticas RLS en `realtime.messages` para el canal privado `group:{id}:telemetry`.

## 1. Entidades de Contrato Compartido (`@packride/shared-types`)

### 1.1 `TelemetryFrameDTO` (Efímero — Broadcast)

Archivo: `packages/shared-types/src/telemetry.ts` (y exportado desde `index.ts`).

| Campo | Tipo | Validación Zod | Descripción |
| :--- | :--- | :--- | :--- |
| `member_id` | `string` | `UuidV4Schema` | Identificador del miembro (`group_members.id`). |
| `seq` | `number` | `z.number().int().positive()` | Entero monotónico incremental por emisor para descarte de paquetes fuera de orden (`seq <= last_seq`). |
| `lat` | `number` | `z.number().finite().min(-90).max(90)` | Latitud WGS84. |
| `lng` | `number` | `z.number().finite().min(-180).max(180)` | Longitud WGS84. |
| `heading_deg` | `number` | `z.number().finite().min(0).max(360)` | Rumbo en grados (`0` = Norte, horario). |
| `speed_kmh` | `number` | `z.number().finite().min(0).max(350)` | Velocidad GNSS suavizada en `km/h`. |
| `progress_s_m` | `number` | `z.number().finite().min(0)` | Progreso lineal `s` sobre la polilínea activa en metros. |
| `is_driving` | `boolean` | `z.boolean()` | Estado de conducción con histéresis (`FR-002`, `FR-003`). |
| `is_off_route` | `boolean` | `z.boolean()` | Indica si el miembro está desviado de la polilínea activa. |
| `is_estimated_dead_reckoning` | `boolean` | `z.boolean()` | `false` cuando lo emite el dispositivo real; `true` en representaciones estimadas localmente. |
| `estimated_range_km` | `number \| null` | `z.number().finite().min(0).nullable().optional()` | Autonomía estimada opcional (suministrada por `FEAT-006`). |
| `ts` | `string` | `IsoUtcTimestampSchema` | Marca de tiempo ISO-8601 UTC de captura. |

### 1.2 Extensión compatible en `GroupSettingsDTOSchema`

Archivo: `packages/shared-types/src/group.ts`.

| Campo añadido | Tipo | Default | Validación | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `peer_marker_opacity` | `number` | `0.75` | `z.number().min(0.2).max(1)` | Opacidad de marcadores no líderes en el mapa (`FR-011`). |

Campos ya existentes reutilizados:
- `lagging_threshold_km` (default `2`)
- `lagging_threshold_min` (default `2`)

### 1.3 Constantes de Telemetría y Canales

```ts
export const TELEMETRY_EVENT = "telemetry_frame" as const;

export const TELEMETRY_DEFAULTS = {
  cityIntervalMs: 2_000,
  highwayIntervalMs: 5_000,
  stoppedIntervalMs: 30_000,
  highwaySpeedThresholdKmh: 80,
  drivingStartSpeedKmh: 15,
  drivingStartHoldMs: 5_000,
  drivingStopSpeedKmh: 5,
  drivingStopHoldMs: 10_000,
  cameraPitchDeg: 50, // dentro del rango 45°–55°
  cameraRecenterTimeoutMs: 10_000,
  deadReckoningStartMs: 15_000,
  deadReckoningMaxMs: 120_000,
  deadReckoningRecoveryMs: 1_200,
  speedWarningDeltaKmh: 5,
  defaultPeerOpacity: 0.75,
  offRouteThresholdM: 50,
} as const;

export function buildTelemetryChannelName(groupId: string): string;
// -> `group:${validUuidV4}:telemetry`
```

## 2. Estructuras Volátiles en Cliente

### 2.1 `LiveMemberTrack` (en memoria dentro de `TelemetryMapController`, NO en React state)

| Campo | Tipo | Descripción |
| :--- | :--- | :--- |
| `memberId` | `UuidV4` | ID del miembro. |
| `displayName` | `string` | Nombre visible (desde `group_members`). |
| `role` | `"leader" \| "member"` | Rol en el grupo. |
| `isCopilot` | `boolean` | Si es copiloto (`is_copilot`). |
| `isHiddenOnMap` | `boolean` | Visibilidad forzada (`is_hidden_on_map`). |
| `markerColor` | `MarkerColorHex` | Color cerrado de `MARKER_COLOR_PALETTE`. |
| `lastSeq` | `number` | Último `seq` aceptado (`seq <= lastSeq` se descarta). |
| `lastRealFrame` | `TelemetryFrameDTO` | Último paquete real recibido. |
| `lastReceivedAtMs` | `number` | Timestamp monotónico local (`Date.now()`) del último paquete real. |
| `displayLat` | `number` | Latitud actual mostrada (real, estimada o interpolada). |
| `displayLng` | `number` | Longitud actual mostrada. |
| `displayHeadingDeg` | `number` | Rumbo actual mostrado. |
| `displayProgressSM` | `number` | Progreso lineal `s` actual mostrado o estimado. |
| `connectivityState` | `"online" \| "dead_reckoning" \| "frozen_no_signal"` | Estado de continuidad. |
| `stoppedSinceMs` | `number \| null` | Instante desde el que `speed_kmh < 5` para cálculo de rezagado detenido. |
| `recoveryTransition` | `{ fromLat, fromLng, startedAtMs, durationMs } \| null` | Estado temporal de interpolación suave al reconectar. |

### 2.2 `DrivingState` (`useDrivingStore` — Zustand, solo estado de baja frecuencia)

| Campo | Tipo | Descripción |
| :--- | :--- | :--- |
| `activeGroupId` | `UuidV4 \| null` | Grupo en conducción activa. |
| `activeRouteId` | `UuidV4 \| null` | Ruta activa del grupo. |
| `isTripActive` | `boolean` | `true` mientras el viaje no haya finalizado (persiste al volver al Lobby). |
| `isDriving` | `boolean` | Estado `IS_DRIVING` con histéresis (`FR-002`, `FR-003`). |
| `samplingIntervalMs` | `2000 \| 5000 \| 30000` | Intervalo GNSS adaptativo actual (`FR-001`). |
| `cameraMode` | `"follow" \| "free"` | Seguimiento automático 3D vs. interacción manual (`FR-005`). |
| `currentSpeedKmh` | `number` | Velocidad suavizada redondeada para HUD. |
| `speedLimitKmh` | `number` | Límite `maxspeed` o respaldo legal en España. |
| `isSpeeding` | `boolean` | `true` si `smoothedSpeedKmh > speedLimitKmh + 5` (`FR-013`). |
| `ownProgressSM` | `number` | Progreso lineal `s` del usuario propio. |
| `laggingAlert` | `LaggingAlert \| null` | Alerta periférica de rezagado (`FR-012`). |
| `gpsPermissionStatus` | `"unknown" \| "granted" \| "denied"` | Estado del permiso GNSS (`FR-016`). |
| `isChannelConnected` | `boolean` | Estado de suscripción al canal Broadcast privado. |
| `ownSeq` | `number` | Último `seq` emitido por este cliente. |

### 2.3 `LaggingAlert`

```ts
export interface LaggingAlert {
  memberId: string;
  displayName: string;
  reason: "distance" | "stopped" | "both";
  distanceBehindLeaderM: number;
  stoppedDurationSec: number;
}
```

## 3. Reglas de Transición de Estados

### 3.1 `IS_DRIVING` (Histéresis y retención segura en túneles)

```mermaid
stateDiagram-v2
    [*] --> Stopped: Inicial (IS_DRIVING = false)
    Stopped --> Stopped: speed <= 15 km/h o duración <= 5 s (resetea timer)
    Stopped --> Driving: speed > 15 km/h sostenido > 5 s
    Driving --> Driving: speed >= 5 km/h o duración <= 10 s (resetea timer)
    Driving --> Driving: Pérdida de señal GPS (mantiene IS_DRIVING = true)
    Driving --> Stopped: lectura GPS válida < 5 km/h sostenido > 10 s
```

### 3.2 Conectividad de Compañero (*Dead Reckoning*)

```mermaid
stateDiagram-v2
    [*] --> Online: Primer paquete válido
    Online --> Online: Nuevo paquete con seq > lastSeq
    Online --> DeadReckoning: Sin paquetes >= 15 s
    DeadReckoning --> DeadReckoning: 15 s <= sin paquetes < 120 s (proyecta sobre polilínea)
    DeadReckoning --> FrozenNoSignal: Sin paquetes >= 120 s (congela marcador "Sin señal")
    DeadReckoning --> Online: Paquete nuevo (interpola suave 1.2 s)
    FrozenNoSignal --> Online: Paquete nuevo (interpola suave 1.2 s)
```

### 3.3 Cámara 3D y Recentrado

```mermaid
stateDiagram-v2
    [*] --> Follow: Apertura de DrivingScreen (pitch 50°, heading-up)
    Follow --> Free: Usuario arrastra o gira manualmente el mapa
    Free --> Follow: Pulsa "Recentrar"
    Free --> Follow: 10 s sin interacción táctil adicional
```

### 3.4 Visibilidad y *Culling* Trasero (`FR-010`)

Orden de evaluación para cada integrante remoto `m`:
1. Si `m.isHiddenOnMap === true` → **NO renderizar** (excluido también de alerta de rezagados).
2. Si `m.isOffRoute === true` → **RENDERIZAR** en su `(displayLat, displayLng)` real (sin *culling* trasero por `s`).
3. En caso contrario (`isOffRoute === false`) → **RENDERIZAR** solo si `m.displayProgressSM > self.progressSM`. Si `m.displayProgressSM <= self.progressSM`, **NO renderizar** (incluido el Líder, sin excepciones).

### 3.5 Alerta de Rezagado (`FR-012`)

Candidatos elegibles: todos los conductores activos (`self` + remotos) con `isCopilot === false` y `isHiddenOnMap === false`.
- **Referencia del Líder**: `s_lider` se toma del miembro con `role === "leader"`; si el Líder tiene `isHiddenOnMap === true` o `isOffRoute === true`, la evaluación por distancia se omite hasta recuperar un Líder visible en ruta (evita falsas alertas por desvío/ocultación).
- **Último conductor por distancia**: candidato `u` con menor `displayProgressSM`; cumple condición `distance` si `s_lider - s_u > lagging_threshold_km * 1000`.
- **Detenido**: cualquier candidato elegible `u` en marcha previa con `stoppedDurationSec > lagging_threshold_min * 60` (si hay varios, priorizar el de menor `displayProgressSM`).
- **Unificación en `LaggingAlert` único**: si un candidato cumple `distance` y `stopped`, `reason = "both"`; si difieren, priorizar `stopped` por seguridad vial y, en empate, `distance` sobre el último conductor.

## 4. Políticas RLS en Base de Datos (`realtime.messages`)

Migración: `supabase/migrations/20261230040000_telemetry_realtime_rls.sql`.

- **No crea tablas nuevas**.
- Añade políticas sobre `realtime.messages`:
  - `telemetry_broadcast_select`: `FOR SELECT TO authenticated` cuando `extension = 'broadcast'` y `topic` cumple regex `^group:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}:telemetry$` y `public.is_group_member(split_part(topic, ':', 2)::uuid)`.
  - `telemetry_broadcast_insert`: `FOR INSERT TO authenticated` con la misma condición `WITH CHECK`.
