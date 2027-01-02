# Bug Verification: Problemas críticos de arranque, respuesta táctil y re-renders globales (C-01 a C-04)

- **Slug**: startup-critical-perf
- **Tested**: 2027-01-02T12:34:45+01:00
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: partial

## Summary

Las verificaciones automatizadas (typecheck, 29 suites / 197 tests en Vitest y auditoría estática de métricas C-01 a C-04) pasan sin regresiones, confirmando que las 4 remediaciones críticas están aplicadas correctamente en código. Sin embargo, el resultado se mantiene en **partial** porque no hay ningún dispositivo ni emulador Android conectado (`adb devices` vacío) para ejercitar la reproducción en frío (`adb shell am start -W`, stuttering en Home y triple toque rápido en build `release`).

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (post-fix) | `adb devices` + arranque en frío en build `release` y triple toque rápido en Home/Lobby | skipped | `adb devices` no devolvió dispositivos/emuladores conectados; la reproducción manual en Android release no pudo ejecutarse en este entorno. |
| New / updated tests | `npm --prefix d:\Github\PackRide\apps\mobile test` | pass | Incluye los tests nuevos/actualizados de `use-group-store.test.ts`, `local-repository.test.ts`, `secure-storage.test.ts` y `action-press-guard.test.ts`. |
| Regression suite | `npm --prefix d:\Github\PackRide\apps\mobile test` | pass | `29 passed (29)` archivos, `197 passed (197)` tests en `2.68s`. |
| Lint / type-check | `npm --prefix d:\Github\PackRide\apps\mobile run typecheck` | pass | `tsc --noEmit` sin errores (exit code 0). No hay script de `lint` configurado en `apps/mobile/package.json`. |
| Static metrics audit (C-01 / C-03) | Inspección PowerShell en `apps/mobile/src` (sin `__tests__`) + lectura de `metro.config.js` y `ActionPressable.tsx` | pass | `inlineRequires: true` activo; `lazy_suspense=15` (antes `0`); `ActionPressable=71` en los 5 flujos críticos (`HomeGroupsScreen`, `AccountSettingsScreen`, `JoinConfirmationModal`, `GroupLobbyScreen`, `DrivingScreen`); quedan 70 `<Pressable>` (69 en pantallas/componentes secundarios + 1 wrapper interno en `ActionPressable.tsx`). |

## Output Excerpts

- **Typecheck (`npm --prefix d:\Github\PackRide\apps\mobile run typecheck`)**:
  ```text
  exit code 0
  npm notice run @packride/mobile@0.0.1 typecheck
  npm notice run tsc --noEmit
  ```
- **Unit & regression tests (`npm --prefix d:\Github\PackRide\apps\mobile test`)**:
  ```text
  exit code 0
  Test Files  29 passed (29)
       Tests  197 passed (197)
    Start at  12:34:28
    Duration  2.68s
  ```
- **Android devices (`adb devices`)**:
  ```text
  List of devices attached
  (empty)
  ```
- **Static metrics (`apps/mobile/src`, excluyendo `__tests__`)**:
  ```text
  Pressable=70 | ActionPressable=71 | android_ripple=4 | ActionPressable_pressed=4 | lazy_suspense=15
  ```
  *(Nota: ninguno de los 69 `<Pressable>` restantes está en `HomeGroupsScreen`, `AccountSettingsScreen`, `JoinConfirmationModal`, `GroupLobbyScreen` ni `DrivingScreen`; los mayores pendientes son `ProfileSettingsScreen.tsx` (11), `RoutePlanningScreen.tsx` (7), `RouteOptionsPanel.tsx` (6) y `GroupSettingsSheet.tsx` (6).)*

## Residual Risks

- **Reproducción en Android release no ejecutada:** falta medir el tiempo real de arranque en frío con `adb shell am start -W` y comprobar la respuesta táctil / ausencia de multiclics y parpadeos de `React.lazy` en emulador o dispositivo físico.
- **Migración parcial de `<Pressable>` (C-03):** 69 `<Pressable>` fuera de los 5 flujos críticos aún no usan `<ActionPressable>` (principalmente `ProfileSettingsScreen`, `RoutePlanningScreen`, `RouteOptionsPanel`, `GroupSettingsSheet`, `PreferencesSettingsScreen`, `LongPressContextMenu` y `TripSummaryPanel`).
- **Sin script de lint en `apps/mobile`:** solo se verificó `tsc --noEmit` y Vitest.

## Recommendation

Hold — las pruebas unitarias, el typecheck y la verificación estática confirman que los fixes C-01 a C-04 están correctamente implementados y no introducen regresiones, pero el bug no debe cerrarse todavía como `verified` hasta ejecutar la prueba manual en un emulador o dispositivo Android en build `release` (`adb shell am start -W` y prueba de triple toque rápido en Home y Lobby).
