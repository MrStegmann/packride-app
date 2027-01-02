import { describe, expect, it } from "vitest";
import {
  evaluatePassedWaypoints,
  isHighwayRoadContext,
  WAYPOINT_TRACKING_DEFAULTS,
} from "../waypoint-tracking.ts";

describe("waypoint-tracking", () => {
  // Straight north route ~11.1 km long (0.10 deg latitude)
  const routeNorth = [
    { lat: 36.7, lng: -4.4 },
    { lat: 36.75, lng: -4.4 },
    { lat: 36.8, lng: -4.4 },
  ];

  // Stop located at lat 36.72 (~2.22 km from start)
  const stopA = { id: "wp-1", lat: 36.72, lng: -4.4 };
  // Stop located further ahead at lat 36.78 (~8.89 km from start)
  const stopB = { id: "wp-2", lat: 36.78, lng: -4.4 };

  describe("isHighwayRoadContext", () => {
    it("classifies motorway and trunk as highway", () => {
      expect(isHighwayRoadContext({ roadClass: "motorway" })).toBe(true);
      expect(isHighwayRoadContext({ roadClass: "trunk" })).toBe(true);
    });

    it("classifies city and secondary road classes as non-highway even with speed limit", () => {
      expect(
        isHighwayRoadContext({ roadClass: "residential", speedLimitKmh: 50 }),
      ).toBe(false);
      expect(
        isHighwayRoadContext({ roadClass: "secondary", speedLimitKmh: 90 }),
      ).toBe(false);
      expect(
        isHighwayRoadContext({ roadClass: "primary", speedLimitKmh: 100 }),
      ).toBe(false);
    });

    it("falls back to speed limit only when roadClass is missing or unknown", () => {
      expect(
        isHighwayRoadContext({ roadClass: "unknown", speedLimitKmh: 120 }),
      ).toBe(true);
      expect(
        isHighwayRoadContext({ roadClass: "unknown", speedLimitKmh: 80 }),
      ).toBe(false);
      expect(isHighwayRoadContext({ speedLimitKmh: 100 })).toBe(true);
      expect(isHighwayRoadContext({})).toBe(false);
    });
  });

  describe("evaluatePassedWaypoints", () => {
    it("returns waypoints untouched when polyline has fewer than 2 points", () => {
      const res = evaluatePassedWaypoints({
        waypoints: [stopA],
        userPoint: { lat: 36.79, lng: -4.4 },
        polyline: [{ lat: 36.7, lng: -4.4 }],
        roadClass: "motorway",
      });
      expect(res.passedWaypointIds).toEqual([]);
      expect(res.remainingWaypoints).toEqual([stopA]);
    });

    it("keeps a highway stop within the pass margin and drops it right after", () => {
      // ~111 m past stopA (within 250 m margin)
      const withinMargin = evaluatePassedWaypoints({
        waypoints: [stopA],
        userPoint: { lat: 36.721, lng: -4.4 },
        polyline: routeNorth,
        roadClass: "motorway",
      });
      expect(withinMargin.isHighway).toBe(true);
      expect(withinMargin.passedWaypointIds).toEqual([]);

      // ~445 m past stopA (beyond 250 m margin)
      const pastMargin = evaluatePassedWaypoints({
        waypoints: [stopA],
        userPoint: { lat: 36.724, lng: -4.4 },
        polyline: routeNorth,
        roadClass: "motorway",
      });
      expect(pastMargin.passedWaypointIds).toEqual(["wp-1"]);
      expect(pastMargin.remainingWaypoints).toEqual([]);
    });

    it("keeps a city stop for a few kilometers after passing, then drops it", () => {
      // ~1.5 km past stopA (< 3 km city abandon distance)
      const stillTracked = evaluatePassedWaypoints({
        waypoints: [stopA],
        userPoint: { lat: 36.7335, lng: -4.4 },
        polyline: routeNorth,
        roadClass: "residential",
      });
      expect(stillTracked.isHighway).toBe(false);
      expect(stillTracked.passedWaypointIds).toEqual([]);
      expect(stillTracked.remainingWaypoints).toEqual([stopA]);

      // ~3.5 km past stopA (> 3 km city abandon distance)
      const abandoned = evaluatePassedWaypoints({
        waypoints: [stopA],
        userPoint: { lat: 36.752, lng: -4.4 },
        polyline: routeNorth,
        roadClass: "residential",
      });
      expect(abandoned.passedWaypointIds).toEqual(["wp-1"]);
      expect(abandoned.remainingWaypoints).toEqual([]);
    });

    it("never drops stops that are still ahead along the route even if > 3 km away", () => {
      const res = evaluatePassedWaypoints({
        waypoints: [stopB],
        userPoint: { lat: 36.71, lng: -4.4 }, // ~7.8 km before stopB
        polyline: routeNorth,
        roadClass: "residential",
      });
      expect(res.passedWaypointIds).toEqual([]);
      expect(res.remainingWaypoints).toEqual([stopB]);
    });

    it("drops only passed waypoints while keeping upcoming ones", () => {
      const res = evaluatePassedWaypoints({
        waypoints: [stopA, stopB],
        userPoint: { lat: 36.755, lng: -4.4 }, // ~3.9 km past stopA, ~2.8 km before stopB
        polyline: routeNorth,
        roadClass: "primary",
        cityAbandonDistanceM: WAYPOINT_TRACKING_DEFAULTS.cityAbandonDistanceM,
      });
      expect(res.passedWaypointIds).toEqual(["wp-1"]);
      expect(res.remainingWaypoints).toEqual([stopB]);
    });

    it("uses highway fallback when roadClass is unknown and speed limit >= 100", () => {
      const res = evaluatePassedWaypoints({
        waypoints: [stopA],
        userPoint: { lat: 36.724, lng: -4.4 },
        polyline: routeNorth,
        roadClass: "unknown",
        speedLimitKmh: 120,
      });
      expect(res.isHighway).toBe(true);
      expect(res.passedWaypointIds).toEqual(["wp-1"]);
    });
  });
});
