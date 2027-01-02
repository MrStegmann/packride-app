# Bug Fix: Problemas de prioridad ALTO en rendimiento, CPU, RAM y renderizado (A-01 a A-05)

- **Slug**: startup-high-perf
- **Fixed**: 2027-01-02
- **Assessment**: ./assessment.md
- **Status**: partial

## Summary

Se aplicaron las mitigaciones de bajo riesgo y alto impacto para los 5 hallazgos de prioridad **ALTO** (`A-01` a `A-05`): validación Zod condicionada a desarrollo/test en `LocalRepository` y caché en memoria para `getPoiCorridorCache` en MMKV; `SectionList` + `useMemo` en un solo recorrido + `<GroupCard />` memoizado en `HomeGroupsScreen`; extracción de `<CompassButton />` con `Animated.Value` imperativo y *early-return* en `onTouchMove` en `DrivingScreen`; desactivación de `textAllowOverlap` en etiquetas secundarias de peers; y activación de R8/`shrinkResources` en `gradle.properties` con reglas `-keep` en `proguard-rules.pro`. Quedan pendientes como follow-up los puntos marcados como `[NEEDS CLARIFICATION]` (`cameraPitchDeg` y ABI por defecto) y la descomposición completa del resto de `DrivingScreen.tsx`.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `apps/mobile/src/features/sync/db/local-repository.ts` | modified | **A-01**: Helper `parseLocalDto` que solo ejecuta `.parse()` cuando `__DEV__` es `true` (o `NODE_ENV !== "production"` en Node/Vitest), evitando validación Zod redundante en lecturas/escrituras SQLite en builds release. |
| `apps/mobile/src/shared/mmkv-prefs.ts` | modified | **A-01**: Caché en memoria `poiCorridorMemoryCache` por `groupId` para `getPoiCorridorCache`, actualizada en `setPoiCorridorCache` y limpiada en `clearUserUiPrefs`. Evita `JSON.parse` + `PoiDTOSchema.safeParse` repetidos en cada lectura. |
| `apps/mobile/src/features/groups/components/HomeGroupsScreen.tsx` | modified | **A-02**: Partición de `groups` en `active`/`archived` dentro de un único `useMemo` de un solo recorrido; extracción de `<GroupCard />` con `React.memo` y `useCallback`; migración de `<ScrollView>` a `<SectionList>` virtualizada (`initialNumToRender={10}`, `maxToRenderPerBatch={10}`, `windowSize={5}`). |
| `apps/mobile/src/features/driving/components/CompassButton.tsx` | added | **A-03**: Componente aislado `CompassButton` con `forwardRef` + `useImperativeHandle` y `Animated.Value` para rotar la brújula sin provocar re-renders en `DrivingScreen`. Actualiza `accessibilityLabel` solo cuando se confirma (`onRegionDidChange`). |
| `apps/mobile/src/features/driving/components/DrivingScreen.tsx` | modified | **A-03 / A-04**: Reemplaza estado `mapHeadingDeg` y `CompassIcon` inline por `compassRef` + `<CompassButton />`; agrega *early-return* en `onTouchMove` cuando ya está en modo `"free"`; desactiva `textAllowOverlap` en `telemetry-peers-labels` (mantiene `iconAllowOverlap` y etiqueta del líder intactos). |
| `apps/mobile/android/gradle.properties` | modified | **A-05**: Habilita `android.enableProguardInReleaseBuilds=true` y `android.enableShrinkResourcesInReleaseBuilds=true`, y documenta los comandos CLI `-PreactNativeArchitectures=x86_64` / `arm64-v8a` para profiling rápido. |
| `apps/mobile/android/app/proguard-rules.pro` | modified | **A-05**: Añade reglas `-keep` para `@maplibre/maplibre-react-native`, `react-native-mmkv`, `react-native-nitro-modules`, `expo-sqlite` y `expo-secure-store`. |
| `apps/mobile/src/shared/__tests__/mmkv-prefs.test.ts` | modified | Añade prueba unitaria de hit de caché en memoria, invalidación al escribir y limpieza en `clearUserUiPrefs`. |

