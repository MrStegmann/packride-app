import type { LatLng } from "./polyline.ts";

const EARTH_RADIUS_M = 6_371_000;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export interface PolylineProjectionResult {
  sMeters: number;
  lateralDistanceM: number;
  projectedPoint: LatLng;
  headingDeg: number;
  segmentIndex: number;
}

export interface PolylinePointResult {
  point: LatLng;
  headingDeg: number;
}

/**
 * Geodesic distance in meters between two WGS84 coordinates (Haversine formula).
 */
export function haversineDistanceMeters(a: LatLng, b: LatLng): number {
  const dLat = (b.lat - a.lat) * DEG_TO_RAD;
  const dLng = (b.lng - a.lng) * DEG_TO_RAD;
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
  return EARTH_RADIUS_M * c;
}

/**
 * Forward azimuth (bearing) in degrees `[0, 360)` from `a` to `b`.
 */
export function computeBearingDeg(a: LatLng, b: LatLng): number {
  if (a.lat === b.lat && a.lng === b.lng) {
    return 0;
  }
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const dLng = (b.lng - a.lng) * DEG_TO_RAD;

  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  const deg = Math.atan2(y, x) * RAD_TO_DEG;
  return (deg + 360) % 360;
}

/**
 * Returns cumulative distance in meters from `points[0]` for each vertex.
 */
export function computeCumulativeDistances(points: readonly LatLng[]): number[] {
  if (points.length === 0) {
    return [];
  }
  const cumulative: number[] = [0];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineDistanceMeters(points[i - 1]!, points[i]!);
    cumulative.push(total);
  }
  return cumulative;
}

const LOCAL_HINT_BACK_SEGMENTS = 5;
const LOCAL_HINT_FORWARD_SEGMENTS = 30;
const LOCAL_HINT_FALLBACK_LATERAL_M = 50;

/**
 * Projects a WGS84 point onto the nearest segment of a polyline using a local equirectangular
 * projection. Returns accumulated linear progress `sMeters`, lateral distance to the centerline,
 * projected point, segment heading in degrees `[0, 360)`, and matched `segmentIndex`.
 *
 * When `hintSegmentIndex` is provided, searches a local window around the hint first and falls
 * back to a full scan if the closest point in the window is farther than 50 m laterally.
 */
export function projectPointOntoPolyline(
  point: LatLng,
  points: readonly LatLng[],
  cumulativeDistances?: readonly number[],
  hintSegmentIndex?: number,
): PolylineProjectionResult {
  if (points.length === 0) {
    return {
      sMeters: 0,
      lateralDistanceM: 0,
      projectedPoint: { ...point },
      headingDeg: 0,
      segmentIndex: 0,
    };
  }

  if (points.length === 1) {
    const only = points[0]!;
    return {
      sMeters: 0,
      lateralDistanceM: haversineDistanceMeters(point, only),
      projectedPoint: { ...only },
      headingDeg: 0,
      segmentIndex: 0,
    };
  }

  const cum =
    cumulativeDistances && cumulativeDistances.length === points.length
      ? cumulativeDistances
      : computeCumulativeDistances(points);

  const cosRefLat = Math.cos(point.lat * DEG_TO_RAD);
  const maxSegIdx = points.length - 2;

  const scanRange = (startIdx: number, endIdx: number): PolylineProjectionResult => {
    let bestLateralM = Number.POSITIVE_INFINITY;
    let bestSMeters = 0;
    let bestProjected: LatLng = { ...points[0]! };
    let bestHeadingDeg = 0;
    let bestSegIdx = startIdx;
    let bestA: LatLng = points[startIdx]!;
    let bestB: LatLng = points[startIdx + 1]!;

    for (let i = startIdx; i <= endIdx; i++) {
      const a = points[i]!;
      const b = points[i + 1]!;

      const ax = (a.lng - point.lng) * DEG_TO_RAD * EARTH_RADIUS_M * cosRefLat;
      const ay = (a.lat - point.lat) * DEG_TO_RAD * EARTH_RADIUS_M;
      const bx = (b.lng - point.lng) * DEG_TO_RAD * EARTH_RADIUS_M * cosRefLat;
      const by = (b.lat - point.lat) * DEG_TO_RAD * EARTH_RADIUS_M;

      const abx = bx - ax;
      const aby = by - ay;
      const abLenSq = abx * abx + aby * aby;

      let t = 0;
      if (abLenSq > 0) {
        t = (-(ax * abx + ay * aby)) / abLenSq;
        t = Math.max(0, Math.min(1, t));
      }

      const px = ax + t * abx;
      const py = ay + t * aby;
      const distM = Math.hypot(px, py);

      if (distM < bestLateralM) {
        const segLengthM = (cum[i + 1] ?? 0) - (cum[i] ?? 0);
        bestLateralM = distM;
        bestSMeters = (cum[i] ?? 0) + t * segLengthM;
        bestProjected = {
          lat: a.lat + t * (b.lat - a.lat),
          lng: a.lng + t * (b.lng - a.lng),
        };
        bestSegIdx = i;
        bestA = a;
        bestB = b;
      }
    }

    bestHeadingDeg = computeBearingDeg(bestA, bestB);
    return {
      sMeters: bestSMeters,
      lateralDistanceM: bestLateralM,
      projectedPoint: bestProjected,
      headingDeg: bestHeadingDeg,
      segmentIndex: bestSegIdx,
    };
  };

  if (
    typeof hintSegmentIndex === "number" &&
    Number.isInteger(hintSegmentIndex) &&
    hintSegmentIndex >= 0 &&
    hintSegmentIndex <= maxSegIdx
  ) {
    const startIdx = Math.max(0, hintSegmentIndex - LOCAL_HINT_BACK_SEGMENTS);
    const endIdx = Math.min(maxSegIdx, hintSegmentIndex + LOCAL_HINT_FORWARD_SEGMENTS);
    const localBest = scanRange(startIdx, endIdx);
    if (localBest.lateralDistanceM <= LOCAL_HINT_FALLBACK_LATERAL_M) {
      return localBest;
    }
  }

  return scanRange(0, maxSegIdx);
}

