import { describe, expect, it } from "vitest";
import {
  getSpeedLimitFallbackKmh,
  isSpeeding,
  shouldAcceptTelemetryFrame,
  smoothGnssSample,
} from "../telemetry-math.ts";

describe("telemetry-math", () => {
  it("smooths speed using EMA and handles invalid raw samples", () => {
    const s0 = smoothGnssSample(null, { speedKmh: 50, headingDeg: 90 });
    expect(s0.speedKmh).toBe(50);
    expect(s0.headingDeg).toBeCloseTo(90, 2);

    const s1 = smoothGnssSample(s0, { speedKmh: 100, headingDeg: 90 });
    expect(s1.speedKmh).toBeCloseTo(65, 4);

    const sInvalid = smoothGnssSample(s1, { speedKmh: -10, headingDeg: Number.NaN });
    expect(sInvalid.speedKmh).toBeCloseTo(65, 4);
    expect(sInvalid.headingDeg).toBeCloseTo(90, 2);
  });

  it("uses time-aware adaptive EMA when dtMs is provided", () => {
    const s0 = smoothGnssSample(null, { speedKmh: 0, headingDeg: 0 });
    const s2s = smoothGnssSample(s0, { speedKmh: 100, headingDeg: 90, dtMs: 2_000 });
    // 1 - exp(-2000 / 1000) ~= 0.8647 -> much faster response than fixed alpha 0.3
    expect(s2s.speedKmh).toBeGreaterThan(85);
    expect(s2s.speedKmh).toBeLessThan(88);

    const s5s = smoothGnssSample(s0, { speedKmh: 100, headingDeg: 90, dtMs: 5_000 });
    // Clamped at MAX_ADAPTIVE_ALPHA = 0.95
    expect(s5s.speedKmh).toBeCloseTo(95, 4);
  });

  it("smooths heading circularly across 359 -> 1 and freezes below 5 km/h", () => {
    const s0 = smoothGnssSample(null, { speedKmh: 40, headingDeg: 359 });
    const s1 = smoothGnssSample(s0, { speedKmh: 40, headingDeg: 1 });
    // Heading should stay near north (359..360 or 0..1), not jump through 180.
    const distFromNorth = Math.min(s1.headingDeg, 360 - s1.headingDeg);
    expect(distFromNorth).toBeLessThan(2);

    const stopped = smoothGnssSample(s1, { speedKmh: 2, headingDeg: 180 });
    expect(stopped.headingDeg).toBeCloseTo(s1.headingDeg, 4);
  });

  it("returns Spain DGT legal fallback speed limits by road class", () => {
    expect(getSpeedLimitFallbackKmh("motorway")).toBe(120);
    expect(getSpeedLimitFallbackKmh("trunk")).toBe(90);
    expect(getSpeedLimitFallbackKmh("primary")).toBe(90);
    expect(getSpeedLimitFallbackKmh("secondary")).toBe(90);
    expect(getSpeedLimitFallbackKmh("tertiary")).toBe(90);
    expect(getSpeedLimitFallbackKmh("unclassified")).toBe(90);
    expect(getSpeedLimitFallbackKmh("urban_multi_lane")).toBe(50);
    expect(getSpeedLimitFallbackKmh("residential")).toBe(30);
    expect(getSpeedLimitFallbackKmh("living_street")).toBe(20);
    expect(getSpeedLimitFallbackKmh("service")).toBe(30);
    expect(getSpeedLimitFallbackKmh("unknown")).toBe(90);
    expect(getSpeedLimitFallbackKmh(null)).toBe(90);
    expect(getSpeedLimitFallbackKmh(undefined)).toBe(90);
  });

  it("evaluates speeding strictly above limit + 5 km/h", () => {
    expect(isSpeeding(95, 90)).toBe(false);
    expect(isSpeeding(95.1, 90)).toBe(true);
    expect(isSpeeding(126, 120)).toBe(true);
    expect(isSpeeding(124, 120)).toBe(false);
    expect(isSpeeding(Number.NaN, 90)).toBe(false);
  });

  it("accepts only strictly increasing integer sequence numbers", () => {
    expect(shouldAcceptTelemetryFrame(undefined, 1)).toBe(true);
    expect(shouldAcceptTelemetryFrame(5, 6)).toBe(true);
    expect(shouldAcceptTelemetryFrame(5, 5)).toBe(false);
    expect(shouldAcceptTelemetryFrame(5, 3)).toBe(false);
    expect(shouldAcceptTelemetryFrame(undefined, 0)).toBe(false);
    expect(shouldAcceptTelemetryFrame(1, 2.5)).toBe(false);
  });
});
