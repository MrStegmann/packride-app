# Bug Fix: Problemas críticos de arranque, respuesta táctil y re-renders globales (C-01 a C-04)

- **Slug**: startup-critical-perf
- **Fixed**: 2027-01-02T12:34:00+01:00
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

Se aplicaron las 4 remediaciones críticas (C-01, C-02, C-04 y C-03) para reducir el coste de arranque de Home, eliminar la tormenta inicial sobre SQLite/Keystore/`loadGroups`, aislar los re-renders y efectos de conducción fuera de `App.tsx`, y añadir feedback táctil nativo (`android_ripple` + opacidad `pressed`) con bloqueo síncrono anti-reentrada en los flujos críticos.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `apps/mobile/metro.config.js` | modified | Activado `inlineRequires: true` en `config.transformer.getTransformOptions` (C-01). |
| `apps/mobile/src/App.tsx` | modified | Pantallas secundarias con `React.lazy()` + `<Suspense>`; singletons lazy para servicios pesados de conducción; deduplicación de `NetInfo.addEventListener`; flag MMKV para `backfillOwnerId` único por usuario; extracción de `<DrivingLifecycleHost />` y contenedores por ruta para aislar suscripciones y estabilizar callbacks con `useCallback` (C-01, C-02, C-04). |
| `apps/mobile/src/features/groups/store/use-group-store.ts` | modified | Deduplicación en vuelo (`inFlightLoadGroups`), cooldown de 5 s (`LOAD_GROUPS_COOLDOWN_MS`) y override opcional `{ force?: boolean }` en `loadGroups()` (C-02). |
| `apps/mobile/src/features/sync/db/local-repository.ts` | modified | `replaceCachedGroups()` ahora hace diff por `id`/`updated_at` evitando `DELETE FROM groups_cache` y reinserción incondicional de filas sin cambios (C-02). |
| `apps/mobile/src/features/auth/services/secure-storage.ts` | modified | `TextEncoder` elevado a *module scope* y caché en memoria para `getItem()` actualizada/invalidada en `setItem()` y `removeItem()` (C-02). |
| `apps/mobile/src/shared/mmkv-prefs.ts` | modified | Nueva clave `ui.backfilled_vehicle_owner_ids` con helpers `hasBackfilledVehicleOwner` / `markVehicleOwnerBackfilled` (C-02). |
| `apps/mobile/src/shared/components/action-press-guard.ts` | added | Guard síncrono `createPressGuard()` con cooldown configurable y bloqueo mientras una promesa async está pendiente (C-03). |
| `apps/mobile/src/shared/components/ActionPressable.tsx` | added | Wrapper sobre `Pressable` con `android_ripple`, feedback inmediato `pressedOpacity` y guard anti-reentrada (C-03). |
| `apps/mobile/src/features/groups/components/HomeGroupsScreen.tsx` | modified | Migrados `<Pressable>` a `<ActionPressable>` (C-03). |
| `apps/mobile/src/features/auth/components/AccountSettingsScreen.tsx` | modified | Migrados `<Pressable>` a `<ActionPressable>` (C-03). |
| `apps/mobile/src/features/groups/components/JoinConfirmationModal.tsx` | modified | Migrados `<Pressable>` a `<ActionPressable>` (C-03). |
| `apps/mobile/src/features/groups/components/GroupLobbyScreen.tsx` | modified | Migrados `<Pressable>` a `<ActionPressable>` (C-03). |
| `apps/mobile/src/features/driving/components/DrivingScreen.tsx` | modified | Migrados `<Pressable>` a `<ActionPressable>` (C-03). |
| `apps/mobile/src/features/groups/__tests__/use-group-store.test.ts` | modified | Añadido test de deduplicación concurrente, cooldown y `{ force: true }` en `loadGroups()`. |
| `apps/mobile/src/features/sync/__tests__/local-repository.test.ts` | modified | Añadido test de diff incremental en `replaceCachedGroups()`. |
| `apps/mobile/src/features/auth/__tests__/secure-storage.test.ts` | modified | Añadido test de caché en memoria e invalidación en `setItem`/`removeItem`; ajustado test de chunk ausente para usar una instancia fría tras corromper el backend directamente. |
| `apps/mobile/src/shared/__tests__/action-press-guard.test.ts` | added | Tests unitarios de `createPressGuard()` (cooldown, promesa async pendiente, `disableLock`). |

