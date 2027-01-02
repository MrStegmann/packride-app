# Bug Fix: Driving stop reminders do not trigger with custom `stop_frequency_km`

- **Slug**: driving-alerts-missing
- **Fixed**: 2027-01-02T10:58:00+01:00
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

Updated the reminder engine and POIs store to track `last_anchor_km` and `stop_frequency_km` so that custom `stop_frequency_km` values (e.g., `10 km`) immediately arm and update the trigger while `status === "idle"` without disrupting active `"alert_shown"` or `"snoozed"` states, and reset reminder state when ending a trip.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `apps/mobile/src/features/pois/services/reminder-engine.ts` | modified | Added optional `last_anchor_km` and `stop_frequency_km` fields on `ReminderState`; updated `createInitialReminderState`, `evaluateReminderTick`, `dismissReminder`, `acceptReminder`, and `resetReminderAfterStop` to maintain them; recomputed `next_trigger_km` in `evaluateReminderTick` when `stopFrequencyKm` changes while `status === "idle"`. |
| `apps/mobile/src/features/pois/store/use-pois-store.ts` | modified | Extended `initializeForGroup` with optional `stopFrequencyKm` parameter (resetting reminder on group switch and syncing trigger while `idle`); added `syncStopFrequency` and `resetReminder` actions. |
| `apps/mobile/src/App.tsx` | modified | Passed `activeGroupRow.settings.stop_frequency_km` into `usePoisStore.getState().initializeForGroup(...)`; called `usePoisStore.getState().resetReminder()` in `handleDrivingEndTrip` and `MapScreen`'s `onEndTrip`. |
| `apps/mobile/src/features/pois/__tests__/reminder-engine.test.ts` | added tests | Covered custom `stopFrequencyKm` overriding default `100 km`, `next_trigger_km: null` fallback, and preserving `alert_shown` / `snoozed` states on interval change. |
| `apps/mobile/src/features/pois/__tests__/use-pois-store.test.ts` | added tests | Covered `initializeForGroup` / `syncStopFrequency` arming and non-disruption of active/snoozed alerts, and `resetReminder` clearing `snoozes`, `fuel_limit_dismissed`, and `next_trigger_km`. |

## Diff Highlights

- In `reminder-engine.ts`:
  ```ts
  const anchorKm = state.last_anchor_km ?? 0;
  const stopFrequencyChangedWhileIdle =
    state.status === "idle" &&
    input.stopFrequencyKm !== undefined &&
    input.stopFrequencyKm !== state.stop_frequency_km;
  const baseState: ReminderState = stopFrequencyChangedWhileIdle
    ? {
        ...state,
        next_trigger_km: anchorKm + input.stopFrequencyKm!,
        stop_frequency_km: input.stopFrequencyKm,
      }
    : state;
  ```
- In `App.tsx`:
  ```ts
  usePoisStore.getState().initializeForGroup(
    activeDrivingGroupId,
    activeGroupRow.settings.default_poi_categories,
    useVehicleStore.getState().preferences.top3_layout,
    activeGroupRow.settings.stop_frequency_km,
  );
  ```

## Tests Added or Updated

- `apps/mobile/src/features/pois/__tests__/reminder-engine.test.ts::triggers at custom stopFrequencyKm even when initialized with default 100 km` — verifies no trigger at `9.9 km`, trigger at `10 km`, and state update to `next_trigger_km: 10`.
- `apps/mobile/src/features/pois/__tests__/reminder-engine.test.ts::respects stopFrequencyKm when next_trigger_km is null` — verifies fallback to `anchorKm + stopFrequencyKm`.
- `apps/mobile/src/features/pois/__tests__/reminder-engine.test.ts::does not clobber alert_shown or snoozed state when stopFrequencyKm changes` — verifies active alerts and snooze targets remain untouched.
- `apps/mobile/src/features/pois/__tests__/use-pois-store.test.ts::arms reminder with stopFrequencyKm via initializeForGroup and syncStopFrequency without disrupting active alerts` — verifies store-level arming and `idle`-only updates.
- `apps/mobile/src/features/pois/__tests__/use-pois-store.test.ts::resetReminder clears snoozes, fuel_limit_dismissed, and next_trigger_km` — verifies clean reset on trip end/restart.

## Local Verification

- Commands run:
  - `pnpm --filter @packride/mobile exec vitest run src/features/pois/__tests__/reminder-engine.test.ts src/features/pois/__tests__/use-pois-store.test.ts` → passed (`2 passed`, `18 passed`, 941ms).
  - `pnpm --filter @packride/mobile exec tsc --noEmit` → passed (exit code `0`).
- Manual checks: none (device/emulator verification deferred to `/speckit-bug-test`).

## Deviations from Assessment

None.

## Follow-ups

- Consider confirming with the user whether lowering `stop_frequency_km` mid-trip while `idle` should anchor to `last_anchor_km` (current behavior, triggers immediately if overdue) or to `currentDistanceKm + newInterval`.
- Keep `REMINDER_DEFAULTS.snoozeDistanceKm` (currently hardcoded to `15 km`) and copilot `ReminderBanner` visibility (`DrivingScreen.tsx:1554`) tracked separately if UX changes are desired.
