# Bug Verification: Driving stop reminders do not trigger with custom `stop_frequency_km`

- **Slug**: driving-alerts-missing
- **Tested**: 2027-01-02T11:10:33+01:00
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: verified

## Summary

Both automated checks and manual verification confirm the bug is resolved: the reminder banner appears during driving mode as expected, all unit/regression tests pass, and TypeScript type-checking succeeds with no regressions.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (automated equivalent) | `pnpm --filter @packride/mobile exec vitest run src/features/pois/__tests__/reminder-engine.test.ts src/features/pois/__tests__/use-pois-store.test.ts` | pass | Confirms custom `stopFrequencyKm: 10` overrides initial `100 km` trigger and fires at `10 km` (not `9.9 km`), without disrupting active/snoozed alerts. |
| Reproduction (manual UI / device) | Drive past 10 km in `DrivingScreen` with `stop_frequency_km = 10` and observe `ReminderBanner` | pass | Confirmed manually by user: the reminder message appears during driving mode. |
| New / updated tests | `pnpm --filter @packride/mobile exec vitest run src/features/pois/__tests__/reminder-engine.test.ts src/features/pois/__tests__/use-pois-store.test.ts` | pass | `2 passed (2)`, `18 passed (18)` in `806ms`. |
| Regression suite | `pnpm --filter @packride/mobile test` | pass | `28 passed (28)`, `191 passed (191)` in `3.08s`. |
| Type-check | `pnpm --filter @packride/mobile typecheck` | pass | `tsc --noEmit` exited with code `0`. |
| Lint | No `lint` script in `apps/mobile/package.json` | not-run | Not configured for `@packride/mobile`. |
| Diff inspection | `git diff -- apps/mobile/src/features/pois/services/reminder-engine.ts apps/mobile/src/features/pois/store/use-pois-store.ts apps/mobile/src/App.tsx` | pass | Changes are minimal and scoped to `last_anchor_km` / `stop_frequency_km` tracking, `initializeForGroup` / `syncStopFrequency`, and `resetReminder` on trip end. |

## Output Excerpts

- Targeted tests:
  ```text
  ✓ src/features/pois/__tests__/reminder-engine.test.ts (11 tests) 7ms
  ✓ src/features/pois/__tests__/use-pois-store.test.ts (7 tests) 8ms

  Test Files  2 passed (2)
       Tests  18 passed (18)
  ```
- Full mobile suite:
  ```text
  Test Files  28 passed (28)
       Tests  191 passed (191)
    Duration  3.08s
  ```
- Type-check:
  ```text
  > @packride/mobile@0.0.1 typecheck D:\Github\PackRide\apps\mobile
  > tsc --noEmit
  (exit code 0)
  ```

## Residual Risks

- If a user is a **copilot**, `DrivingScreen.tsx:1554` still intentionally hides `ReminderBanner` when `isCopilot` is `true` (tracked as a separate open question in `assessment.md`).
- When `stop_frequency_km` is lowered mid-trip while `status === "idle"`, the trigger remains anchored to `last_anchor_km`, so it can fire immediately if the rider is already past `last_anchor_km + newInterval`.
- `REMINDER_DEFAULTS.snoozeDistanceKm` remains hardcoded to `15 km` even when `stop_frequency_km = 10`.

## Recommendation

Close the bug — verified end-to-end (automated tests, type-check, and manual confirmation that the reminder banner appears).
