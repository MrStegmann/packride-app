import { describe, expect, it } from "vitest";
import {
  computeAdaptiveGpsIntervalMs,
  createInitialDrivingHysteresisState,
  updateDrivingHysteresis,
  type DrivingHysteresisState,
} from "../driving-state.ts";

describe("driving-state", () => {
  it("transitions to IS_DRIVING only after > 15 km/h sustained for > 5 s", () => {
    let state = createInitialDrivingHysteresisState();
    state = updateDrivingHysteresis(state, { speedKmh: 20, nowMs: 1_000 });
    expect(state.isDriving).toBe(false);

    state = updateDrivingHysteresis(state, { speedKmh: 22, nowMs: 6_000 });
    expect(state.isDriving).toBe(false);

    state = updateDrivingHysteresis(state, { speedKmh: 25, nowMs: 6_001 });
    expect(state.isDriving).toBe(true);
  });

  it("resets start timer if speed drops <= 15 km/h before 5 s", () => {
    let state = createInitialDrivingHysteresisState();
    state = updateDrivingHysteresis(state, { speedKmh: 18, nowMs: 0 });
    state = updateDrivingHysteresis(state, { speedKmh: 15, nowMs: 4_000 });
    expect(state.startCandidateSinceMs).toBeNull();
    expect(state.isDriving).toBe(false);
  });

  it("retains IS_DRIVING = true during temporary GPS loss in tunnels", () => {
    let state: DrivingHysteresisState = { isDriving: true, startCandidateSinceMs: null, stopCandidateSinceMs: 1_000 };
    state = updateDrivingHysteresis(state, { speedKmh: null, nowMs: 20_000 });
    expect(state.isDriving).toBe(true);
    expect(state.stopCandidateSinceMs).toBeNull();

    state = updateDrivingHysteresis(state, { speedKmh: Number.NaN, nowMs: 40_000 });
    expect(state.isDriving).toBe(true);
  });

  it("exits IS_DRIVING only after valid < 5 km/h sustained for > 10 s", () => {
    let state: DrivingHysteresisState = { isDriving: true, startCandidateSinceMs: null, stopCandidateSinceMs: null };
    state = updateDrivingHysteresis(state, { speedKmh: 2, nowMs: 1_000 });
    expect(state.isDriving).toBe(true);

    state = updateDrivingHysteresis(state, { speedKmh: 3, nowMs: 11_000 });
    expect(state.isDriving).toBe(true);

    state = updateDrivingHysteresis(state, { speedKmh: 0, nowMs: 11_001 });
    expect(state.isDriving).toBe(false);
  });

  it("resets stop timer if speed climbs >= 5 km/h", () => {
    let state: DrivingHysteresisState = { isDriving: true, startCandidateSinceMs: null, stopCandidateSinceMs: 0 };
    state = updateDrivingHysteresis(state, { speedKmh: 5, nowMs: 9_000 });
    expect(state.isDriving).toBe(true);
    expect(state.stopCandidateSinceMs).toBeNull();
  });

  it("computes adaptive GPS intervals (2s / 5s / 30s)", () => {
    expect(computeAdaptiveGpsIntervalMs({ speedKmh: 0, isDriving: false })).toBe(30_000);
    expect(computeAdaptiveGpsIntervalMs({ speedKmh: 4, isDriving: false })).toBe(30_000);
    expect(computeAdaptiveGpsIntervalMs({ speedKmh: 10, isDriving: false })).toBe(2_000);
    expect(computeAdaptiveGpsIntervalMs({ speedKmh: 0, isDriving: true })).toBe(2_000);
    expect(computeAdaptiveGpsIntervalMs({ speedKmh: 80, isDriving: true })).toBe(2_000);
    expect(computeAdaptiveGpsIntervalMs({ speedKmh: 81, isDriving: true })).toBe(5_000);
    expect(computeAdaptiveGpsIntervalMs({ speedKmh: 120, isDriving: true })).toBe(5_000);
  });
});
