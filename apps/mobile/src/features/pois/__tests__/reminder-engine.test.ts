import { describe, expect, it, vi } from "vitest";
import type { PoiDTO } from "@packride/shared-types";
import {
  acceptReminder,
  createInitialReminderState,
  dismissReminder,
  evaluateReminderTick,
  REMINDER_DEFAULTS,
  snoozeReminder,
} from "../services/reminder-engine.ts";
import { createPoisStore } from "../store/use-pois-store.ts";

const fuelPoi: PoiDTO = {
  id: "fuel-top1",
  category: "fuel",
  name: "Repsol Km 100",
  lat: 40.5,
  lng: -3.6,
  exit_s_m: 102000,
  detour_distance_m: 200,
  detour_duration_sec: 30,
  oneway_opposite: false,
  fuel_prices: null,
};

describe("reminder-engine", () => {
  it("consolidates simultaneous stop and fuel triggers prioritizing fuel", () => {
    const initial = createInitialReminderState(0, 100);
    const res = evaluateReminderTick(initial, {
      currentDistanceKm: 100,
      nowMs: 1_000,
      hasVehicle: true,
      remainingFuelPct: 18,
      remainingRangeKm: 60,
    });
    expect(res.didTrigger).toBe(true);
    expect(res.state.status).toBe("alert_shown");
    expect(res.state.reason).toBe("consolidated");
  });

  it("excludes copilots from personal fuel limit alerts", () => {
    const initial = createInitialReminderState(0, 100);
    const res = evaluateReminderTick(initial, {
      currentDistanceKm: 40,
      nowMs: 1_000,
      hasVehicle: true,
      isCopilot: true,
      remainingFuelPct: 10,
      remainingRangeKm: 20,
    });
    expect(res.didTrigger).toBe(false);
    expect(res.state.status).toBe("idle");
  });

  it("auto-hides after 30 s timeout without consuming a snooze", () => {
    const shown = evaluateReminderTick(createInitialReminderState(0, 100), {
      currentDistanceKm: 100,
      nowMs: 10_000,
    }).state;
    const afterTimeout = evaluateReminderTick(shown, {
      currentDistanceKm: 100,
      nowMs: 10_000 + REMINDER_DEFAULTS.alertTimeoutMs,
    });
    expect(afterTimeout.didTimeout).toBe(true);
    expect(afterTimeout.state.status).toBe("idle");
    expect(afterTimeout.state.snoozes).toBe(0);

    // Next tick must NOT immediately re-trigger the timed-out alert
    const nextTick = evaluateReminderTick(afterTimeout.state, {
      currentDistanceKm: 100.1,
      nowMs: 10_000 + REMINDER_DEFAULTS.alertTimeoutMs + 1_000,
    });
    expect(nextTick.didTrigger).toBe(false);
    expect(nextTick.state.status).toBe("idle");
  });

  it("suppresses fuel_limit and consolidated re-triggers after 30 s timeout without consuming a snooze", () => {
    const shown = evaluateReminderTick(createInitialReminderState(0, 100), {
      currentDistanceKm: 100,
      nowMs: 10_000,
      hasVehicle: true,
      remainingFuelPct: 12,
    }).state;
    expect(shown.reason).toBe("consolidated");

    const afterTimeout = evaluateReminderTick(shown, {
      currentDistanceKm: 100,
      nowMs: 10_000 + REMINDER_DEFAULTS.alertTimeoutMs,
      hasVehicle: true,
      remainingFuelPct: 12,
    });
    expect(afterTimeout.didTimeout).toBe(true);
    expect(afterTimeout.state.snoozes).toBe(0);
    expect(afterTimeout.state.fuel_limit_dismissed).toBe(true);

    const nextTick = evaluateReminderTick(afterTimeout.state, {
      currentDistanceKm: 100.5,
      nowMs: 10_000 + REMINDER_DEFAULTS.alertTimeoutMs + 2_000,
      hasVehicle: true,
      remainingFuelPct: 12,
    });
    expect(nextTick.didTrigger).toBe(false);
    expect(nextTick.state.status).toBe("idle");
  });

  it("suppresses fuel_limit and consolidated re-triggers while snoozed until threshold is reached", () => {
    const shown = evaluateReminderTick(createInitialReminderState(0, 100), {
      currentDistanceKm: 100,
      nowMs: 1_000,
      hasVehicle: true,
      remainingFuelPct: 15,
    }).state;
    expect(shown.reason).toBe("consolidated");

    const snoozed = snoozeReminder(shown, 100, 2_000);
    expect(snoozed.accepted).toBe(true);
    expect(snoozed.state.next_trigger_km).toBe(115);

    // Before +15 km, must stay snoozed even though fuel is still <= 20%
    const beforeKm = evaluateReminderTick(snoozed.state, {
      currentDistanceKm: 114.9,
      nowMs: 5_000,
      hasVehicle: true,
      remainingFuelPct: 14,
    });
    expect(beforeKm.didTrigger).toBe(false);
    expect(beforeKm.state.status).toBe("snoozed");

    // Once +15 km is reached, triggers again
    const atKm = evaluateReminderTick(snoozed.state, {
      currentDistanceKm: 115,
      nowMs: 6_000,
      hasVehicle: true,
      remainingFuelPct: 14,
    });
    expect(atKm.didTrigger).toBe(true);
    expect(atKm.state.status).toBe("alert_shown");

    // Time-based snooze also suppresses fuel re-trigger until +15 min
    const timeShown = evaluateReminderTick(createInitialReminderState(0, 100), {
      currentDistanceKm: 40,
      nowMs: 1_000,
      hasVehicle: true,
      remainingFuelPct: 15,
      timeBasedTrip: true,
    }).state;
    const timeSnoozed = snoozeReminder(timeShown, 40, 2_000);
    expect(timeSnoozed.accepted).toBe(true);
    expect(timeSnoozed.state.snooze_unit).toBe("min");

    const beforeTime = evaluateReminderTick(timeSnoozed.state, {
      currentDistanceKm: 45,
      nowMs: 2_000 + 14 * 60_000,
      hasVehicle: true,
      remainingFuelPct: 14,
      timeBasedTrip: true,
    });
    expect(beforeTime.didTrigger).toBe(false);
    expect(beforeTime.state.status).toBe("snoozed");

    const atTime = evaluateReminderTick(timeSnoozed.state, {
      currentDistanceKm: 45,
      nowMs: 2_000 + 15 * 60_000,
      hasVehicle: true,
      remainingFuelPct: 14,
      timeBasedTrip: true,
    });
    expect(atTime.didTrigger).toBe(true);
    expect(atTime.state.status).toBe("alert_shown");
  });

  it("enforces strict max 3 snoozes (+15 km or +15 min)", () => {
    let state = evaluateReminderTick(createInitialReminderState(0, 100), {
      currentDistanceKm: 100,
      nowMs: 0,
    }).state;

    for (let i = 1; i <= 3; i++) {
      const snoozed = snoozeReminder(state, 100 + (i - 1) * 15, i * 60_000);
      expect(snoozed.accepted).toBe(true);
      expect(snoozed.state.snoozes).toBe(i);
      state = evaluateReminderTick(snoozed.state, {
        currentDistanceKm: 100 + i * 15,
        nowMs: i * 60_000 + 1_000,
      }).state;
    }

    const fourth = snoozeReminder(state, 145, 300_000);
    expect(fourth.accepted).toBe(false);
    expect(fourth.state.snoozes).toBe(3);
  });

  it("resets cycle and snoozes = 0 on NO and YES", () => {
    const shown = evaluateReminderTick(createInitialReminderState(0, 100), {
      currentDistanceKm: 100,
      nowMs: 0,
      hasVehicle: true,
      remainingFuelPct: 15,
    }).state;

    const afterNo = dismissReminder({ ...shown, snoozes: 2 }, 100, 100);
    expect(afterNo.snoozes).toBe(0);
    expect(afterNo.next_trigger_km).toBe(200);
    expect(afterNo.fuel_limit_dismissed).toBe(true);

    const afterYes = acceptReminder(
      { ...shown, snoozes: 2 },
      100,
      {
        fuel: {
          poi: fuelPoi,
          combined_categories: ["fuel"],
          distance_to_exit_m: 2000,
          formatted_distance: "2.0 km",
          exceeds_remaining_range: false,
        },
        next_fuel: {
          poi: { ...fuelPoi, id: "fuel-next" },
          combined_categories: ["fuel"],
          distance_to_exit_m: 7000,
          formatted_distance: "7.0 km",
          exceeds_remaining_range: false,
        },
        restaurant: null,
        rest_area: null,
        should_prewarm_next_fuel: true,
        next_fuel_visible: true,
      },
      100,
    );
    expect(afterYes.state.snoozes).toBe(0);
    // Always selects primary `fuel`, never `next_fuel` automatically
    expect(afterYes.proposedPoi?.id).toBe("fuel-top1");
  });

  it("supports offline voice-intent parity in usePoisStore", async () => {
    const onProposeStop = vi.fn(async () => undefined);
    const speak = vi.fn();
    const store = createPoisStore({
      prefs: {
        getPoiCategoryOverride: () => null,
        setPoiCategoryOverride: () => undefined,
      },
      speaker: { speak },
      onProposeStop,
      now: () => 5000,
    });
    store.getState().initializeForGroup("g1", ["fuel"]);
    store.getState().setPois([fuelPoi]);
    store.getState().setUserProgressM(100_000);

    store.getState().tickReminder({
      currentDistanceKm: 100,
      nowMs: 5000,
      hasVehicle: true,
      remainingFuelPct: 15,
    });
    expect(speak).toHaveBeenCalledTimes(1);

    const matchedSnooze = await store.getState().handleReminderVoice("Posponer", 100);
    expect(matchedSnooze).toBe(true);
    expect(store.getState().reminder.snoozes).toBe(1);

    store.getState().tickReminder({
      currentDistanceKm: 115,
      nowMs: 10_000,
      hasVehicle: true,
      remainingFuelPct: 15,
    });
    const matchedYes = await store.getState().handleReminderVoice("Sí", 115);
    expect(matchedYes).toBe(true);
    expect(onProposeStop).toHaveBeenCalledWith(fuelPoi);
  });

  it("triggers at custom stopFrequencyKm even when initialized with default 100 km", () => {
    const initial = createInitialReminderState(0, 100);
    const before = evaluateReminderTick(initial, {
      currentDistanceKm: 9.9,
      nowMs: 1_000,
      stopFrequencyKm: 10,
    });
    expect(before.didTrigger).toBe(false);
    expect(before.state.status).toBe("idle");
    expect(before.state.next_trigger_km).toBe(10);
    expect(before.state.stop_frequency_km).toBe(10);

    const atInterval = evaluateReminderTick(before.state, {
      currentDistanceKm: 10,
      nowMs: 2_000,
      stopFrequencyKm: 10,
    });
    expect(atInterval.didTrigger).toBe(true);
    expect(atInterval.state.status).toBe("alert_shown");
    expect(atInterval.state.reason).toBe("stop_interval");
  });

  it("respects stopFrequencyKm when next_trigger_km is null", () => {
    const initial = {
      ...createInitialReminderState(0, 100),
      next_trigger_km: null,
    };
    const atNine = evaluateReminderTick(initial, {
      currentDistanceKm: 9.9,
      nowMs: 1_000,
      stopFrequencyKm: 10,
    });
    expect(atNine.didTrigger).toBe(false);

    const atTen = evaluateReminderTick(atNine.state, {
      currentDistanceKm: 10,
      nowMs: 2_000,
      stopFrequencyKm: 10,
    });
    expect(atTen.didTrigger).toBe(true);
    expect(atTen.state.reason).toBe("stop_interval");
  });

  it("does not clobber alert_shown or snoozed state when stopFrequencyKm changes", () => {
    const shown = evaluateReminderTick(createInitialReminderState(0, 100), {
      currentDistanceKm: 100,
      nowMs: 1_000,
      stopFrequencyKm: 100,
    }).state;
    const whileShown = evaluateReminderTick(shown, {
      currentDistanceKm: 101,
      nowMs: 2_000,
      stopFrequencyKm: 10,
    });
    expect(whileShown.didTrigger).toBe(false);
    expect(whileShown.state.status).toBe("alert_shown");
    expect(whileShown.state.next_trigger_km).toBe(100);

    const snoozed = snoozeReminder(shown, 100, 2_000).state;
    const whileSnoozed = evaluateReminderTick(snoozed, {
      currentDistanceKm: 105,
      nowMs: 3_000,
      stopFrequencyKm: 10,
    });
    expect(whileSnoozed.didTrigger).toBe(false);
    expect(whileSnoozed.state.status).toBe("snoozed");
    expect(whileSnoozed.state.next_trigger_km).toBe(115);
  });
});
