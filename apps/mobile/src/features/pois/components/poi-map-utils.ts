import { haversineDistanceMeters } from "@packride/geo-core";
import type { PoiDTO, RouteWaypointDTO } from "@packride/shared-types";

/** Proximity threshold (meters) to match a waypoint with a fuel POI. */
export const FUEL_STOP_MATCH_RADIUS_M = 50;

export const POI_LAYER_VISUAL_STYLE = {
  // Default (no fuel stop added): compact and legible without cluttering roads
  fuelScale: 0.9,
  fuelOpacity: 0.88,
  fuelRadius: 9.5,
  fuelIconSize: 0.12,
  fuelStrokeWidth: 1.5,
  // Reduced (when at least one fuel stop IS added): pushed back into background
  fuelReducedScale: 0.7,
  fuelReducedOpacity: 0.45,
  fuelReducedRadius: 8,
  fuelReducedIconSize: 0.085,
  fuelReducedIconOpacity: 0.55,
  fuelReducedStrokeWidth: 1,
  // Highlighted fuel stop (added as a waypoint / accepted stop)
  fuelStopRadius: 11,
  fuelStopHaloRadius: 14.5,
  fuelStopHaloOpacity: 0.25,
  fuelStopHaloStrokeWidth: 1.5,
  fuelStopHaloStrokeColor: "#FDBA74",
  fuelStopOpacity: 1.0,
  fuelStopIconSize: 0.155,
  fuelStopStrokeWidth: 2.5,
  // Other POI categories
  otherScale: 0.8,
  otherOpacity: 0.5,
  otherRadius: 7,
  otherReducedScale: 0.72,
  otherReducedOpacity: 0.4,
  otherStrokeWidth: 1,
  colors: {
    fuel: "#EA580C",
    rest_area: "#38BDF8",
    lodging: "#8B5CF6",
    restaurant: "#10B981",
    tourism: "#F59E0B",
  },
} as const;

export interface PartitionedPois {
  otherPois: PoiDTO[];
  regularFuelPois: PoiDTO[];
  activeFuelStopPois: PoiDTO[];
  matchedWaypointIds: Set<string>;
}

/**
 * Separates POIs into background categories, regular (non-stop) gas stations,
 * and gas stations that are part of an added route stop (`waypoints` within
 * `FUEL_STOP_MATCH_RADIUS_M` or matching `acceptedStopPoi`).
 */
export function partitionPoisForMap(
  pois: readonly PoiDTO[],
  waypoints: readonly RouteWaypointDTO[] = [],
  acceptedStopPoi: PoiDTO | null = null,
): PartitionedPois {
  const otherPois: PoiDTO[] = [];
  const regularFuelPois: PoiDTO[] = [];
  const activeFuelStopPois: PoiDTO[] = [];
  const matchedWaypointIds = new Set<string>();
  const activeFuelStopIds = new Set<string>();

  for (const poi of pois) {
    if (poi.category !== "fuel") {
      otherPois.push(poi);
      continue;
    }

    const matchesAcceptedStop =
      acceptedStopPoi?.category === "fuel" && acceptedStopPoi.id === poi.id;

    let matchesWaypoint = false;
    for (const wp of waypoints) {
      const distanceM = haversineDistanceMeters(
        { lat: wp.lat, lng: wp.lng },
        { lat: poi.lat, lng: poi.lng },
      );
      if (distanceM < FUEL_STOP_MATCH_RADIUS_M) {
        matchesWaypoint = true;
        matchedWaypointIds.add(wp.id);
      }
    }

    if (matchesAcceptedStop || matchesWaypoint) {
      activeFuelStopPois.push(poi);
      activeFuelStopIds.add(poi.id);
    } else {
      regularFuelPois.push(poi);
    }
  }

  // Ensure an accepted fuel stop remains highlighted even if temporarily absent
  // from the filtered `visiblePois` list (e.g. after panning or refreshing).
  if (
    acceptedStopPoi?.category === "fuel" &&
    !activeFuelStopIds.has(acceptedStopPoi.id)
  ) {
    activeFuelStopPois.push(acceptedStopPoi);
    for (const wp of waypoints) {
      if (
        haversineDistanceMeters(
          { lat: wp.lat, lng: wp.lng },
          { lat: acceptedStopPoi.lat, lng: acceptedStopPoi.lng },
        ) < FUEL_STOP_MATCH_RADIUS_M
      ) {
        matchedWaypointIds.add(wp.id);
      }
    }
  }

  return {
    otherPois,
    regularFuelPois,
    activeFuelStopPois,
    matchedWaypointIds,
  };
}
