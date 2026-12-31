import { describe, expect, it } from "vitest";
import {
  computeDeadReckoningReferenceSpeedKmh,
  interpolateRecoveryPosition,
  stepDeadReckoning,
} from "../dead-reckoning.ts";
import { computeCumulativeDistances } from "../linear-referencing.ts";

describe("dead-reckoning", () => {
  const route = [
    { lat: 36.5, lng: -4.6 },
    { lat: 36.55, lng: -4.6 },
  ];
  const cum = computeCumulativeDistances(route);

  it("computes reference speed using documented fallback hierarchy and clamping", () => {
    expect(
      computeDeadReckoningReferenceSpeedKmh({
        onlinePeerSpeedsKmh: [60, 80],
        lastKnownMemberSpeedKmh: 110,
      }),
    ).toBe(70);

    expect(
      computeDeadReckoningReferenceSpeedKmh({
        onlinePeerSpeedsKmh: [200],
      }),
    ).toBe(130);

    expect(
      computeDeadReckoningReferenceSpeedKmh({
        onlinePeerSpeedsKmh: [],
        lastKnownMemberSpeedKmh: 95,
      }),
    ).toBe(95);

    expect(
      computeDeadReckoningReferenceSpeedKmh({
        onlinePeerSpeedsKmh: [],
        lastKnownMemberSpeedKmh: 2,
        routeDistanceM: 36_000,
        routeEtaSec: 1_800,
      }),
    ).toBe(72);

    expect(
      computeDeadReckoningReferenceSpeedKmh({
        onlinePeerSpeedsKmh: [],
        lastKnownMemberSpeedKmh: null,
        routeDistanceM: null,
        routeEtaSec: null,
      }),
    ).toBe(60);
  });

  it("transitions online -> dead_reckoning (15s) -> frozen_no_signal (120s)", () => {
    const online = stepDeadReckoning({
      elapsedWithoutSignalMs: 14_999,
      lastProgressSM: 100,
      lastLatLng: route[0]!,
      lastHeadingDeg: 0,
      referenceSpeedKmh: 72,
      polylinePoints: route,
      cumulativeDistances: cum,
    });
    expect(online.mode).toBe("online");
    expect(online.isEstimated).toBe(false);
    expect(online.progressSM).toBe(100);

    const dr = stepDeadReckoning({
      elapsedWithoutSignalMs: 20_000,
      lastProgressSM: 100,
      lastLatLng: route[0]!,
      lastHeadingDeg: 0,
      referenceSpeedKmh: 72, // 20 m/s
      polylinePoints: route,
      cumulativeDistances: cum,
    });
    expect(dr.mode).toBe("dead_reckoning");
    expect(dr.isEstimated).toBe(true);
    expect(dr.progressSM).toBeCloseTo(500, 1);

    const frozen120 = stepDeadReckoning({
      elapsedWithoutSignalMs: 120_000,
      lastProgressSM: 100,
      lastLatLng: route[0]!,
      lastHeadingDeg: 0,
      referenceSpeedKmh: 72,
      polylinePoints: route,
      cumulativeDistances: cum,
    });
    const frozen300 = stepDeadReckoning({
      elapsedWithoutSignalMs: 300_000,
      lastProgressSM: 100,
      lastLatLng: route[0]!,
      lastHeadingDeg: 0,
      referenceSpeedKmh: 72,
      polylinePoints: route,
      cumulativeDistances: cum,
    });
    expect(frozen120.mode).toBe("frozen_no_signal");
    expect(frozen300.mode).toBe("frozen_no_signal");
    expect(frozen300.progressSM).toBeCloseTo(frozen120.progressSM, 4);
    expect(frozen300.point).toEqual(frozen120.point);
  });

  it("clamps progressSM to total polyline length when projected distance exceeds the route", () => {
    const totalLength = cum[cum.length - 1]!;
    const result = stepDeadReckoning({
      elapsedWithoutSignalMs: 120_000,
      lastProgressSM: totalLength - 50,
      lastLatLng: route[1]!,
      lastHeadingDeg: 0,
      referenceSpeedKmh: 90, // 25 m/s -> +3000 m
      polylinePoints: route,
      cumulativeDistances: cum,
    });

    expect(result.mode).toBe("frozen_no_signal");
    expect(result.progressSM).toBeCloseTo(totalLength, 4);
    expect(result.point).toEqual(route[1]);
  });

  it("interpolates recovery position smoothly with ease-out", () => {
    const from = { lat: 36.5, lng: -4.6 };
    const to = { lat: 36.51, lng: -4.61 };

    const start = interpolateRecoveryPosition(from, to, 0, 1200);
    expect(start.done).toBe(false);
    expect(start.point).toEqual(from);

    const mid = interpolateRecoveryPosition(from, to, 600, 1200);
    expect(mid.done).toBe(false);
    // Cubic ease-out at t=0.5 is 1 - 0.125 = 0.875
    expect(mid.point.lat).toBeCloseTo(36.50875, 5);

    const end = interpolateRecoveryPosition(from, to, 1200, 1200);
    expect(end.done).toBe(true);
    expect(end.point).toEqual(to);
  });
});