/**
 * Inverse of polyline projection: given a distance `sMeters` (clamped to `[0, totalLength]`),
 * interpolates the `{ lat, lng }` position and heading along the active polyline.
 */
export function pointAtDistanceOnPolyline(
  sMeters: number,
  points: readonly LatLng[],
  cumulativeDistances?: readonly number[],
): PolylinePointResult {
  if (points.length === 0) {
    return {
      point: { lat: 0, lng: 0 },
      headingDeg: 0,
    };
  }

  if (points.length === 1) {
    return {
      point: { ...points[0]! },
      headingDeg: 0,
    };
  }

  const cum =
    cumulativeDistances && cumulativeDistances.length === points.length
      ? cumulativeDistances
      : computeCumulativeDistances(points);

  const totalLength = cum[cum.length - 1] ?? 0;
  const clampedS = Math.max(0, Math.min(totalLength, Number.isFinite(sMeters) ? sMeters : 0));

  if (clampedS <= 0) {
    return {
      point: { ...points[0]! },
      headingDeg: computeBearingDeg(points[0]!, points[1]!),
    };
  }

  if (clampedS >= totalLength) {
    const lastIdx = points.length - 1;
    return {
      point: { ...points[lastIdx]! },
      headingDeg: computeBearingDeg(points[lastIdx - 1]!, points[lastIdx]!),
    };
  }

  for (let i = 0; i < cum.length - 1; i++) {
    const startS = cum[i] ?? 0;
    const endS = cum[i + 1] ?? startS;
    if (clampedS <= endS) {
      const segLength = endS - startS;
      const t = segLength > 0 ? (clampedS - startS) / segLength : 0;
      const a = points[i]!;
      const b = points[i + 1]!;
      return {
        point: {
          lat: a.lat + t * (b.lat - a.lat),
          lng: a.lng + t * (b.lng - a.lng),
        },
        headingDeg: computeBearingDeg(a, b),
      };
    }
  }

  const lastIdx = points.length - 1;
  return {
    point: { ...points[lastIdx]! },
    headingDeg: computeBearingDeg(points[lastIdx - 1]!, points[lastIdx]!),
  };
}

export interface SlicedPolylineResult {
  remainingPoints: LatLng[];
  sMeters: number;
  lateralDistanceM: number;
  projectedPoint: LatLng;
  segmentIndex: number;
}

/**
 * Slices a polyline from the projection of `point` onward to the fixed destination vertex.
 * Returns the projected point followed by all remaining vertices so the rendered route
 * shortens as the vehicle progresses along it.
 */
export function slicePolylineFromPoint(
  point: LatLng,
  points: readonly LatLng[],
  cumulativeDistances?: readonly number[],
  hintSegmentIndex?: number,
): SlicedPolylineResult {
  if (points.length === 0) {
    return {
      remainingPoints: [],
      sMeters: 0,
      lateralDistanceM: 0,
      projectedPoint: { ...point },
      segmentIndex: 0,
    };
  }

  if (points.length === 1) {
    const only = points[0]!;
    return {
      remainingPoints: [{ ...only }],
      sMeters: 0,
      lateralDistanceM: haversineDistanceMeters(point, only),
      projectedPoint: { ...only },
      segmentIndex: 0,
    };
  }

  const cum =
    cumulativeDistances && cumulativeDistances.length === points.length
      ? cumulativeDistances
      : computeCumulativeDistances(points);

  const projection = projectPointOntoPolyline(point, points, cum, hintSegmentIndex);
  const remaining: LatLng[] = [projection.projectedPoint];

  const startVertexIdx = Math.max(0, projection.segmentIndex + 1);
  for (let i = startVertexIdx; i < points.length; i++) {
    if ((cum[i] ?? 0) > projection.sMeters + 0.01) {
      remaining.push(points[i]!);
    }
  }

  const destination = points[points.length - 1]!;
  if (remaining.length < 2) {
    remaining.push({ ...destination });
  }

  return {
    remainingPoints: remaining,
    sMeters: projection.sMeters,
    lateralDistanceM: projection.lateralDistanceM,
    projectedPoint: projection.projectedPoint,
    segmentIndex: projection.segmentIndex,
  };
}

