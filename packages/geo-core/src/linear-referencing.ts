import type { LatLng } from "./polyline.ts";

const EARTH_RADIUS_M = 6_371_000;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export interface PolylineProjectionResult {
  sMeters: number;
  lateralDistanceM: number;
  projectedPoint: LatLng;
  headingDeg: number;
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

/**
 * Projects a WGS84 point onto the nearest segment of a polyline using a local equirectangular
 * projection. Returns accumulated linear progress `sMeters`, lateral distance to the centerline,
 * projected point, and segment heading in degrees `[0, 360)`.
 */
export function projectPointOntoPolyline(
  point: LatLng,
  points: readonly LatLng[],
  cumulativeDistances?: readonly number[],
): PolylineProjectionResult {
  if (points.length === 0) {
    return {
      sMeters: 0,
      lateralDistanceM: 0,
      projectedPoint: { ...point },
      headingDeg: 0,
    };
  }

  if (points.length === 1) {
    const only = points[0]!;
    return {
      sMeters: 0,
      lateralDistanceM: haversineDistanceMeters(point, only),
      projectedPoint: { ...only },
      headingDeg: 0,
    };
  }

  const cum =
    cumulativeDistances && cumulativeDistances.length === points.length
      ? cumulativeDistances
      : computeCumulativeDistances(points);

  const cosRefLat = Math.cos(point.lat * DEG_TO_RAD);

  let bestLateralM = Number.POSITIVE_INFINITY;
  let bestSMeters = 0;
  let bestProjected: LatLng = { ...points[0]! };
  let bestHeadingDeg = 0;

  for (let i = 0; i < points.length - 1; i++) {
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
      bestHeadingDeg = computeBearingDeg(a, b);
    }
  }

  return {
    sMeters: bestSMeters,
    lateralDistanceM: bestLateralM,
    projectedPoint: bestProjected,
    headingDeg: bestHeadingDeg,
  };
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
): SlicedPolylineResult {
  if (points.length === 0) {
    return {
      remainingPoints: [],
      sMeters: 0,
      lateralDistanceM: 0,
      projectedPoint: { ...point },
    };
  }

  if (points.length === 1) {
    const only = points[0]!;
    return {
      remainingPoints: [{ ...only }],
      sMeters: 0,
      lateralDistanceM: haversineDistanceMeters(point, only),
      projectedPoint: { ...only },
    };
  }

  const cum =
    cumulativeDistances && cumulativeDistances.length === points.length
      ? cumulativeDistances
      : computeCumulativeDistances(points);

  const projection = projectPointOntoPolyline(point, points, cum);
  const remaining: LatLng[] = [projection.projectedPoint];

  for (let i = 0; i < points.length; i++) {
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
  };
}
