import { describe, expect, it } from "vitest";
import {
  angularDifferenceDeg,
  computeBearingDeg,
  computeCumulativeDistances,
  evaluateOffRoute,
  haversineDistanceMeters,
  pointAtDistanceOnPolyline,
  projectPointOntoPolyline,
  slicePolylineFromPoint,
} from "../linear-referencing.ts";

describe("linear-referencing", () => {
  const straightNorth = [
    { lat: 36.5, lng: -4.6 },
    { lat: 36.51, lng: -4.6 },
    { lat: 36.52, lng: -4.6 },
  ];

  it("computes haversine distance and bearing accurately", () => {
    const a = { lat: 36.5, lng: -4.6 };
    const b = { lat: 36.51, lng: -4.6 };
    const dist = haversineDistanceMeters(a, b);
    expect(dist).toBeGreaterThan(1100);
    expect(dist).toBeLessThan(1120);
    expect(computeBearingDeg(a, b)).toBeCloseTo(0, 1);
    expect(computeBearingDeg(b, a)).toBeCloseTo(180, 1);
    expect(computeBearingDeg(a, a)).toBe(0);
  });

  it("computes cumulative distances starting at 0", () => {
    expect(computeCumulativeDistances([])).toEqual([]);
    const cum = computeCumulativeDistances(straightNorth);
    expect(cum).toHaveLength(3);
    expect(cum[0]).toBe(0);
    expect(cum[1]).toBeGreaterThan(1100);
    expect(cum[2]).toBeCloseTo(cum[1]! * 2, 0);
  });

  it("projects points onto polyline and computes lateral offset", () => {
    const cum = computeCumulativeDistances(straightNorth);
    const midpoint = { lat: 36.505, lng: -4.6 };
    const res = projectPointOntoPolyline(midpoint, straightNorth, cum);
    expect(res.lateralDistanceM).toBeLessThan(1);
    expect(res.sMeters).toBeCloseTo(cum[1]! / 2, 0);
    expect(res.headingDeg).toBeCloseTo(0, 1);

    const offsetPoint = { lat: 36.505, lng: -4.599 };
    const offRes = projectPointOntoPolyline(offsetPoint, straightNorth, cum);
    expect(offRes.lateralDistanceM).toBeGreaterThan(80);
    expect(offRes.lateralDistanceM).toBeLessThan(100);
  });

  it("handles empty and single-point polylines safely", () => {
    const p = { lat: 36.5, lng: -4.6 };
    expect(projectPointOntoPolyline(p, []).sMeters).toBe(0);
    expect(projectPointOntoPolyline(p, [p]).lateralDistanceM).toBe(0);
    expect(pointAtDistanceOnPolyline(50, []).point).toEqual({ lat: 0, lng: 0 });
    expect(pointAtDistanceOnPolyline(50, [p]).point).toEqual(p);
  });

  it("inverts linear distance to coordinates and clamps to [0, totalLength]", () => {
    const cum = computeCumulativeDistances(straightNorth);
    const total = cum[cum.length - 1]!;

    const start = pointAtDistanceOnPolyline(-100, straightNorth, cum);
    expect(start.point).toEqual(straightNorth[0]);

    const end = pointAtDistanceOnPolyline(total + 500, straightNorth, cum);
    expect(end.point).toEqual(straightNorth[2]);

    const mid = pointAtDistanceOnPolyline(total / 2, straightNorth, cum);
    expect(mid.point.lat).toBeCloseTo(36.51, 5);
    expect(mid.point.lng).toBeCloseTo(-4.6, 5);
    expect(mid.headingDeg).toBeCloseTo(0, 1);

    const nanRes = pointAtDistanceOnPolyline(Number.NaN, straightNorth, cum);
    expect(nanRes.point).toEqual(straightNorth[0]);
  });

  it("slices remaining polyline from the driver position to the fixed destination", () => {
    const cum = computeCumulativeDistances(straightNorth);
    const midpoint = { lat: 36.505, lng: -4.6 };
    const sliced = slicePolylineFromPoint(midpoint, straightNorth, cum);

    expect(sliced.remainingPoints).toHaveLength(3);
    expect(sliced.remainingPoints[0]!.lat).toBeCloseTo(36.505, 5);
    expect(sliced.remainingPoints[1]).toEqual(straightNorth[1]);
    expect(sliced.remainingPoints[2]).toEqual(straightNorth[2]);
    expect(sliced.lateralDistanceM).toBeLessThan(1);

    const nearEnd = slicePolylineFromPoint({ lat: 36.52, lng: -4.6 }, straightNorth, cum);
    expect(nearEnd.remainingPoints).toHaveLength(2);
    expect(nearEnd.remainingPoints[1]).toEqual(straightNorth[2]);

    expect(slicePolylineFromPoint(midpoint, []).remainingPoints).toEqual([]);
    expect(slicePolylineFromPoint(midpoint, [straightNorth[0]!]).remainingPoints).toEqual([
      straightNorth[0],
    ]);
  });

  it("computes minimal angular difference across 0/360 wraparound", () => {
    expect(angularDifferenceDeg(350, 10)).toBeCloseTo(20, 5);
    expect(angularDifferenceDeg(10, 350)).toBeCloseTo(20, 5);
    expect(angularDifferenceDeg(0, 180)).toBeCloseTo(180, 5);
    expect(angularDifferenceDeg(90, 90)).toBe(0);
  });

  it("detects parallel road deviations across a river and heading divergence", () => {
    // 32 m off route (parallel road across a narrow river): flagged under 25 m default
    const parallel = evaluateOffRoute({
      lateralDistanceM: 32,
      routeHeadingDeg: 0,
      headingDeg: 2,
      speedKmh: 60,
      accuracyM: 6,
    });
    expect(parallel.isOffRoute).toBe(true);
    expect(parallel.isHardOffRoute).toBe(false);
    expect(parallel.reason).toBe("distance");
    expect(parallel.effectiveThresholdM).toBe(25);

    // Opposite carriageway 16 m away while moving: flagged via heading divergence
    const opposite = evaluateOffRoute({
      lateralDistanceM: 16,
      routeHeadingDeg: 0,
      headingDeg: 175,
      speedKmh: 45,
      accuracyM: 5,
    });
    expect(opposite.isOffRoute).toBe(true);
    expect(opposite.reason).toBe("heading");
    expect(opposite.headingDiffDeg).toBeCloseTo(175, 1);

    // Same heading, slight GPS drift (10 m): stays on route
    const onRoute = evaluateOffRoute({
      lateralDistanceM: 10,
      routeHeadingDeg: 0,
      headingDeg: 8,
      speedKmh: 60,
      accuracyM: 6,
    });
    expect(onRoute.isOffRoute).toBe(false);
    expect(onRoute.reason).toBe("on_route");

    // Degraded GPS accuracy (35 m) widens effective threshold safely (capped at 50 m)
    const noisy = evaluateOffRoute({
      lateralDistanceM: 35,
      routeHeadingDeg: 0,
      headingDeg: 2,
      speedKmh: 50,
      accuracyM: 35,
    });
    expect(noisy.isOffRoute).toBe(false);
    expect(noisy.effectiveThresholdM).toBeCloseTo(42, 5);

    // Severe deviation (90 m) is flagged as hard off-route for immediate reroute
    const hard = evaluateOffRoute({ lateralDistanceM: 90 });
    expect(hard.isOffRoute).toBe(true);
    expect(hard.isHardOffRoute).toBe(true);
  });

  it("supports hintSegmentIndex local window with full-scan fallback and slicePolylineFromPoint segmentIndex", () => {
    const longRoute = Array.from({ length: 120 }, (_, i) => ({
      lat: 36.5 + i * 0.001,
      lng: -4.6,
    }));
    const cum = computeCumulativeDistances(longRoute);

    // Near segment 60 using nearby hint 58 -> matches segment 60
    const onRoute = { lat: 36.5 + 60.4 * 0.001, lng: -4.6 };
    const hinted = projectPointOntoPolyline(onRoute, longRoute, cum, 58);
    expect(hinted.segmentIndex).toBe(60);
    expect(hinted.lateralDistanceM).toBeLessThan(1);

    // Using a far stale hint (0) triggers fallback full scan and still finds segment 60
    const fallback = projectPointOntoPolyline(onRoute, longRoute, cum, 0);
    expect(fallback.segmentIndex).toBe(60);
    expect(fallback.sMeters).toBeCloseTo(hinted.sMeters, 4);

    // slicePolylineFromPoint returns segmentIndex and identical remaining vertices
    const sliced = slicePolylineFromPoint(onRoute, longRoute, cum, 58);
    expect(sliced.segmentIndex).toBe(60);
    expect(sliced.remainingPoints.length).toBe(longRoute.length - 60);
  });
});