## Diff Highlights

### A-01 (`local-repository.ts`)
```ts
const SHOULD_VALIDATE_LOCAL_DTO =
  typeof __DEV__ !== "undefined"
    ? __DEV__
    : typeof process !== "undefined" && process.env?.NODE_ENV !== "production";

function parseLocalDto<T>(schema: { parse(input: unknown): T }, value: unknown): T {
  return SHOULD_VALIDATE_LOCAL_DTO ? schema.parse(value) : (value as T);
}
```

### A-03 (`DrivingScreen.tsx`)
```ts
if (
  !isFollowingRef.current &&
  useDrivingStore.getState().cameraMode === "free"
) {
  return;
}
handleManualInteraction();
```

## Tests Added or Updated

- `apps/mobile/src/shared/__tests__/mmkv-prefs.test.ts::caches POI corridor reads in memory and invalidates on write or clear` — verifica que lecturas consecutivas a `getPoiCorridorCache` no vuelven a consultar MMKV, que `setPoiCorridorCache` actualiza la caché en memoria y que `clearUserUiPrefs` la invalida.

## Local Verification

- Commands run:
  - `pnpm --filter @packride/mobile typecheck` → OK (exit code 0, sin errores de TypeScript).
  - `pnpm --filter @packride/mobile test` → OK (29 archivos de prueba, 198 tests aprobados en 2.27s).
- Manual checks:
  - No se ejecutó compilación de APK `release` Android ni profiling con `dumpsys gfxinfo` / React Native DevTools en este entorno.

## Deviations from Assessment

- **A-04 (Descomposición parcial y `cameraPitchDeg`)**: Se extrajo `<CompassButton />` y se desactivó `textAllowOverlap` en `telemetry-peers-labels`, pero no se realizó la descomposición completa de las ~2300 líneas restantes de `DrivingScreen.tsx` en 5 subcomponentes ni se modificó `cameraPitchDeg` (`50`) porque el assessment lo marca como `[NEEDS CLARIFICATION]` y requiere pruebas visuales/en dispositivo para evitar regresiones.
- **A-04 (`PoiMapLayer.tsx`)**: Se mantuvieron `iconAllowOverlap: true` e `iconIgnorePlacement: true` en los iconos de gasolineras/paradas de combustible hasta validar densidad visual en dispositivo real.
- **A-05 (`reactNativeArchitectures`)**: No se recortó globalmente en `gradle.properties` porque la ABI habitual de profiling está marcada como `[NEEDS CLARIFICATION]`; se documentaron los flags CLI `-PreactNativeArchitectures=x86_64` y `-PreactNativeArchitectures=arm64-v8a`.
- **A-01 (tests de `local-repository` y `HomeGroupsScreen`)**: `local-repository.test.ts` ya valida `replaceCachedGroups` y `replaceGroupSnapshot` con validación activa en Vitest (`NODE_ENV=test`); no se añadieron tests de render de componentes RN (`HomeGroupsScreen` / `DrivingScreen`) porque el proyecto no tiene configurado `@testing-library/react-native` en `apps/mobile/package.json`.

## Follow-ups

- Resolver los `[NEEDS CLARIFICATION]` del assessment: política de `cameraPitchDeg` (global vs. emulador/dispositivo) y ABI por defecto para profiling.
- Ejecutar smoke test de build `release` Android (`./gradlew assembleRelease -PreactNativeArchitectures=x86_64` o `arm64-v8a`) para confirmar que las reglas de `proguard-rules.pro` no rompen MapLibre, MMKV, SQLite ni SecureStore.
- Continuar la descomposición incremental de `DrivingScreen.tsx` (`DrivingMapView`, `DrivingSpeedHud`, `DrivingTop3Overlay`, `DrivingReminderOverlay`, `DrivingTripSummaryContainer`).
- Probar visualmente con pelotón compacto que `textAllowOverlap: false` en `telemetry-peers-labels` mantiene legibilidad aceptable.
- Perfilar en dispositivo/emulador con `adb shell dumpsys gfxinfo` y React Native DevTools para cuantificar la mejora real de frame time.
