# Bug Assessment: Driving stop reminders do not trigger with custom `stop_frequency_km` (e.g. 10 km)

- **Slug**: driving-alerts-missing
- **Created**: 2027-01-02T10:57:00+01:00
- **Source**: pasted text
- **Verdict**: valid
- **Severity**: high

## Report (verbatim or summarized)

> Durante el modo conducción, con alertas establecidos cada 10km, no se ha mostrado ninguna alerta en el mapa durante la conducción que el usuario debe poder acetar con un Si, rechazar con un No o posponer con Posponer.

## Symptom

During driving mode, when the group has stop reminders configured every 10 km (`settings.stop_frequency_km = 10`), the reminder banner with **Sí / No / Posponer** actions (`ReminderBanner`) never appears after passing 10 km. It is expected to appear as soon as distance reaches the configured 10 km interval (and repeat every 10 km thereafter).

## Reproduction

1. Configure a group's `stop_frequency_km` setting to `10` (e.g., via `GroupSettingsSheet`).
2. Start a trip and enter driving mode (`DrivingScreen`).
3. Drive past 10 km (with `ownProgressSM >= 10_000`) while below 100 km and without triggering the fuel-limit condition (`remainingFuelPct <= 20` or `remainingRangeKm <= 50`).
4. Observe that `ReminderBanner` (`Sí` / `No` / `Posponer`) never renders on the map.

`[NEEDS CLARIFICATION: Confirm the exact distance driven during the test (assumed between 10 km and 100 km) and whether the user was a pilot/solo rider or copilot.]`

## Suspected Code Paths

- `apps/mobile/src/features/pois/store/use-pois-store.ts:201` — Initializes `reminder` once at store creation with `createInitialReminderState(0, REMINDER_DEFAULTS.stopFrequencyKm)`, which hardcodes `next_trigger_km: 100` (`REMINDER_DEFAULTS.stopFrequencyKm = 100`).
- `apps/mobile/src/features/pois/store/use-pois-store.ts:209-219` — `initializeForGroup(groupId, defaultCategories, layout)` does not accept `stopFrequencyKm` and never initializes or updates `reminder.next_trigger_km` when entering a group or when group settings change.
- `apps/mobile/src/features/pois/services/reminder-engine.ts:118-122` — `evaluateReminderTick` computes `const kmTrigger = state.next_trigger_km ?? stopFrequencyKm;`. Because `state.next_trigger_km` is already `100` (non-null), the `input.stopFrequencyKm` value (`10`) passed by `App.tsx` is completely ignored until the user reaches 100 km (or snoozes/dismisses/accepts/completes a stop).
- `apps/mobile/src/App.tsx:631-635` — Calls `usePoisStore.getState().initializeForGroup(...)` without passing `activeGroupRow.settings.stop_frequency_km`.
- `apps/mobile/src/App.tsx:1057-1067` and `apps/mobile/src/App.tsx:1230-1240` — Pass `stopFrequencyKm: activeGroupRow?.settings?.stop_frequency_km` to `tickReminder(...)`, which has no effect on the first trigger due to `state.next_trigger_km` being pre-populated with `100`.
- `apps/mobile/src/App.tsx:1153-1160` and `apps/mobile/src/App.tsx:1503-1507` — Trip end handlers do not reset `usePoisStore` reminder state, so subsequent trips can also inherit stale `next_trigger_km`, `snoozes`, or `fuel_limit_dismissed` values.
- `apps/mobile/src/features/driving/components/DrivingScreen.tsx:1554-1584` — Secondary observation: hides the entire `ReminderBanner` when `isCopilot` is `true` (if a copilot tested this, no stop reminder would ever render regardless of distance).

## Root Cause Hypothesis

Confidence: **high**.

`usePoisStore` initializes `reminder` at module creation time using `createInitialReminderState(0, REMINDER_DEFAULTS.stopFrequencyKm)` where `REMINDER_DEFAULTS.stopFrequencyKm` is `100`. As a result, `reminder.next_trigger_km` is permanently set to `100` (not `null`). When `App.tsx` calls `initializeForGroup(...)`, it does not pass or apply `settings.stop_frequency_km`. Subsequently, every call to `tickReminder(...)` passes `stopFrequencyKm: 10`, but `evaluateReminderTick` evaluates `const kmTrigger = state.next_trigger_km ?? stopFrequencyKm;`, which always resolves to `100` because `next_trigger_km` is non-null. Thus, the first stop reminder cannot fire until 100 km instead of 10 km, and changing `stop_frequency_km` in group settings never updates an already-armed `next_trigger_km` during `idle` state.

