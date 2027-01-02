import { describe, expect, it } from "vitest";
import {
  evaluateNearestStops,
  formatPoiDistance,
  getLookaheadPoiCellTargets,
  getNearestStopRefreshPolicy,
  getOsmCellKey,
  isWithinSpainFuelCoverage,
  NEAREST_STOP_REFRESH_POLICIES,
  projectPoisOntoRoute,
  type PoiCandidateInput,
} from "../pois.ts";

function makePoi(
  overrides: Partial<PoiCandidateInput> & { id: string },
): PoiCandidateInput {
  return {
    category: "fuel",
    name: `POI ${overrides.id}`,
    lat: 40.4168,
    lng: -3.7038,
    exit_s_m: 1000,
    detour_distance_m: 300,
    detour_duration_sec: 40,
    oneway_opposite: false,
    fuel_prices: null,
    ...overrides,
  };
}

describe("isWithinSpainFuelCoverage", () => {
  it("returns true for Peninsular Spain, Balearic, Canary Islands, and Ceuta/Melilla", () => {
    expect(isWithinSpainFuelCoverage(40.4168, -3.7038)).toBe(true); // Madrid
    expect(isWithinSpainFuelCoverage(41.3874, 2.1686)).toBe(true); // Barcelona
    expect(isWithinSpainFuelCoverage(42.8805, -8.5457)).toBe(true); // Santiago
    expect(isWithinSpainFuelCoverage(39.5696, 2.6502)).toBe(true); // Palma
    expect(isWithinSpainFuelCoverage(28.1235, -15.4363)).toBe(true); // Las Palmas
    expect(isWithinSpainFuelCoverage(35.8894, -5.3213)).toBe(true); // Ceuta
  });

  it("returns false for Portugal, France, Andorra, and invalid coordinates", () => {
    expect(isWithinSpainFuelCoverage(38.7223, -9.1393)).toBe(false); // Lisbon
    expect(isWithinSpainFuelCoverage(41.1579, -8.6291)).toBe(false); // Porto
    expect(isWithinSpainFuelCoverage(39.6, -8.2)).toBe(false); // Central Portugal
    expect(isWithinSpainFuelCoverage(37.1, -8.6)).toBe(false); // Algarve
    expect(isWithinSpainFuelCoverage(42.5063, 1.5218)).toBe(false); // Andorra
    expect(isWithinSpainFuelCoverage(48.8566, 2.3522)).toBe(false); // Paris
    expect(isWithinSpainFuelCoverage(Number.NaN, -3.7)).toBe(false);
    expect(isWithinSpainFuelCoverage(40.4, Number.POSITIVE_INFINITY)).toBe(false);
  });
});

describe("getOsmCellKey", () => {
  it("buckets coordinates into 0.1 x 0.1 degree cells", () => {
    expect(getOsmCellKey(40.71234, -3.59123)).toBe("40.7_-3.6");
    expect(getOsmCellKey(40.7999, -3.5001)).toBe("40.7_-3.6");
    expect(getOsmCellKey(0.01, -0.01)).toBe("0.0_-0.1");
    expect(getOsmCellKey(-0.0, 0.0)).toBe("0.0_0.0");
  });
});

describe("getLookaheadPoiCellTargets", () => {
  it("returns current and upcoming cell targets across a 0.1° boundary within lookahead", () => {
    // Northbound route crossing lat = 40.5000 boundary
    const route = [
      { lat: 40.48, lng: -3.7 },
      { lat: 40.53, lng: -3.7 },
    ];
    const targets = getLookaheadPoiCellTargets(route, 0, {
      lookaheadDistanceM: 6000,
    });
    expect(targets.map((t) => t.cellKey)).toEqual(["40.4_-3.7", "40.5_-3.7"]);
  });

  it("returns empty array when polyline has fewer than 2 points", () => {
    expect(getLookaheadPoiCellTargets([], 0)).toEqual([]);
    expect(getLookaheadPoiCellTargets([{ lat: 40.4, lng: -3.7 }], 0)).toEqual([]);
  });
});

describe("formatPoiDistance", () => {
  it("rounds distances below 975 m to nearest 50 m and >= 975 m to 0.1 km", () => {
    expect(formatPoiDistance(0)).toBe("0 m");
    expect(formatPoiDistance(-20)).toBe("0 m");
    expect(formatPoiDistance(630)).toBe("650 m");
    expect(formatPoiDistance(624)).toBe("600 m");
    expect(formatPoiDistance(974)).toBe("950 m");
    expect(formatPoiDistance(975)).toBe("1.0 km");
    expect(formatPoiDistance(1000)).toBe("1.0 km");
    expect(formatPoiDistance(4249)).toBe("4.2 km");
    expect(formatPoiDistance(Number.NaN)).toBe("0 m");
  });
});

