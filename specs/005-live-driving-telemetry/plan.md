# Implementation Plan: Conducción en Vivo, Mapa 3D y Telemetría

**Branch**: `005-live-driving-telemetry` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/005-live-driving-telemetry/spec.md`

## Summary

Implementar la vista de conducción en vivo (`DrivingScreen`), el servicio GPS adaptativo en primer/segundo plano (`LocationService`), la máquina de estados `IS_DRIVING` con histéresis y retención segura ante pérdida GPS, la telemetría efímera sobre canal privado **Supabase Realtime Broadcast** (`group:{id}:telemetry` con RLS en `realtime.messages` y cero escrituras en PostgreSQL), el *culling* trasero sobre progreso lineal `s`, la jerarquía visual de marcadores (`self` 100%, Líder con corona/halo, resto 75% configurable), el indicador periférico de rezagados, el aviso discreto de velocidad en ámbar (`maxspeed + 5 km/h`) y el modo *Dead Reckoning* (`15 s` activación, `120 s` tope, recuperación interpolada). Las actualizaciones de alta frecuencia sobre **MapLibre GL Native** se aplicarán vía controlador imperativo/refs fuera del ciclo de render de React (`CONST-ARCH-002`).

## Technical Context

**Language/Version**: TypeScript (strict), React 19.0.0, React Native 0.79.6, SQL (PostgreSQL / Supabase).

**Primary Dependencies**:
- `@maplibre/maplibre-react-native` (`^10.1.3`) — mapa 3D, `ShapeSource`/`SymbolLayer`/`CircleLayer` imperativos.
- `expo-location` (a añadir en `apps/mobile`) — permisos GNSS, *Foreground Service* Android y actualizaciones adaptativas (`2 s` / `5 s` / `30 s`).
- `@supabase/supabase-js` (`^2.121.0`) — canal privado Realtime Broadcast (`group:{id}:telemetry`).
- `zustand` (`^5.1.1`) — `useDrivingStore` solo para estado de baja frecuencia.
- `zod` (`^3.25.76`) — validación estricta de `TelemetryFrameDTOSchema` y `GroupSettingsDTOSchema`.

**Storage**: Ninguna tabla persistente nueva para GPS (`CONST-ARCH-004`). Estado volátil en memoria (`TelemetryMapController` + `useDrivingStore`). Solo migración RLS en `realtime.messages`.

**Testing**: `Vitest` (con cobertura en `@packride/shared-types`, `@packride/geo-core`, `@packride/mobile`), `pgTAP` (`supabase/tests/database/`).

**Target Platform**: iOS y Android (Expo Dev Client, `newArchEnabled: true`).

**Project Type**: Monorepo móvil + backend serverless Supabase (`pnpm` + `Turborepo`).

**Performance Goals**: `60 FPS` continuos durante recepción de telemetría de hasta 9 motos cada `2 s`; `0` re-renders del árbol React por paquete GPS entrante.

**Constraints**:
- `0` escrituras persistentes en PostgreSQL por paquetes de telemetría.
- Coordenadas GPS exactas prohibidas en logs (`safe-logger.ts`).
- `IS_DRIVING` retenido como `true` ante pérdida temporal de GPS en marcha.
- Offline-first: funciona sobre el corredor descargado (`± 2 km`, `FEAT-004`) y con *Dead Reckoning* en zonas sin cobertura móvil.

**Scale/Scope**: Grupos de hasta `9` colores únicos de motocicleta (`MARKER_COLOR_PALETTE`), 1 canal Broadcast privado por grupo activo.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Regla | Estado | Verificación en el diseño |
| :--- | :--- | :--- |
| `CONST-ARCH-001` (Monorepo / fuente única) | PASS | `TelemetryFrameDTOSchema` en `@packride/shared-types`; lógica pura de `s`, histéresis, *culling*, rezagados, *Dead Reckoning*, suavizado y límites en `@packride/geo-core`. |
| `CONST-ARCH-002` (Desacoplamiento mapa / React) | PASS | `useDrivingStore` guarda solo estado UI discreto; `TelemetryMapController` actualiza `ShapeSource` vía refs/imperativo sin re-renderizar React por paquete GPS. |
| `CONST-ARCH-003` (Persistencia *Local-First*) | PASS | No altera datos locales ni exige login bloqueante; usa sesión existente. |
| `CONST-ARCH-004` (Broadcast efímero, 0 DB writes) | PASS | Telemetría exclusivamente por `group:{id}:telemetry` Broadcast privado; cero tablas nuevas ni `INSERT` GPS. |
| `CONST-CTR-001` (Validación Zod en frontera) | PASS | Todo payload `telemetry_frame` se valida con `TelemetryFrameDTOSchema.safeParse`. |
| `CONST-CTR-002` (UUID v4, ISO UTC, `seq` monotónico) | PASS | `member_id` UUID v4, `ts` ISO-8601 UTC, `seq` entero positivo con descarte `seq <= last_seq`. |
| `CONST-CTR-004` (Invariantes de dominio) | PASS | Off-route no expulsa del grupo; volver al Lobby no finaliza el viaje; copilotos excluidos del cálculo de rezagados. |
| `CONST-SEC-002` (RLS estricta en `realtime.messages`) | PASS | Políticas `SELECT` e `INSERT` en `realtime.messages` restringidas a `public.is_group_member(group_id)` con regex UUID v4. |
| `CONST-SEC-004` (Sin PII/coordenadas en logs) | PASS | `safe-logger.ts` amplía redacción para `lat`/`lng`/`latitude`/`longitude`. |
| `CONST-QA-001` / `CONST-QA-002` (Gates y cobertura) | PASS | `≥ 85%` en `@packride/geo-core`; `≥ 70%` en `useDrivingStore`/utilidades; `pgTAP` para RLS Realtime. |
| `CONST-QA-003` (Revisión seguridad/backend) | PASS | Al añadir migración RLS en `supabase/migrations/`, el PR requerirá revisión adicional de seguridad/backend. |

**Re-evaluación post-diseño (Phase 1)**: Todos los gates en **PASS**. Sin violaciones ni excepciones necesarias.

## Project Structure

### Documentation (this feature)

```text
specs/005-live-driving-telemetry/
├── spec.md                              # Especificación con clarificaciones cerradas
├── plan.md                              # Este archivo (/speckit-plan)
├── research.md                          # Phase 0: fórmulas, tabla DGT, EMA, refs, RLS
├── data-model.md                        # Phase 1: TelemetryFrameDTO, estados y transiciones
├── quickstart.md                        # Phase 1: guía de validación automatizada y E2E
├── contracts/
│   ├── telemetry-broadcast.md           # Contrato Broadcast privado + RLS
│   └── geo-core-api.md                  # API pura en @packride/geo-core
└── tasks.md                             # Phase 2 (no creado por /speckit-plan)
```

### Source Code (repository root)

```text
packages/shared-types/src/
├── telemetry.ts                         # NUEVO: TelemetryFrameDTOSchema, TELEMETRY_EVENT, TELEMETRY_DEFAULTS, buildTelemetryChannelName
├── group.ts                             # EDITAR: peer_marker_opacity (default 0.75) en GroupSettingsDTOSchema
├── index.ts                             # EDITAR: re-export de telemetry.ts
└── __tests__/telemetry-schemas.test.ts  # NUEVO: tests Zod de telemetría