## Diff Highlights

- **C-01 (Metro + lazy singletons)**: `inlineRequires: true` en `metro.config.js`; `getLocationService()`, `getTelemetryChannel()`, `getLiveRouteRerouter()`, `getSpeedLimitService()` y `getTelemetryMapController()` se instancian solo cuando arranca o se muestra un viaje.
- **C-02 (Tormenta de arranque)**: `loadGroups(isOnline, { force })` comparte la promesa `inFlightLoadGroups` y evita refetches repetidos dentro de `LOAD_GROUPS_COOLDOWN_MS = 5_000`; `MapRouteContainer` y `handleDrivingEndTrip` pasan `{ force: true }` en eventos realtime/fin de viaje.
- **C-04 (Aislamiento en `App.tsx`)**: los efectos de sincronización de polilínea, directorio de miembros, GPS, Broadcast, POIs y recordatorios viven ahora en `<DrivingLifecycleHost />`, que solo se monta cuando `isTripActive && activeDrivingGroupId`.

## Tests Added or Updated

- `apps/mobile/src/features/groups/__tests__/use-group-store.test.ts` — `deduplicates concurrent loadGroups calls and respects cooldown with force override`
- `apps/mobile/src/features/sync/__tests__/local-repository.test.ts` — `diffs replaceCachedGroups without deleting or reinserting unchanged rows`
- `apps/mobile/src/features/auth/__tests__/secure-storage.test.ts` — `caches getItem reads in memory and invalidates on setItem and removeItem` (y ajuste de `returns null if any chunk is missing` para instancia fría)
- `apps/mobile/src/shared/__tests__/action-press-guard.test.ts` — `blocks rapid double-taps within lockMs and allows after cooldown`, `blocks re-execution while an async promise is pending`, `allows bypass when disableLock is true`

## Local Verification

- Commands run:
  - `npm --prefix d:\Github\PackRide\apps\mobile run typecheck` → exit code 0 (`tsc --noEmit` sin errores)
  - `npm --prefix d:\Github\PackRide\apps\mobile test` → exit code 0 (`29 passed (29)`, `197 passed (197)`)
- Manual checks: pendientes de ejecutar en emulador Android release (`adb shell am start -W` y prueba de triple toque rápido) mediante `/speckit-bug-test slug=startup-critical-perf`.

## Deviations from Assessment

- Se amplió ligeramente la lista de archivos para incluir `apps/mobile/src/shared/mmkv-prefs.ts` (necesario para persistir el flag de `backfillOwnerId` por usuario propuesto en C-02), `apps/mobile/src/features/driving/components/DrivingScreen.tsx` (incluido en el plan de migración crítica de C-03) y `apps/mobile/src/shared/components/action-press-guard.ts` (extraído para poder probar la lógica de anti-reentrada en Vitest sin runtime de React Native).
- En `useGroupStore.loadGroups()` se añadió el parámetro opcional `{ force?: boolean }` para que los eventos realtime de mapa y el cierre de viaje puedan saltarse el cooldown de 5 s.
- En C-03 se migraron los 5 flujos críticos indicados en la remediación preferida (`HomeGroupsScreen`, `AccountSettingsScreen`, `JoinConfirmationModal`, `GroupLobbyScreen`, `DrivingScreen`); el resto de `<Pressable>` secundarios quedan para un seguimiento incremental.

## Follow-ups

- Migrar los `<Pressable>` restantes fuera de las 5 pantallas críticas a `<ActionPressable />` si se desea feedback unificado en toda la app.
- Medir tiempo de arranque en frío con `adb shell am start -W` en un build `release` de Android y validar visualmente la ausencia de parpadeo con `React.lazy` al abrir pantallas secundarias.