describe("evaluateNearestStops", () => {
  it("filters anti-detour rules and excludes map-only lodging/tourism categories", () => {
    const candidates: PoiCandidateInput[] = [
      makePoi({ id: "opposite", oneway_opposite: true, exit_s_m: 100 }),
      makePoi({ id: "too-far", detour_distance_m: 1501, exit_s_m: 200 }),
      makePoi({ id: "too-slow", detour_duration_sec: 181, exit_s_m: 300 }),
      makePoi({ id: "null-exit", exit_s_m: null }),
      makePoi({ id: "null-detour", detour_distance_m: null }),
      makePoi({ id: "null-duration", detour_duration_sec: null }),
      makePoi({ id: "lodging", category: "lodging", exit_s_m: 250 }),
      makePoi({ id: "tourism", category: "tourism", exit_s_m: 260 }),
      makePoi({ id: "f1", category: "fuel", exit_s_m: 650, detour_distance_m: 200 }),
      makePoi({ id: "r1", category: "restaurant", lat: 40.43, lng: -3.7, exit_s_m: 1650, detour_distance_m: 300 }),
      makePoi({ id: "a1", category: "rest_area", lat: 40.45, lng: -3.7, exit_s_m: 2650, detour_distance_m: 100 }),
    ];

    const result = evaluateNearestStops(candidates, 0, [
      "fuel",
      "restaurant",
      "rest_area",
      "lodging",
      "tourism",
    ]);
    expect(result.fuel?.poi.id).toBe("f1");
    expect(result.fuel?.formatted_distance).toBe("650 m");
    expect(result.fuel?.combined_categories).toEqual(["fuel"]);
    expect(result.restaurant?.poi.id).toBe("r1");
    expect(result.restaurant?.formatted_distance).toBe("1.6 km");
    expect(result.rest_area?.poi.id).toBe("a1");
    expect(result.rest_area?.formatted_distance).toBe("2.6 km");
    expect(result.next_fuel).toBeNull();
  });

  it("evicts candidates immediately once userProgressM > exit_s_m + 30", () => {
    const candidates: PoiCandidateInput[] = [
      makePoi({ id: "exit-1000", exit_s_m: 1000 }),
      makePoi({ id: "exit-2000", exit_s_m: 2000 }),
    ];

    const atExactGrace = evaluateNearestStops(candidates, 1030, ["fuel"]);
    expect(atExactGrace.fuel?.poi.id).toBe("exit-1000");

    const pastGrace = evaluateNearestStops(candidates, 1031, ["fuel"]);
    expect(pastGrace.fuel?.poi.id).toBe("exit-2000");
  });

  it("unifies POIs within 250 m or sharing exit_s_m with priority fuel > restaurant > rest_area", () => {
    const candidates: PoiCandidateInput[] = [
      // fuel + restaurant within ~100 m
      makePoi({
        id: "fuel-1",
        category: "fuel",
        lat: 40.4168,
        lng: -3.7038,
        exit_s_m: 1200,
      }),
      makePoi({
        id: "rest-near",
        category: "restaurant",
        lat: 40.4176,
        lng: -3.7038,
        exit_s_m: 1300,
      }),
      // rest_area sharing the exact exit_s_m with fuel-1
      makePoi({
        id: "area-same-exit",
        category: "rest_area",
        lat: 40.43,
        lng: -3.71,
        exit_s_m: 1200,
      }),
    ];

    const result = evaluateNearestStops(candidates, 0, [
      "fuel",
      "restaurant",
      "rest_area",
    ]);
    expect(result.fuel?.poi.id).toBe("fuel-1");
    expect(result.fuel?.combined_categories).toEqual([
      "fuel",
      "restaurant",
      "rest_area",
    ]);
    // Unified entries must not create duplicate standalone buttons
    expect(result.restaurant).toBeNull();
    expect(result.rest_area).toBeNull();
  });

  it("unifies rest_area into restaurant when no fuel is nearby, and keeps pure rest_area otherwise", () => {
    const withRestaurant = evaluateNearestStops(
      [
        makePoi({ id: "rest-1", category: "restaurant", lat: 40.41, lng: -3.7, exit_s_m: 1000 }),
        makePoi({ id: "area-1", category: "rest_area", lat: 40.4105, lng: -3.7, exit_s_m: 1050 }),
      ],
      0,
      ["restaurant", "rest_area"],
    );
    expect(withRestaurant.restaurant?.poi.id).toBe("rest-1");
    expect(withRestaurant.restaurant?.combined_categories).toEqual([
      "restaurant",
      "rest_area",
    ]);
    expect(withRestaurant.rest_area).toBeNull();

    const pureRest = evaluateNearestStops(
      [makePoi({ id: "area-pure", category: "rest_area", lat: 40.45, lng: -3.7, exit_s_m: 3000 })],
      0,
      ["fuel", "restaurant", "rest_area"],
    );
    expect(pureRest.rest_area?.poi.id).toBe("area-pure");
    expect(pureRest.rest_area?.combined_categories).toEqual(["rest_area"]);
  });

  it("shows next_fuel at <= 5.0 km or ETA <= 240 s with hysteresis and pre-warm at <= 6.0 km", () => {
    const candidates: PoiCandidateInput[] = [
      makePoi({
        id: "f1",
        category: "fuel",
        lat: 40.41,
        lng: -3.7,
        exit_s_m: 5000,
        route_distance_m: 5000,
        route_duration_sec: 300,
      }),
      makePoi({
        id: "f2",
        category: "fuel",
        lat: 40.49,
        lng: -3.7,
        exit_s_m: 12000,
        route_distance_m: 12000,
        route_duration_sec: 600,
      }),
    ];

    // Exactly 5.0 km -> show next_fuel with ABSOLUTE distance (12.0 km)
    const at5km = evaluateNearestStops(candidates, 0, ["fuel"], {
      remainingRangeKm: 10,
      wasNextFuelVisible: false,
    });
    expect(at5km.should_prewarm_next_fuel).toBe(true);
    expect(at5km.next_fuel_visible).toBe(true);
    expect(at5km.next_fuel?.poi.id).toBe("f2");
    expect(at5km.next_fuel?.distance_to_exit_m).toBe(12000);
    expect(at5km.next_fuel?.formatted_distance).toBe("12.0 km");
    expect(at5km.next_fuel?.exceeds_remaining_range).toBe(true);
    expect(at5km.fuel?.exceeds_remaining_range).toBe(false);

    // 5.2 km & ETA 300 s: hidden when previously hidden, kept visible under hysteresis
    const hysteresisCandidates = [
      { ...candidates[0]!, route_distance_m: 5200, route_duration_sec: 300 },
      candidates[1]!,
    ];
    expect(
      evaluateNearestStops(hysteresisCandidates, 0, ["fuel"], {
        wasNextFuelVisible: false,
      }).next_fuel,
    ).toBeNull();
    expect(
      evaluateNearestStops(hysteresisCandidates, 0, ["fuel"], {
        wasNextFuelVisible: false,
      }).should_prewarm_next_fuel,
    ).toBe(true);
    expect(
      evaluateNearestStops(hysteresisCandidates, 0, ["fuel"], {
        wasNextFuelVisible: true,
      }).next_fuel?.poi.id,
    ).toBe("f2");

    // 5.6 km & ETA 280 s -> hides even when previously visible
    const hideCandidates = [
      { ...candidates[0]!, route_distance_m: 5600, route_duration_sec: 280 },
      candidates[1]!,
    ];
    expect(
      evaluateNearestStops(hideCandidates, 0, ["fuel"], {
        wasNextFuelVisible: true,
      }).next_fuel,
    ).toBeNull();

    // 6.2 km & ETA 240 s -> ETA <= 4 min triggers show even beyond 5 km
    const etaTriggerCandidates = [
      { ...candidates[0]!, route_distance_m: 6200, route_duration_sec: 240 },
      candidates[1]!,
    ];
    const byEta = evaluateNearestStops(etaTriggerCandidates, 0, ["fuel"], {
      wasNextFuelVisible: false,
      remainingRangeKm: 20,
    });
    expect(byEta.next_fuel?.poi.id).toBe("f2");
    expect(byEta.next_fuel?.exceeds_remaining_range).toBe(false);
    expect(byEta.should_prewarm_next_fuel).toBe(false);
  });

  it("orders fuel before next_fuel by displayed route distance even when exit_s_m is reversed", () => {
    const candidates: PoiCandidateInput[] = [
      makePoi({
        id: "further-by-road",
        category: "fuel",
        lat: 40.41,
        lng: -3.7,
        exit_s_m: 1200,
        detour_distance_m: 200,
        route_distance_m: 3800,
        route_duration_sec: 210,
      }),
      makePoi({
        id: "closer-by-road",
        category: "fuel",
        lat: 40.42,
        lng: -3.7,
        exit_s_m: 1350,
        detour_distance_m: 400,
        route_distance_m: 1900,
        route_duration_sec: 120,
      }),
    ];

    const result = evaluateNearestStops(candidates, 0, ["fuel"], {
      wasNextFuelVisible: true,
    });
    expect(result.fuel?.poi.id).toBe("closer-by-road");
    expect(result.fuel?.distance_to_exit_m).toBe(1900);
    expect(result.next_fuel?.poi.id).toBe("further-by-road");
    expect(result.next_fuel?.distance_to_exit_m).toBe(3800);
    expect(result.fuel!.distance_to_exit_m).toBeLessThanOrEqual(
      result.next_fuel!.distance_to_exit_m,
    );
  });

  it("orders fuel before next_fuel when only one candidate has route_distance_m", () => {
    const candidates: PoiCandidateInput[] = [
      makePoi({
        id: "with-route-metric-far",
        category: "fuel",
        lat: 40.41,
        lng: -3.7,
        exit_s_m: 1000,
        route_distance_m: 4200,
      }),
      makePoi({
        id: "without-route-metric-near",
        category: "fuel",
        lat: 40.42,
        lng: -3.7,
        exit_s_m: 1500,
        route_distance_m: null,
      }),
    ];

    const result = evaluateNearestStops(candidates, 0, ["fuel"], {
      wasNextFuelVisible: true,
    });
    expect(result.fuel?.poi.id).toBe("without-route-metric-near");
    expect(result.fuel?.distance_to_exit_m).toBe(1500);
    expect(result.next_fuel?.poi.id).toBe("with-route-metric-far");
    expect(result.next_fuel?.distance_to_exit_m).toBe(4200);
  });

  it("projects POIs onto the active route polyline and checks oneway_tag='yes'", () => {
    const northRoute = [
      { lat: 40.4, lng: -3.7 },
      { lat: 40.42, lng: -3.7 },
    ];
    const sameWay = makePoi({
      id: "same-way",
      lat: 40.41,
      lng: -3.7,
      exit_s_m: null,
      detour_distance_m: null,
      detour_duration_sec: null,
      oneway_tag: "yes",
      road_heading_deg: 10,
    });
    const oppWay = makePoi({
      id: "opp-way",
      lat: 40.41,
      lng: -3.7,
      exit_s_m: null,
      detour_distance_m: null,
      detour_duration_sec: null,
      oneway_tag: "yes",
      road_heading_deg: 185,
    });

    const projected = projectPoisOntoRoute([sameWay, oppWay], northRoute);
    expect(projected[0]?.oneway_opposite).toBe(false);
    expect(projected[0]?.exit_s_m).toBeGreaterThan(900);
    expect(projected[1]?.oneway_opposite).toBe(true);

    const nearest = evaluateNearestStops(projected, 0, ["fuel"]);
    expect(nearest.fuel?.poi.id).toBe("same-way");
  });

  it("re-projects existing POIs when forceReproject is true", () => {
    const oldRoute = [
      { lat: 40.0, lng: -3.7 },
      { lat: 40.42, lng: -3.7 },
    ];
    const newRoute = [
      { lat: 40.4, lng: -3.7 },
      { lat: 40.42, lng: -3.7 },
    ];
    const station = makePoi({
      id: "station-1",
      lat: 40.41,
      lng: -3.7,
      exit_s_m: null,
      detour_distance_m: null,
      detour_duration_sec: null,
    });
    const onOld = projectPoisOntoRoute([station], oldRoute);
    expect(onOld[0]?.exit_s_m).toBeGreaterThan(40_000);

    const reprojected = projectPoisOntoRoute(onOld, newRoute, undefined, undefined, {
      forceReproject: true,
    });
    expect(reprojected[0]?.exit_s_m).toBeLessThan(1500);
  });

  it("returns optimal adaptive refresh policies by distance band", () => {
    expect(getNearestStopRefreshPolicy(null)).toEqual(
      NEAREST_STOP_REFRESH_POLICIES.unknown,
    );
    expect(getNearestStopRefreshPolicy(20_000)).toEqual(
      NEAREST_STOP_REFRESH_POLICIES.very_far,
    );
    expect(getNearestStopRefreshPolicy(5_000)).toEqual(
      NEAREST_STOP_REFRESH_POLICIES.far,
    );
    expect(getNearestStopRefreshPolicy(2_000)).toEqual(
      NEAREST_STOP_REFRESH_POLICIES.mid,
    );
    expect(getNearestStopRefreshPolicy(500)).toEqual(
      NEAREST_STOP_REFRESH_POLICIES.near,
    );
  });
});
