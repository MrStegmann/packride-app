# Contract: API Pura de Dominio en `@packride/geo-core`

**Feature Branch**: `005-live-driving-telemetry` | **Date**: 2026-12-30

Todas las funciones de cálculo geométrico, histéresis, filtrado, suavizado y *Dead Reckoning* son puras, deterministas y residen en `packages/geo-core/src/` (cobertura objetivo `≥ 85%`, `CONST-QA-002`).

## 1. Referenciación Lineal y Polilínea (`linear-referencing.ts`)

- `haversineDistanceMeters(a: LatLng, b: LatLng): number`
  - Distancia geodésica aproximada en metros entre dos coordenadas WGS84.
- `computeCumulativeDistances(points: readonly LatLng[]): number[]`
  - Longitud acumulada en metros desde `points[0]` (índice `0` = `0`).
- `projectPointOntoPolyline(point: LatLng, points: readonly LatLng[], cumulativeDistances?: readonly number[]): { sMeters: number; lateralDistanceM: number; projectedPoint: LatLng; headingDeg: number }`
  - Proyecta un punto sobre la polilínea activa usando proyección equirectangular local por segmento; devuelve `s` acumulado en metros, distancia lateral al eje, punto proyectado y rumbo del segmento.
- `pointAtDistanceOnPolyline(sMeters: number, points: readonly LatLng[], cumulativeDistances?: readonly number[]): { point: LatLng; headingDeg: number }`
  - Inversa de proyección: dada una distancia `s` (acotada a `[0, totalLength]`), interpola `{ lat, lng }` y el rumbo del segmento.
- `isOffRoute = lateralDistanceM > TELEMETRY_DEFAULTS.offRouteThresholdM` (default `50 m`, salvo que `FEAT-004` provea un umbral específico de corredor).

## 2. Conducción e Histéresis (`driving-state.ts`)

- `updateDrivingHysteresis(state: DrivingHysteresisState, sample: { speedKmh: number | null; nowMs: number }): DrivingHysteresisState`
  - Si `speedKmh === null` o `!Number.isFinite(speedKmh)` (pérdida temporal de GPS en túnel), conserva `isDriving` sin cambios y no avanza el temporizador de parada (`FR-003`).
  - Si `!state.isDriving`: acumula tiempo con `speedKmh > 15`; transiciona a `isDriving = true` cuando supera `5_000 ms`.
  - Si `state.isDriving`: acumula tiempo con `speedKmh < 5`; transiciona a `isDriving = false` cuando supera `10_000 ms`.
- `computeAdaptiveGpsIntervalMs(input: { speedKmh: number; isDriving: boolean }): 2000 | 5000 | 30000`
  - `> 80 km/h` → `5000`.
  - `!isDriving && speedKmh < 5` → `30000`.
  - Resto (ciudad/cruces) → `2000`.

## 3. Suavizado GNSS y Límites de Velocidad (`telemetry-math.ts`)

- `smoothGnssSample(prev: SmoothedGnssState | null, raw: { speedKmh: number; headingDeg: number }): SmoothedGnssState`
  - EMA de velocidad (`alpha = 0.3`) y EMA circular `(cos, sin)` de rumbo (`alpha = 0.25` cuando `speedKmh >= 5`; congela rumbo cuando `< 5`).
- `getSpeedLimitFallbackKmh(roadClass?: RoadClass | null): number`
  - Tabla legal DGT España (`motorway: 120`, `trunk/primary/secondary/tertiary/unclassified/unknown: 90`, `urban_multi_lane: 50`, `residential/service: 30`, `living_street: 20`).
- `isSpeeding(smoothedSpeedKmh: number, limitKmh: number, deltaKmh?: number): boolean`
  - Por defecto `deltaKmh = 5`; devuelve `smoothedSpeedKmh > limitKmh + deltaKmh`.
- `shouldAcceptTelemetryFrame(lastSeq: number | undefined, incomingSeq: number): boolean`
  - Devuelve `true` solo si `incomingSeq > (lastSeq ?? 0)`.

## 4. Visibilidad, *Culling* Trasero y Rezagados (`group-visibility.ts`)

- `filterVisiblePeers<T extends PeerVisibilityInput>(selfProgressSM: number, peers: readonly T[]): T[]`
  - Excluye `isHiddenOnMap === true`.
  - Mantiene `isOffRoute === true` (sin *culling* por `s`).
  - Para el resto, mantiene solo `progressSM > selfProgressSM` (sin excepciones para el Líder).
- `computeLaggingAlert(input: LaggingInput): LaggingAlert | null`
  - Incluye todos los conductores activos (`self` + remotos), excluyendo copilotos (`isCopilot === true`) y ocultos (`isHiddenOnMap === true`).
  - Omite la evaluación por distancia si el Líder tiene `isHiddenOnMap === true` o `isOffRoute === true`.
  - Evalúa `leaderProgressSM - minPeerProgressSM > thresholdKm * 1000` (sobre el último conductor) y `stoppedDurationSec > thresholdMin * 60` (sobre cualquier conductor elegible en marcha previa). Si el mismo miembro cumple ambas condiciones, `reason = "both"`; si difieren, prioriza `stopped` sobre `distance`.
- `computeAntiOverlapOffsets(peers: readonly { memberId: string; lat: number; lng: number }[], selfPoint: LatLng): Map<string, [number, number]>`
  - Devuelve un offset `[dx, dy]` en píxeles (`±14 px`) cuando un compañero está a `< 15 m` de la propia posición o de otro compañero, dejando siempre `self` en `[0, 0]`.

## 5. *Dead Reckoning* e Interpolación (`dead-reckoning.ts`)

- `computeDeadReckoningReferenceSpeedKmh(input: ReferenceSpeedInput): number`
  - Prioridad: media de compañeros en línea en marcha → última velocidad válida del miembro perdido (`> 5 km/h`) → velocidad media de la ruta (`distance_m / eta_sec * 3.6`) → `60 km/h`. Acotada a `[5, 130] km/h`.
- `stepDeadReckoning(input: DeadReckoningStepInput): DeadReckoningResult`
  - `< 15 s`: modo `"online"` con posición real.
  - `15 s .. < 120 s`: modo `"dead_reckoning"`, proyecta `s` sobre polilínea con `v_ref`.
  - `>= 120 s`: modo `"frozen_no_signal"`, congela la proyección en el punto alcanzado a los `120 s`.
- `interpolateRecoveryPosition(from: LatLng, to: LatLng, elapsedMs: number, durationMs?: number): { point: LatLng; done: boolean }`
  - Interpolación *ease-out* cúbica (`durationMs = 1200`).
