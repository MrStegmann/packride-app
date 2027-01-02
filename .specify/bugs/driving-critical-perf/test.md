# Bug Verification: Problemas críticos de rendimiento CPU/RAM y respuesta táctil en modo `driving`

- **Slug**: driving-critical-perf
- **Tested**: 2027-01-02T10:30:11+01:00
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: verified

## Summary

Las pruebas automatizadas (`vitest run`: 28 archivos, 185 tests), la verificación de tipos (`tsc --noEmit`), la revisión del `git diff` y la **comprobación manual en el emulador Android (`Pixel_10` / Fabric)** han pasado con resultado positivo. Los 4 hallazgos críticos (`C-01`, `C-02`, `C-03`, `C-04`) quedan **verificados** y el bug se marca como finalizado.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (post-fix) | Emulador Android `Pixel_10` (`emulator-5554`, Fabric) con Supabase local y Metro en vivo | pass | Comprobación manual confirmada por el usuario con resultado positivo (ausencia de *snap-back*, arrastres fluidos sin falsos `onLongPress` y mejora de rendimiento en modo `driving`). |
| New / updated tests | `pnpm --filter @packride/mobile test` | pass | 28 test files, 185 tests passed (`use-pois-store.test.ts`, `top3-integration.test.ts`, `telemetry-map-controller.test.ts`). |
| Regression suite | `pnpm --filter @packride/mobile test` | pass | Toda la suite de `@packride/mobile` pasó en 2.26 s sin fallos. |
| Type-check | `pnpm --filter @packride/mobile typecheck` | pass | `tsc --noEmit` finalizó con código 0. |
| Lint | `apps/mobile/package.json` | not-run | No existe script `lint` configurado en `@packride/mobile`. |
| Static diff audit | `git diff` sobre los 4 archivos fuente (`use-pois-store.ts`, `telemetry-map-controller.ts`, `DrivingScreen.tsx`, `App.tsx`) | pass | C-01 (suscripción reactiva, *dirty check* por capa, `easeTo` 850 ms), C-02 (guardas + selectores atómicos), C-03 (`ownProgressSM` fuera de `App.tsx`, `decodedActiveRoute` con `useMemo`, callbacks estabilizados) y C-04 (`Camera` montada, `handleManualInteraction` idempotente, guarda `shouldIgnoreLongPressAfterPan`) confirmados. |

## Output Excerpts

- `pnpm --filter @packride/mobile test` (exit 0):
  ```text
  ✓ src/features/driving/__tests__/telemetry-map-controller.test.ts (7 tests) 16ms
  ✓ src/features/pois/__tests__/use-pois-store.test.ts (5 tests) 8ms
  ✓ src/features/pois/__tests__/top3-integration.test.ts (2 tests) 3ms

  Test Files  28 passed (28)
       Tests  185 passed (185)
    Duration  2.26s
  ```

- `pnpm --filter @packride/mobile typecheck` (exit 0):
  ```text
  > @packride/mobile@0.0.1 typecheck D:\Github\PackRide\apps\mobile
  > tsc --noEmit
  ```

## Residual Risks

- **Umbral de guarda anti-`onLongPress` (`C-04`)**: No hay test unitario directo aún para los helpers exportados `shouldIgnoreLongPressAfterPan` y `shouldTransitionToFreeCamera`; se puede añadir cobertura unitaria más adelante como mejora opcional.
- **Doble llamada inicial en montaje (`C-01`)**: En `DrivingScreen.tsx`, `controller.subscribeRenderLayers(applyLayers)` seguido de `applyLayers(controller.tick())` puede invocar `applyLayers` dos veces en el montaje inicial (la segunda queda neutralizada por las firmas `lastSelfSigRef`/`lastLeaderSigRef`/`lastPeersSigRef`).
- **Dispositivo físico**: Validado en emulador Android (`Pixel_10`); conviene mantener la observación habitual al probar en dispositivo físico.

## Recommendation

Close the bug — verified end-to-end (pruebas automatizadas, verificación de tipos, revisión de código y comprobación manual positiva en el emulador Android `Pixel_10`).
