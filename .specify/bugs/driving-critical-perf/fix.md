# Bug Fix: Problemas críticos de rendimiento CPU/RAM y respuesta táctil en modo `driving`

- **Slug**: driving-critical-perf
- **Fixed**: 2027-01-02T10:16:00+01:00
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

Se aplicaron las cuatro correcciones críticas (`C-01`, `C-02`, `C-03` y `C-04`) definidas en la evaluación para aislar los ticks GPS de React, eliminar polling/animaciones redundantes en `TelemetryMapController` y `DrivingScreen`, y estabilizar la gestión de gestos táctiles y cámara de MapLibre.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `apps/mobile/src/features/pois/store/use-pois-store.ts` | modified | C-02: cuantización de `userProgressM` a 25 m con retorno anticipado sin `set()`, guarda por referencia en `tickReminder`, y comparación de campos de `dwellState` en `processDwellSample`. |
| `apps/mobile/src/features/driving/services/telemetry-map-controller.ts` | modified | C-01: `subscribeRenderLayers`, `hasActiveAnimations`, `hasRemoteTracks` y firma `buildLayersSignature` en `tick()` para evitar emisiones redundantes cuando no cambian las capas. |
| `apps/mobile/src/features/driving/components/DrivingScreen.tsx` | modified | C-01/C-02/C-03/C-04: selectores atómicos en `usePoisStore`, suscripción reactiva por eventos a `TelemetryMapController` con ticker solo durante animaciones activas y *watchdog* de 2 s para pares remotos, *dirty check* por capa antes de `setNativeProps`, `hasCameraTargetChanged` relajado y `easeTo` de 850 ms, `<MapLibreGL.Camera />` montado permanentemente, `handleManualInteraction` idempotente, guarda anti-falso `onLongPress` (`shouldIgnoreLongPressAfterPan`), y cálculo local opcional de `currentDistanceKm`/`currentFuelPct` desde `ownProgressSM` y `activeVehicle`. |
| `apps/mobile/src/App.tsx` | modified | C-03: eliminada suscripción reactiva a `ownProgressSM` en el render raíz (sustituida por suscripción imperativa dentro de `useEffect` y lecturas puntuales vía `getState()`), `decodedActiveRoute` memoizado con `useMemo`, y handlers de `<DrivingScreen />` estabilizados con `useCallback` / referencias de nivel módulo. |
| `apps/mobile/src/features/pois/__tests__/use-pois-store.test.ts` | modified | Nuevo test verificando que `setUserProgressM`, `tickReminder` y `processDwellSample` no notifican suscriptores cuando no hay cambios reales. |
| `apps/mobile/src/features/pois/__tests__/top3-integration.test.ts` | modified | Actualizado el paso de avance de `681 m` a `700 m` para cruzar el escalón de cuantización de 25 m de `userProgressM`. |
| `apps/mobile/src/features/driving/__tests__/telemetry-map-controller.test.ts` | modified | Nuevo test verificando supresión de emisiones redundantes en `tick()`, estado `hasActiveAnimations()`, y ciclo de vida de `subscribeRenderLayers()`. |

## Diff Highlights

- **C-02 (`use-pois-store.ts`)**: `setUserProgressM` cuantiza a múltiplos de 25 m (`Math.round(Math.max(0, progressM) / 25) * 25`) y omite `set()` si no cambia; `tickReminder` omite `set()` si `res.state === prev`; `processDwellSample` omite `set()` si ningún campo de `dwellState` cambió ni hubo eventos emitidos.
- **C-01 (`telemetry-map-controller.ts` + `DrivingScreen.tsx`)**: `DrivingScreen` ya no corre un `setInterval(250 ms)` incondicional; se suscribe a `controller.subscribeRenderLayers(applyLayers)` y solo activa el intervalo de 250 ms mientras `controller.hasActiveAnimations()` es `true`. Cada capa (`self`, `leader`, `peers`) realiza *dirty check* antes de `setNativeProps({ shape })`.
- **C-03 (`App.tsx`)**: eliminada la línea `const ownProgressSM = useDrivingStore((s) => s.ownProgressSM);`. `decodedActiveRoute` se memoriza una sola vez con `useMemo` y se comparte entre el `useEffect` de sincronización y `<DrivingScreen />`.
- **C-04 (`DrivingScreen.tsx`)**: `<MapLibreGL.Camera />` permanece montado sin desmontarse en modo `"free"`. `handleManualInteraction` actualiza `userInteractionLockUntilRef` sin invocar `setFocusRequest(null)`, `clearRecenterTimer()` ni `setCameraMode("free")` si ya está en `"free"`. `handleMapLongPress` descarta pulsaciones si hubo desplazamiento > 16 px o `onRegionIsChanging` en los últimos 300 ms.

## Tests Added or Updated

- `apps/mobile/src/features/pois/__tests__/use-pois-store.test.ts::does not notify subscribers for unchanged quantized progress, reminder ticks, or idle dwell samples` — fija que `setUserProgressM`, `tickReminder` y `processDwellSample` no disparan listeners cuando no hay cambio real.
- `apps/mobile/src/features/pois/__tests__/top3-integration.test.ts::filters invalid candidates, switches separated/unified, and evicts past +30 m` — ajustado al escalón de cuantización de 25 m (`700 m`).
- `apps/mobile/src/features/driving/__tests__/telemetry-map-controller.test.ts::suppresses redundant tick emissions when unchanged and reports active animation state` — fija la supresión de emisiones redundantes en `tick()`, el estado de animación activa y `subscribeRenderLayers` / unsubscribe.

## Local Verification

- Commands run:
  - `pnpm --filter @packride/mobile test` → **PASS** (28 test files, 185 tests passed)
  - `pnpm --filter @packride/mobile typecheck` → **PASS** (`tsc --noEmit`, exit code 0)
- Manual checks: Pendientes de validación en emulador/dispositivo Android con Fabric (especialmente verificar ausencia de *snap-back* con `<MapLibreGL.Camera />` montado permanentemente y ausencia de falsos `onLongPress` al arrastrar).

## Deviations from Assessment

- Se añadió `activeVehicle?: VehicleProfileDTO | null` como prop opcional en `DrivingScreen.tsx` para permitir que el cálculo de `currentFuelPct` se haga dentro de `DrivingScreen` sin suscribir `App.tsx` a `ownProgressSM`.
- La guarda de `processDwellSample` se implementó comparando los campos en `use-pois-store.ts` en lugar de modificar `refuel-detector.ts`, manteniendo el alcance estrictamente dentro de los archivos previstos por el assessment.

## Follow-ups

- Validar manualmente en Android/Fabric que arrastrar el mapa en modo `"free"` no produce *snap-back* al mantener `<MapLibreGL.Camera />` montado.
- Validar con React Native DevTools Profiler / `adb shell dumpsys gfxinfo` que el consumo de CPU/RAM en reposo y durante navegación mejora notablemente.
- Confirmar si se requiere algún ajuste en el paso de cuantización de 25 m para `userProgressM` o en el umbral de 16 px / 300 ms para `onLongPress`.
