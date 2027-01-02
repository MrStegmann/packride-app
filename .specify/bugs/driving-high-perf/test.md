# Bug Verification: Problemas de rendimiento de prioridad ALTA en modo `driving`

- **Slug**: driving-high-perf
- **Tested**: 2027-01-02
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: verified

## Summary

Todas las pruebas automatizadas, verificaciones de tipos y ESLint sobre los 11 archivos modificados pasan sin errores ni regresiones, y las pruebas manuales en el emulador Android `Pixel_10` (`emulator-5554`) con Supabase local, Metro y build debug de Gradle han resultado positivas. Los hallazgos `A-01`, `A-02`, `A-03` y `A-04` quedan verificados.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (post-fix) | Prueba manual en emulador `Pixel_10` (`emulator-5554`) con Supabase local (`127.0.0.1:54321`), Metro (`8081`) y APK debug vía Gradle (`expo run:android --no-bundler`) | pass | Confirmado por el usuario: las pruebas manuales han sido positivas. |
| New / updated tests (`geo-core`) | `pnpm --filter @packride/geo-core test` | pass | 9 test files, 57 tests passed (incluye `linear-referencing.test.ts` con `hintSegmentIndex`, fallback completo y `slicePolylineFromPoint`). |
| New / updated tests (`mobile`) | `pnpm --filter @packride/mobile test` | pass | 28 test files, 186 tests passed (incluye `telemetry-map-controller.test.ts` con caché de referencia en `tick()` limpio y supresión de alertas redundantes). |
| Type-check (`geo-core`) | `pnpm --filter @packride/geo-core typecheck` | pass | `tsc --noEmit` exit code 0. |
| Type-check (`mobile`) | `pnpm --filter @packride/mobile typecheck` | pass | `tsc --noEmit` exit code 0. |
| Lint (modified files) | `pnpm exec eslint <11 modified files>` | pass | Exit code 0, sin errores ni warnings. |

## Output Excerpts

```text
@packride/geo-core test:
 Test Files  9 passed (9)
      Tests  57 passed (57)
---EXIT_GEO_TEST:0---

@packride/geo-core typecheck:
---EXIT_GEO_TC:0---

@packride/mobile test:
 Test Files  28 passed (28)
      Tests  186 passed (186)
---EXIT_MOB_TEST:0---

@packride/mobile typecheck:
---EXIT_MOB_TC:0---

eslint (11 modified files):
---EXIT_ESLINT:0---
```

## Residual Risks

- **Cobertura de tests de UI/ciclo de vida**: No hay tests automatizados de render/desuscripción para `DrivingScreen` ni de memoización de `PoiMapLayer`/`FuelStopHighlightLayer`.
- **Validación en dispositivo físico**: La prueba manual se realizó en emulador (`Pixel_10`); conviene mantener vigilancia sobre el coste GPU de `pitch` 3D y `allowOverlap` en dispositivos físicos de gama media/baja.
- **Caso límite de `A-01` en arranque en frío**: Si `LocationService` tarda en emitir el primer `selfFeature`, el watcher fallback sigue activo hasta entonces (comportamiento intencional para no retrasar el centrado inicial).

## Recommendation

Close the bug — verified end-to-end (pruebas automatizadas, typecheck, lint y validación manual en emulador positivas).