packages/geo-core/src/
├── linear-referencing.ts                # NUEVO: haversine, cumulativeDistances, projectPointOntoPolyline, pointAtDistanceOnPolyline
├── driving-state.ts                     # NUEVO: updateDrivingHysteresis, computeAdaptiveGpsIntervalMs
├── telemetry-math.ts                    # NUEVO: smoothGnssSample, getSpeedLimitFallbackKmh, isSpeeding, shouldAcceptTelemetryFrame
├── group-visibility.ts                  # NUEVO: filterVisiblePeers, computeLaggingAlert, computeAntiOverlapOffsets
├── dead-reckoning.ts                    # NUEVO: computeDeadReckoningReferenceSpeedKmh, stepDeadReckoning, interpolateRecoveryPosition
├── index.ts                             # EDITAR: exports públicos
└── __tests__/                           # NUEVO: suites Vitest (objetivo >= 85% cobertura)

supabase/
├── functions/_shared/shared-types/      # SINCRONIZAR copias de telemetry.ts / group.ts / index.ts
├── migrations/
│   └── 20261230040000_telemetry_realtime_rls.sql   # NUEVO: políticas RLS en realtime.messages
└── tests/database/
    └── 004_telemetry_realtime_rls.test.sql         # NUEVO: tests pgTAP (denegación no-miembro, acceso miembro)

apps/mobile/
├── app.json                             # EDITAR: permisos foreground service Android + UIBackgroundModes iOS
├── package.json                         # EDITAR: añadir expo-location
└── src/
    ├── shared/safe-logger.ts            # EDITAR: redactar lat, lng, latitude, longitude
    ├── App.tsx                          # EDITAR: estado de navegación P-06 (`driving`) y ciclo de vida GPS persistente al volver al Lobby
    └── features/driving/
        ├── services/
        │   ├── location-service.ts      # NUEVO: servicio GPS adaptativo (2s/5s/30s) + chequeo seguro de permisos
        │   ├── telemetry-channel.ts     # NUEVO: gestor Supabase Realtime Broadcast privado (`group:{id}:telemetry`)
        │   └── telemetry-map-controller.ts # NUEVO: buffer imperativo GeoJSON + last_seq + Dead Reckoning + interpolación
        ├── store/
        │   └── use-driving-store.ts     # NUEVO: store Zustand de baja frecuencia (HUD, IS_DRIVING, cámara, rezagados)
        ├── components/
        │   ├── DrivingScreen.tsx        # NUEVO: mapa 3D heading-up (pitch 50°), ShapeSource desacoplados, botón Recentrar
        │   ├── SpeedLimitBadge.tsx      # NUEVO: indicador discreto velocidad vs maxspeed (ámbar si > +5 km/h)
        │   ├── LaggingPill.tsx          # NUEVO: pastilla periférica de rezagado
        │   └── GpsPermissionBanner.tsx  # NUEVO: banner no bloqueante con CTA "Abrir Ajustes"
        └── __tests__/
            ├── use-driving-store.test.ts          # NUEVO (objetivo >= 70% cobertura)
            └── telemetry-map-controller.test.ts   # NUEVO (desc. seq, culling, dead reckoning, recovery)
```

**Structure Decision**: Se reutiliza exactamente la estructura *feature-first* del monorepo (`packages/shared-types`, `packages/geo-core`, `supabase/migrations`, `supabase/tests/database`, `apps/mobile/src/features/driving`). Toda la lógica pura testable vive en `@packride/geo-core` para alcanzar cobertura `≥ 85%` de forma rápida y determinista.

## Complexity Tracking

No hay violaciones constitucionales que justificar.
