# Bug Verification: Auditoría de Rendimiento — Problemas de Prioridad MEDIO (M-01 a M-05)

- **Slug**: startup-medium-perf
- **Tested**: 2027-01-02T12:44:00+01:00
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: partial

## Summary

Los 5 cambios de prioridad **MEDIO** (M-01 a M-05) están correctamente aplicados en código, la verificación de tipos (`tsc --noEmit`) pasa sin errores y la suite completa de tests unitarios de `apps/mobile` pasa (29/29 archivos, 199/199 tests) sin regresiones. Sin embargo, el resultado se marca como **partial** porque la reproducción en tiempo de ejecución (interacción en Lobby/Perfil y conducción en dispositivo o emulador con profiling) no se ejecutó en este entorno, y no existen tests de renderizado de componentes para `GroupLobbyScreen`, `ProfileSettingsScreen`, `Top3Widget`, `TripSummaryPanel` ni `SpeedLimitBadge`.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (post-fix) — M-01/M-02/M-05 UI | Inspección estática de `git diff` (sin emulador/dispositivo) | skipped | Sin dispositivo/emulador ni React Profiler; confirmados `memberIndexes` + `useMemo` + 4 modales condicionales en `GroupLobbyScreen`, modal `<FlatList>` en `ProfileSettingsScreen`, y `React.memo` + cuantización en widgets HUD. |
| Reproduction (post-fix) — M-03/M-04 lógica | `git grep -n "route_distance_m\|route_duration_sec" apps/mobile/src/` + revisión de `git diff` | pass | Solo `use-pois-store.ts` lee `route_distance_m`/`route_duration_sec` (en `getTop3()`); `App.tsx` usa `30_000 ms` / `300 m`; `extractRoadMetaFromValhallaLocate` conserva la misma lógica de tier/heading sin arrays intermedios. |
| New / updated tests | `.\node_modules\.bin\vitest.cmd run --root apps/mobile` (incluye `speed-limit-service.test.ts` y `use-pois-store.test.ts`) | pass | `speed-limit-service.test.ts` (9 tests) y `use-pois-store.test.ts` (7 tests) pasan, verificando thresholds `8_000`/`80`/`0.0005` y estabilidad de referencia de `state.pois`. |
| Regression suite | `.\node_modules\.bin\vitest.cmd run --root apps/mobile` | pass | 29/29 archivos de test, 199/199 tests en verde (2.36 s). |
| Lint / type-check | `.\node_modules\.bin\tsc.cmd -p apps/mobile/tsconfig.json --noEmit` | pass | Exit code 0, sin errores de TypeScript. |

## Output Excerpts

- **Type-check (`tsc -p apps/mobile/tsconfig.json --noEmit`)**:
  ```text
  Command exited with code 0.
  (no output)
  ```
- **Regression suite (`vitest run --root apps/mobile`)**:
  ```text
  Test Files  29 passed (29)
       Tests  199 passed (199)
    Start at  12:43:45
    Duration  2.36s (transform 2.28s, setup 0ms, collect 7.33s, tests 561ms, environment 6ms, prepare 5.26s)
  ```
- **Search of `route_distance_m` / `route_duration_sec` in `apps/mobile/src/`**:
  ```text
  apps/mobile/src/features/pois/store/use-pois-store.ts:373:              route_distance_m: metrics.distance_m,
  apps/mobile/src/features/pois/store/use-pois-store.ts:374:              route_duration_sec: metrics.duration_sec,
  ```

## Residual Risks

- **Validación en dispositivo pendiente**: no se ejecutó perfilado de CPU/RAM ni de red en dispositivo/emulador para confirmar la reducción real de re-renders en `GroupLobbyScreen`, la fluidez del modal `<FlatList>` en `ProfileSettingsScreen` y la puntualidad de `SpeedLimitService` (8 s / 80 m) en intersecciones urbanas rápidas.
- **Cobertura de tests de UI**: no hay tests de componente automatizados que verifiquen el montaje condicional de los 4 modales en `GroupLobbyScreen` ni el comportamiento de `React.memo` en `Top3Widget`, `TripSummaryPanel` y `SpeedLimitBadge`.
- **Estabilidad de props en `DrivingScreen`**: `Top3Widget` y `TripSummaryPanel` están envueltos en `React.memo`, pero si `DrivingScreen` recrea objetos (`top3`, `waypoints`) o callbacks en cada tick de GPS, el beneficio de `memo()` será parcial hasta memoizar también esas referencias.
- **Virtualización de lista de miembros (M-01)**: el `<ScrollView>` principal de `GroupLobbyScreen` se mantiene; si un grupo supera ~30 miembros, convendrá extraer `<MemberRow />` con `React.memo`.

## Recommendation

Mantener en **Hold (partial)** hasta realizar una comprobación manual rápida en dispositivo/emulador (abrir Lobby con modales cerrados, pulsar `"Ver los N modelos"` en Perfil y conducir con ruta activa validando límite de velocidad y widgets HUD). A nivel de código, tipos y tests unitarios no hay regresiones y el fix está listo para integrarse en la verificación en dispositivo.