## Proposed Remediation

**Preferred**:
1. Update `evaluateReminderTick` in `apps/mobile/src/features/pois/services/reminder-engine.ts` (or track the anchor distance / `last_stop_km` alongside `stop_frequency_km`) so that when `state.status === "idle"`, the effective trigger respects the current `input.stopFrequencyKm` (e.g., store `next_trigger_km: null` initially and compute `kmTrigger = baseDistanceKm + stopFrequencyKm`, or reset/recompute `next_trigger_km` whenever `stopFrequencyKm` changes).
2. Update `usePoisStore.initializeForGroup(...)` to accept an optional `stopFrequencyKm` (and expose a `resetReminderForTrip(startDistanceKm, stopFrequencyKm)` or `syncStopFrequency(stopFrequencyKm)` action) so switching groups, starting a trip, or updating `GroupSettingsSheet` immediately arms the reminder with the configured interval.
3. Pass `activeGroupRow.settings.stop_frequency_km` from `App.tsx:631` into `initializeForGroup(...)`, and reset reminder state when a trip ends (`handleDrivingEndTrip` / `onEndTrip`).

**Alternatives**:
- **Minimal store-only fix**: Only pass `stopFrequencyKm` into `initializeForGroup` and overwrite `reminder.next_trigger_km` there. *Trade-off*: simpler diff, but still fragile if `stop_frequency_km` is updated mid-trip or if `next_trigger_km` is not kept relative to the trip start / last stop distance when switching from 100 km to 10 km (e.g., at 5 km driven, updating `stop_frequency_km` from 100 to 10 should trigger at 10 km, not 15 km if anchored to trip start, or at `currentDistanceKm + 10` if explicitly reset).

**Files likely to change**:
- `apps/mobile/src/features/pois/services/reminder-engine.ts`
- `apps/mobile/src/features/pois/store/use-pois-store.ts`
- `apps/mobile/src/App.tsx`
- `apps/mobile/src/features/pois/__tests__/reminder-engine.test.ts`
- `apps/mobile/src/features/pois/__tests__/use-pois-store.test.ts`

**Tests to add or update**:
- Unit test in `reminder-engine.test.ts`: starting from `createInitialReminderState(0, 100)` (or `null`), calling `evaluateReminderTick` with `stopFrequencyKm: 10` triggers at `currentDistanceKm: 10` (not `100`), and does not trigger at `9.9`.
- Unit test in `use-pois-store.test.ts`: `initializeForGroup` / `syncStopFrequency` with `stopFrequencyKm: 10` arms the first trigger at `10 km`, and changing from `100` to `10` updates the pending trigger while `status === "idle"` without disrupting an active `"alert_shown"` or `"snoozed"` state.
- Unit test verifying `resetReminder` clears `snoozes`, `fuel_limit_dismissed`, and `next_trigger_km` when ending/restarting a trip.

## Risks & Considerations

- **Mid-trip settings change**: If a leader changes `stop_frequency_km` while a reminder is currently `"snoozed"` or `"alert_shown"`, do not clobber the active alert or snooze countdown; only recompute the trigger while `"idle"`.
- **Retroactive trigger on lowering interval**: If the user has already driven 25 km and lowers `stop_frequency_km` from `100` to `10`, anchoring to `0` would trigger immediately on the next tick (desired for overdue stop, or potentially surprising). Confirm expected behavior when changing interval mid-trip.
- **Hardcoded snooze distance**: `REMINDER_DEFAULTS.snoozeDistanceKm` is `15` km regardless of `stop_frequency_km = 10` (separate UX/config issue — note but keep out of scope unless requested).
- **Copilot visibility**: `DrivingScreen.tsx:1554` suppresses `ReminderBanner` when `isCopilot` is `true`.

## Open Questions

- [NEEDS CLARIFICATION: Confirm the distance driven during reproduction and whether the user role was pilot/solo rider or copilot.]
- [NEEDS CLARIFICATION: When `stop_frequency_km` is lowered mid-trip while `idle` (e.g., from 100 km to 10 km at 25 km driven), should the reminder trigger immediately (anchor = last stop / 0) or at `currentDistanceKm + newInterval`?]
