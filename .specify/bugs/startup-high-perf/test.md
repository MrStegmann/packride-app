# Bug Verification: Problemas de prioridad ALTO en rendimiento, CPU, RAM y renderizado (A-01 a A-05)

- **Slug**: startup-high-perf
- **Tested**: 2027-01-02
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: partial

## Summary

Las mitigaciones de prioridad **ALTO** (`A-01` a `A-05`) están correctamente aplicadas según inspección del diff, `typecheck` (exit 0) y la suite de Vitest (29 archivos, 198 tests aprobados, incluyendo la nueva prueba de caché en memoria de `mmkv-prefs`). El resultado se marca como **partial** porque: (1) ESLint detecta 1 error introducido por el fix (`Circle` sin usar en `DrivingScreen.tsx:5` tras extraer `CompassIcon`), y (2) la reproducción runtime en emulador/dispositivo (profiling `dumpsys gfxinfo`/RN DevTools y smoke test `assembleRelease` con R8/`shrinkResources`) no se ejecutó en este entorno, además de quedar pendientes los follow-ups documentados en `fix.md`.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Static diff & reproduction review (A-01..A-05) | `git diff` + lectura de `CompassButton.tsx` | pass | Confirma `parseLocalDto` (A-01), `poiCorridorMemoryCache` (A-01), `SectionList` + `useMemo` único + `GroupCard` memoizado (A-02), `CompassButton` imperativo + *early-return* en `onTouchMove` (A-03), `textAllowOverlap: false` en `telemetry-peers-labels` (A-04) y flags R8/`shrinkResources` + reglas `-keep` (A-05). |
| New / updated tests | `pnpm --filter @packride/mobile test` (incluye `src/shared/__tests__/mmkv-prefs.test.ts`) | pass | El test `caches POI corridor reads in memory and invalidates on write or clear` pasa. |
| Regression suite | `pnpm --filter @packride/mobile test` | pass | 29 archivos de prueba, 198 tests aprobados en 2.48s. |
| Type-check | `pnpm --filter @packride/mobile typecheck` | pass | `tsc --noEmit` termina con exit code 0, sin errores. |
| Lint (changed TS/TSX files) | `pnpm exec eslint apps/mobile/src/features/driving/components/CompassButton.tsx apps/mobile/src/features/driving/components/DrivingScreen.tsx apps/mobile/src/features/groups/components/HomeGroupsScreen.tsx apps/mobile/src/features/sync/db/local-repository.ts apps/mobile/src/shared/mmkv-prefs.ts apps/mobile/src/shared/__tests__/mmkv-prefs.test.ts` | fail | 1 error en `DrivingScreen.tsx:5:15`: `'Circle' is defined but never used` (`@typescript-eslint/no-unused-vars`). |
| Reproduction (runtime / Android profiling) | React Native DevTools + `adb shell dumpsys gfxinfo` | skipped | Requiere emulador o dispositivo físico conectado; no ejecutado en este entorno. |
| Android release build smoke test (A-05) | `./gradlew assembleRelease` con R8 y `shrinkResources` | skipped | Operación costosa/externa; requiere validación en dispositivo/emulador para confirmar que MapLibre, MMKV, SQLite y SecureStore no fallan con ofuscación. |

## Output Excerpts

- **Typecheck**:
  ```text
  > @packride/mobile@0.0.1 typecheck D:\Github\PackRide\apps\mobile
  > tsc --noEmit
  (exit code 0)
  ```
- **Tests**:
  ```text
  Test Files  29 passed (29)
       Tests  198 passed (198)
    Start at  12:38:44
    Duration  2.48s
  ```
- **ESLint**:
  ```text
  D:\Github\PackRide\apps\mobile\src\features\driving\components\DrivingScreen.tsx
    5:15  error  'Circle' is defined but never used  @typescript-eslint/no-unused-vars

  ✖ 1 problem (1 error, 0 warnings)
  ```

## Residual Risks

- **Error de lint en `DrivingScreen.tsx`**: Eliminar la importación no usada `Circle` de `react-native-svg` antes de integrar/fusionar.
- **R8 / ProGuard (A-05)**: No se ha compilado ni ejecutado un APK `release` tras activar `android.enableProguardInReleaseBuilds=true` y `android.enableShrinkResourcesInReleaseBuilds=true`; existe riesgo de que alguna clase nativa usada por reflexión requiera reglas `-keep` adicionales.
- **Reproducción visual y de rendimiento en dispositivo (A-03 / A-04)**: Falta verificar en pelotón compacto que `textAllowOverlap: false` en `telemetry-peers-labels` mantiene legibilidad aceptable y cuantificar la mejora real de frame time con `dumpsys gfxinfo`.
- **Alcance parcial de A-04 y A-05**: Quedan pendientes la descomposición completa de `DrivingScreen.tsx`, la decisión de política para `cameraPitchDeg` (`50`), la revisión de `allowOverlap` en `PoiMapLayer.tsx` y el ABI por defecto de profiling.

## Recommendation

Hold — corregir primero el import no usado `Circle` en `apps/mobile/src/features/driving/components/DrivingScreen.tsx:5` (regresión menor de lint introducida por el fix), y después ejecutar el smoke test de `assembleRelease` Android con R8/`shrinkResources` y la validación visual/profiling en emulador o dispositivo físico antes de cerrar el bug.
