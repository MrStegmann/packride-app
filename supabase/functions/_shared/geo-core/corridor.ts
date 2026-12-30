import { decodePolyline6, type LatLng } from "./polyline.ts";

/**
 * Rectangular bounding box in MapLibre format: `[[swLng, swLat], [neLng, neLat]]`.
 */
export type CorridorBounds = [[number, number], [number, number]];

const METERS_PER_DEG_LAT = 111_320;
const DEFAULT_BUFFER_METERS = 2_000;
const DEFAULT_MAX_SEGMENTS = 12;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function segmentToBounds(points: readonly LatLng[], bufferMeters: number): CorridorBounds {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;

  for (const pt of points) {
    if (pt.lat < minLat) minLat = pt.lat;
    if (pt.lat > maxLat) maxLat = pt.lat;
    if (pt.lng < minLng) minLng = pt.lng;
    if (pt.lng > maxLng) maxLng = pt.lng;
  }

  const avgLatRad = ((minLat + maxLat) / 2) * (Math.PI / 180);
  const latPad = bufferMeters / METERS_PER_DEG_LAT;
  const lngPad = bufferMeters / (METERS_PER_DEG_LAT * Math.max(Math.cos(avgLatRad), 0.1));

  return [
    [clamp(minLng - lngPad, -180, 180), clamp(minLat - latPad, -90, 90)],
    [clamp(maxLng + lngPad, -180, 180), clamp(maxLat + latPad, -90, 90)],
  ];
}

/**
 * Computes segmented corridor bounding boxes (`± bufferMeters`) along a route polyline6
 * or coordinate array for MapLibre offline pack downloads.
 *
 * Splitting long diagonal routes into up to `maxSegments` overlapping boxes avoids
 * downloading large empty areas outside the `± 2 km` corridor.
 */
export function computeCorridorBounds(
  polylineOrPoints: string | readonly LatLng[],
  bufferMeters = DEFAULT_BUFFER_METERS,
  maxSegments = DEFAULT_MAX_SEGMENTS,
): CorridorBounds[] {
  const points =
    typeof polylineOrPoints === "string"
      ? decodePolyline6(polylineOrPoints)
      : polylineOrPoints;

  if (points.length === 0) {
    return [];
  }

  const safeBuffer = Math.max(0, bufferMeters);
  const safeMaxSegments = Math.max(1, Math.floor(maxSegments));

  if (points.length <= 2 || safeMaxSegments === 1) {
    return [segmentToBounds(points, safeBuffer)];
  }

  const segmentCount = Math.min(safeMaxSegments, points.length - 1);
  const totalEdges = points.length - 1;
  const result: CorridorBounds[] = [];

  for (let i = 0; i < segmentCount; i++) {
    const startIdx = Math.floor((i * totalEdges) / segmentCount);
    const endIdx = Math.floor(((i + 1) * totalEdges) / segmentCount);
    const slice = points.slice(startIdx, endIdx + 1);
    if (slice.length > 0) {
      result.push(segmentToBounds(slice, safeBuffer));
    }
  }

  return result;
}
