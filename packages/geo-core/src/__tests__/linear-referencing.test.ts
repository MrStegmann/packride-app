import { describe, expect, it } from "vitest";
import {
  computeBearingDeg,
  computeCumulativeDistances,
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
});