export const OFF_ROUTE_DEFAULTS = {
  baseThresholdM: 25,
  maxThresholdM: 50,
  minHeadingLateralM: 12,
  headingDivergenceDeg: 60,
  minSpeedForHeadingKmh: 10,
  hardThresholdFactor: 1.6,
  minHardThresholdM: 45,
} as const;

export interface OffRouteEvaluationInput {
  lateralDistanceM: number;
  routeHeadingDeg?: number | null;
  headingDeg?: number | null;
  speedKmh?: number | null;
  accuracyM?: number | null;
  baseThresholdM?: number;
  maxThresholdM?: number;
  minHeadingLateralM?: number;
  headingDivergenceDeg?: number;
  minSpeedForHeadingKmh?: number;
}

export interface OffRouteEvaluationResult {
  isOffRoute: boolean;
  isHardOffRoute: boolean;
  reason: "on_route" | "distance" | "heading";
  effectiveThresholdM: number;
  hardThresholdM: number;
  headingDiffDeg: number | null;
}

/**
 * Computes the smallest angular difference in degrees `[0, 180]` between two bearings.
 */
export function angularDifferenceDeg(a: number, b: number): number {
  const diff = ((((a - b) % 360) + 540) % 360) - 180;
  return Math.abs(diff);
}

/**
 * Evaluates whether a GNSS sample has deviated from the active route polyline.
 * Combines:
 * 1. A tighter base lateral distance threshold (`25 m` default) to catch parallel roads
 *    separated by narrow rivers, canals, or medians.
 * 2. Bounded GPS accuracy scaling (`[baseThresholdM, maxThresholdM]`) so noisy fixes
 *    do not trigger spurious off-route states.
 * 3. Heading divergence when moving (`speedKmh >= 10`, `lateralDistanceM >= 12 m`,
 *    angular diff `> 60°`) to catch wrong-way or diverging parallel carriageways.
 */
export function evaluateOffRoute(
  input: OffRouteEvaluationInput,
): OffRouteEvaluationResult {
  const baseThresholdM =
    input.baseThresholdM ?? OFF_ROUTE_DEFAULTS.baseThresholdM;
  const maxThresholdM = Math.max(
    baseThresholdM,
    input.maxThresholdM ?? OFF_ROUTE_DEFAULTS.maxThresholdM,
  );
  const minHeadingLateralM =
    input.minHeadingLateralM ?? OFF_ROUTE_DEFAULTS.minHeadingLateralM;
  const headingDivergenceDeg =
    input.headingDivergenceDeg ?? OFF_ROUTE_DEFAULTS.headingDivergenceDeg;
  const minSpeedForHeadingKmh =
    input.minSpeedForHeadingKmh ?? OFF_ROUTE_DEFAULTS.minSpeedForHeadingKmh;

  const accuracyM =
    typeof input.accuracyM === "number" &&
    Number.isFinite(input.accuracyM) &&
    input.accuracyM > 0
      ? input.accuracyM
      : null;

  const effectiveThresholdM =
    accuracyM !== null
      ? Math.min(maxThresholdM, Math.max(baseThresholdM, accuracyM * 1.2))
      : baseThresholdM;

  const hardThresholdM = Math.max(
    effectiveThresholdM * OFF_ROUTE_DEFAULTS.hardThresholdFactor,
    OFF_ROUTE_DEFAULTS.minHardThresholdM,
  );

  const hasHeadings =
    typeof input.headingDeg === "number" &&
    Number.isFinite(input.headingDeg) &&
    typeof input.routeHeadingDeg === "number" &&
    Number.isFinite(input.routeHeadingDeg);

  const headingDiffDeg = hasHeadings
    ? angularDifferenceDeg(input.headingDeg!, input.routeHeadingDeg!)
    : null;

  const isMoving =
    typeof input.speedKmh === "number" &&
    Number.isFinite(input.speedKmh) &&
    input.speedKmh >= minSpeedForHeadingKmh;

  if (input.lateralDistanceM > effectiveThresholdM) {
    return {
      isOffRoute: true,
      isHardOffRoute: input.lateralDistanceM > hardThresholdM,
      reason: "distance",
      effectiveThresholdM,
      hardThresholdM,
      headingDiffDeg,
    };
  }

  if (
    isMoving &&
    headingDiffDeg !== null &&
    input.lateralDistanceM >= minHeadingLateralM &&
    headingDiffDeg > headingDivergenceDeg
  ) {
    return {
      isOffRoute: true,
      isHardOffRoute: false,
      reason: "heading",
      effectiveThresholdM,
      hardThresholdM,
      headingDiffDeg,
    };
  }

  return {
    isOffRoute: false,
    isHardOffRoute: false,
    reason: "on_route",
    effectiveThresholdM,
    hardThresholdM,
    headingDiffDeg,
  };
}
