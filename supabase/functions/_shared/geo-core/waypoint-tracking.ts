import {
  computeCumulativeDistances,
  haversineDistanceMeters,
  projectPointOntoPolyline,
} from "./linear-referencing.ts";
import type { LatLng } from "./polyline.ts";
import type { RoadClass } from "./telemetry-math.ts";

export const WAYPOINT_TRACKING_DEFAULTS = {
  /** Margin past a stop on motorways/trunks before dropping it from tracking. */
  highwayPassMarginM: 250,
  /** Maximum distance past a stop on city/non-highway roads before assuming it is skipped. */
  cityAbandonDistanceM: 3_000,
  /** Minimum progress past a stop before distance-based abandonment applies in city mode. */
  cityPassedMinMarginM: 50,
  /** Fallback speed limit threshold (km/h) when `roadClass` is unavailable or `unknown`. */
  highwayFallbackSpeedLimitKmh: 100,
} as const;

export interface TrackedWaypoint {
  id: string;
  lat: number;
  lng: number;
}

export interface HighwayContextInput {
  roadClass?: RoadClass | null;
  speedLimitKmh?: number | null;
  fallbackSpeedLimitKmh?: number;
}

/**
 * Determines whether the current road segment behaves like a highway/motorway
 * (autovía/autopista) for waypoint auto-dismissal rules.
 */
export function isHighwayRoadContext(input: HighwayContextInput): boolean {
  const { roadClass, speedLimitKmh } = input;
  if (roadClass === "motorway" || roadClass === "trunk") {
    return true;
  }
  if (roadClass && roadClass !== "unknown") {
    return false;
  }
  const threshold =
    input.fallbackSpeedLimitKmh ??
    WAYPOINT_TRACKING_DEFAULTS.highwayFallbackSpeedLimitKmh;
  return (
    typeof speedLimitKmh === "number" &&
    Number.isFinite(speedLimitKmh) &&
    speedLimitKmh >= threshold
  );
}

export interface EvaluatePassedWaypointsInput<T extends TrackedWaypoint> {
  waypoints: readonly T[];
  userPoint: LatLng;
  polyline: readonly LatLng[];
  cumulativeDistances?: readonly number[];
  roadClass?: RoadClass | null;
  speedLimitKmh?: number | null;
  highwayPassMarginM?: number;
  cityAbandonDistanceM?: number;
  cityPassedMinMarginM?: number;
}

export interface EvaluatePassedWaypointsResult<T extends TrackedWaypoint> {
  isHighway: boolean;
  passedWaypointIds: string[];
  remainingWaypoints: T[];
}

/**
 * Evaluates which intermediate waypoints should stop being tracked:
 * - On highways/motorways (`motorway` / `trunk` or fallback `speedLimitKmh >= 100`):
 *   dropped once the rider has passed the stop by more than `highwayPassMarginM` (250 m).
 * - On city / non-highway roads:
 *   kept for up to `cityAbandonDistanceM` (3 km) after passing; dropped once the rider
 *   is more than `cityAbandonDistanceM` past/away from the passed stop.
 *
 * Waypoints still ahead along the route are never dropped regardless of straight-line distance.
 */
export function evaluatePassedWaypoints<T extends TrackedWaypoint>(
  input: EvaluatePassedWaypointsInput<T>,
): EvaluatePassedWaypointsResult<T> {
  const isHighway = isHighwayRoadContext({
    roadClass: input.roadClass,
    speedLimitKmh: input.speedLimitKmh,
  });

  if (input.waypoints.length === 0 || input.polyline.length < 2) {
    return {
      isHighway,
      passedWaypointIds: [],
      remainingWaypoints: [...input.waypoints],
    };
  }

  const highwayPassMarginM =
    input.highwayPassMarginM ?? WAYPOINT_TRACKING_DEFAULTS.highwayPassMarginM;
  const cityAbandonDistanceM =
    input.cityAbandonDistanceM ?? WAYPOINT_TRACKING_DEFAULTS.cityAbandonDistanceM;
  const cityPassedMinMarginM =
    input.cityPassedMinMarginM ?? WAYPOINT_TRACKING_DEFAULTS.cityPassedMinMarginM;

  const cum =
    input.cumulativeDistances &&
    input.cumulativeDistances.length === input.polyline.length
      ? input.cumulativeDistances
      : computeCumulativeDistances(input.polyline);

  const userProj = projectPointOntoPolyline(input.userPoint, input.polyline, cum);

  const passedWaypointIds: string[] = [];
  const remainingWaypoints: T[] = [];

  for (const wp of input.waypoints) {
    const wpPoint: LatLng = { lat: wp.lat, lng: wp.lng };
    const wpProj = projectPointOntoPolyline(wpPoint, input.polyline, cum);
    const passedAlongM = userProj.sMeters - wpProj.sMeters;
    const directDistanceM = haversineDistanceMeters(input.userPoint, wpPoint);

    const shouldDrop = isHighway
      ? passedAlongM > highwayPassMarginM && directDistanceM > highwayPassMarginM
      : passedAlongM > cityPassedMinMarginM &&
        (passedAlongM > cityAbandonDistanceM ||
          directDistanceM > cityAbandonDistanceM);

    if (shouldDrop) {
      passedWaypointIds.push(wp.id);
    } else {
      remainingWaypoints.push(wp);
    }
  }

  return {
    isHighway,
    passedWaypointIds,
    remainingWaypoints,
  };
}
