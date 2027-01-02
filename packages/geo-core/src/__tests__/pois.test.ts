import { describe, expect, it } from "vitest";
import {
  evaluateTop3Candidates,
  formatPoiDistance,
  getOsmCellKey,
  getTop3RefreshPolicy,
  isWithinSpainFuelCoverage,
  projectPoisOntoRoute,
  TOP3_REFRESH_POLICIES,
  type PoiCandidateInput,
} from "../pois.ts";

function makePoi(overrides: Partial<PoiCandidateInput> & { id: string }): PoiCandidateInput {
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
    expect(isWithinSpainFuelCoverage(42.8805, -8.5457)).toBe(true); // Santiago de Compostela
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

describe("evaluateTop3Candidates", () => {
  it("filters out oneway_opposite, detour > 1500m, duration > 180s, and inactive categories", () => {
    const candidates: PoiCandidateInput[] = [
      makePoi({ id: "opposite", oneway_opposite: true, exit_s_m: 100 }),
      makePoi({ id: "too-far", detour_distance_m: 1501, exit_s_m: 200 }),
      makePoi({ id: "too-slow", detour_duration_sec: 181, exit_s_m: 300 }),
      makePoi({ id: "null-exit", exit_s_m: null }),
      makePoi({ id: "null-detour", detour_distance_m: null }),
      makePoi({ id: "null-duration", detour_duration_sec: null }),
      makePoi({ id: "inactive", category: "tourism", exit_s_m: 350 }),
      makePoi({ id: "v4", exit_s_m: 4200, detour_distance_m: 400 }),
      makePoi({ id: "v2", exit_s_m: 1650, detour_distance_m: 500 }),
      makePoi({ id: "v1", exit_s_m: 650, detour_distance_m: 200 }),
      makePoi({ id: "v3", exit_s_m: 1650, detour_distance_m: 300 }),
    ];

    const result = evaluateTop3Candidates(candidates, 0, ["fuel"], "unified");
    expect(result.layout).toBe("unified");
    if (result.layout === "unified") {
      expect(result.items.map((i) => i.poi.id)).toEqual(["v1", "v3", "v2"]);
      expect(result.items[0]?.formatted_distance).toBe("650 m");
      expect(result.items[1]?.formatted_distance).toBe("1.6 km");
    }
  });

  it("evicts candidates immediately once userProgressM > exit_s_m + 30", () => {
    const candidates: PoiCandidateInput[] = [
      makePoi({ id: "exit-1000", exit_s_m: 1000 }),
      makePoi({ id: "exit-2000", exit_s_m: 2000 }),
    ];

    const atExactGrace = evaluateTop3Candidates(candidates, 1030, ["fuel"], "unified");
    expect(atExactGrace.layout === "unified" && atExactGrace.items.map((i) => i.poi.id)).toEqual([
      "exit-1000",
      "exit-2000",
    ]);

    const pastGrace = evaluateTop3Candidates(candidates, 1031, ["fuel"], "unified");
    expect(pastGrace.layout === "unified" && pastGrace.items.map((i) => i.poi.id)).toEqual([
      "exit-2000",
    ]);
  });

  it("separates fuel and other categories up to 3 each in separated layout", () => {
    const candidates: PoiCandidateInput[] = [
      makePoi({ id: "f1", category: "fuel", exit_s_m: 500 }),
      makePoi({ id: "f2", category: "fuel", exit_s_m: 1000 }),
      makePoi({ id: "f3", category: "fuel", exit_s_m: 1500 }),
      makePoi({ id: "f4", category: "fuel", exit_s_m: 2000 }),
      makePoi({ id: "r1", category: "rest_area", exit_s_m: 600 }),
      makePoi({ id: "r2", category: "restaurant", exit_s_m: 1100 }),
      makePoi({ id: "r3", category: "lodging", exit_s_m: 1600 }),
      makePoi({ id: "r4", category: "tourism", exit_s_m: 2100 }),
    ];

    const result = evaluateTop3Candidates(
      candidates,
      0,
      ["fuel", "rest_area", "restaurant", "lodging", "tourism"],
      "separated",
    );
    expect(result.layout).toBe("separated");
    if (result.layout === "separated") {
      expect(result.fuel.map((i) => i.poi.id)).toEqual(["f1", "f2", "f3"]);
      expect(result.other.map((i) => i.poi.id)).toEqual(["r1", "r2", "r3"]);
    }
  });

  it("projects POIs with null routing metrics onto the active route polyline", () => {
    const route = [
      { lat: 40.4, lng: -3.7 },
      { lat: 40.42, lng: -3.7 },
    ];
    const rawPoi = makePoi({
      id: "raw-fuel",
      lat: 40.41,
      lng: -3.699,
      exit_s_m: null,
      detour_distance_m: null,
      detour_duration_sec: null,
    });
    const preEnriched = makePoi({
      id: "already-enriched",
      lat: 40.415,
      lng: -3.7,
      exit_s_m: 1500,
      detour_distance_m: 100,
      detour_duration_sec: 15,
    });

    const projected = projectPoisOntoRoute([rawPoi, preEnriched], route);
    expect(projected[0]?.exit_s_m).toBeGreaterThan(900);
    expect(projected[0]?.detour_distance_m).toBeGreaterThan(0);
    expect(projected[0]?.detour_duration_sec).toBeGreaterThan(0);
    expect(projected[1]).toEqual(preEnriched);

    const top3 = evaluateTop3Candidates(projected, 0, ["fuel"], "unified");
    expect(top3.layout).toBe("unified");
    if (top3.layout === "unified") {
      expect(top3.items.map((i) => i.poi.id)).toEqual([
        "raw-fuel",
        "already-enriched",
      ]);
    }
  });

  it("evaluates oneway_tag='yes' against the active route heading", () => {
    // Route runs due North (heading ~0°)
    const northRoute = [
      { lat: 40.4, lng: -3.7 },
      { lat: 40.42, lng: -3.7 },
    ];
    const sameWay = makePoi({
      id: "same-way",
      lat: 40.41,
      lng: -3.7,
      oneway_opposite: false,
      oneway_tag: "yes",
      road_heading_deg: 10,
    });
    const oppositeWay = makePoi({
      id: "opp-way",
      lat: 40.41,
      lng: -3.7,
      oneway_opposite: false,
      oneway_tag: "yes",
      road_heading_deg: 185,
    });

    const projected = projectPoisOntoRoute([sameWay, oppositeWay], northRoute);
    expect(projected[0]?.oneway_opposite).toBe(false);
    expect(projected[1]?.oneway_opposite).toBe(true);
  });

  it("re-projects existing POIs onto a new polyline when forceReproject is true", () => {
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

    // Without forceReproject, stale exit_s_m is kept
    const kept = projectPoisOntoRoute(onOld, newRoute);
    expect(kept[0]?.exit_s_m).toBe(onOld[0]?.exit_s_m);

    // With forceReproject, exit_s_m is recomputed relative to the new route origin
    const reprojected = projectPoisOntoRoute(onOld, newRoute, undefined, undefined, {
      forceReproject: true,
    });
    expect(reprojected[0]?.exit_s_m).toBeGreaterThan(900);
    expect(reprojected[0]?.exit_s_m).toBeLessThan(1500);
  });

  it("ranks Top 3 by route exit_s_m while displaying GPS route_distance_m when available", () => {
    const candidates: PoiCandidateInput[] = [
      makePoi({
        id: "near-exit-far-road",
        exit_s_m: 600,
        route_distance_m: 3400,
        route_duration_sec: 240,
      }),
      makePoi({
        id: "far-exit-near-road",
        exit_s_m: 1500,
        route_distance_m: 1200,
        route_duration_sec: 90,
      }),
    ];

    const result = evaluateTop3Candidates(candidates, 100, ["fuel"], "unified");
    expect(result.layout).toBe("unified");
    if (result.layout === "unified") {
      expect(result.items.map((i) => i.poi.id)).toEqual([
        "near-exit-far-road",
        "far-exit-near-road",
      ]);
      expect(result.items[0]?.distance_to_exit_m).toBe(3400);
      expect(result.items[0]?.formatted_distance).toBe("3.4 km");
      expect(result.items[1]?.distance_to_exit_m).toBe(1200);
      expect(result.items[1]?.formatted_distance).toBe("1.2 km");
    }
  });

  it("falls back to relaxed forward fuel stations in unified layout when no strict candidates exist", () => {
    const candidates: PoiCandidateInput[] = [
      makePoi({ id: "far-fuel-1", category: "fuel", exit_s_m: 4000, detour_distance_m: 2200, detour_duration_sec: 180 }),
      makePoi({ id: "far-fuel-2", category: "fuel", exit_s_m: 8000, detour_distance_m: 900, detour_duration_sec: 300 }),
    ];

    const result = evaluateTop3Candidates(candidates, 0, ["rest_area"], "unified");
    expect(result.layout).toBe("unified");
    if (result.layout === "unified") {
      expect(result.items.map((i) => i.poi.id)).toEqual(["far-fuel-1", "far-fuel-2"]);
      expect(result.items[0]?.formatted_distance).toBe("4.0 km");
    }
  });

  it("returns optimal adaptive refresh policies by distance band", () => {
    expect(getTop3RefreshPolicy(null)).toEqual(TOP3_REFRESH_POLICIES.unknown);
    expect(getTop3RefreshPolicy(20_000)).toEqual(TOP3_REFRESH_POLICIES.very_far);
    expect(getTop3RefreshPolicy(5_000)).toEqual(TOP3_REFRESH_POLICIES.far);
    expect(getTop3RefreshPolicy(3_000)).toEqual(TOP3_REFRESH_POLICIES.far);
    expect(getTop3RefreshPolicy(2_000)).toEqual(TOP3_REFRESH_POLICIES.mid);
    expect(getTop3RefreshPolicy(1_000)).toEqual(TOP3_REFRESH_POLICIES.mid);
    expect(getTop3RefreshPolicy(999)).toEqual(TOP3_REFRESH_POLICIES.near);
    expect(getTop3RefreshPolicy(250)).toEqual(TOP3_REFRESH_POLICIES.near);
  });

  it("fills up to 3 forward fuel stations in separated layout when fewer than 3 pass strict detour limits or fuel is hidden", () => {
    const candidates: PoiCandidateInput[] = [
      makePoi({ id: "opp", category: "fuel", oneway_opposite: true, exit_s_m: 100 }),
      makePoi({ id: "passed", category: "fuel", exit_s_m: 50 }),
      makePoi({ id: "strict-1", category: "fuel", exit_s_m: 500, detour_distance_m: 300, detour_duration_sec: 30 }),
      makePoi({ id: "far-detour", category: "fuel", exit_s_m: 900, detour_distance_m: 2200, detour_duration_sec: 120 }),
      makePoi({ id: "route-only", category: "fuel", exit_s_m: null, detour_distance_m: null, detour_duration_sec: null, route_distance_m: 1800 }),
      makePoi({ id: "slow-detour", category: "fuel", exit_s_m: 3000, detour_distance_m: 900, detour_duration_sec: 260 }),
      makePoi({ id: "rest-1", category: "rest_area", exit_s_m: 600 }),
    ];

    // Even with only "rest_area" active, separated layout fills 3 fuel slots
    const result = evaluateTop3Candidates(candidates, 100, ["rest_area"], "separated");
    expect(result.layout).toBe("separated");
    if (result.layout === "separated") {
      expect(result.fuel.map((i) => i.poi.id)).toEqual([
        "strict-1",
        "far-detour",
        "route-only",
      ]);
      expect(result.fuel).toHaveLength(3);
      expect(result.fuel[2]?.formatted_distance).toBe("1.8 km");
      expect(result.other.map((i) => i.poi.id)).toEqual(["rest-1"]);
    }
  });
});
