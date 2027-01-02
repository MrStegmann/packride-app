import { describe, expect, it } from "vitest";
import type { PoiDTO } from "@packride/shared-types";
import { createPoisStore } from "../store/use-pois-store.ts";

function makePoi(overrides: Partial<PoiDTO> & { id: string }): PoiDTO {
  return {
    category: "fuel",
    name: overrides.id,
    lat: 40.4,
    lng: -3.7,
    exit_s_m: 1000,
    detour_distance_m: 300,
    detour_duration_sec: 30,
    oneway_opposite: false,
    fuel_prices: null,
    ...overrides,
  };
}

describe("Top 3 anti-detour store integration", () => {
  const candidates: PoiDTO[] = [
    makePoi({ id: "opp", oneway_opposite: true, exit_s_m: 200 }),
    makePoi({ id: "far", detour_distance_m: 1800, exit_s_m: 300 }),
    makePoi({ id: "slow", detour_duration_sec: 240, exit_s_m: 400 }),
    makePoi({ id: "f1", category: "fuel", exit_s_m: 650 }),
    makePoi({ id: "r1", category: "rest_area", exit_s_m: 1200 }),
    makePoi({ id: "f2", category: "fuel", exit_s_m: 2500 }),
    makePoi({ id: "f3", category: "fuel", exit_s_m: 4200 }),
    makePoi({ id: "f4", category: "fuel", exit_s_m: 6000 }),
  ];

  it("filters invalid candidates, switches separated/unified, and evicts past +30 m", () => {
    const store = createPoisStore({
      prefs: {
        getPoiCategoryOverride: () => null,
        setPoiCategoryOverride: () => undefined,
      },
    });
    store
      .getState()
      .initializeForGroup("g1", ["fuel", "rest_area"], "separated");
    store.getState().setPois(candidates);
    store.getState().setUserProgressM(0);

    const sep = store.getState().getTop3();
    expect(sep.layout).toBe("separated");
    if (sep.layout === "separated") {
      expect(sep.fuel.map((c) => c.poi.id)).toEqual(["f1", "f2", "f3"]);
      expect(sep.fuel[0]?.formatted_distance).toBe("650 m");
      expect(sep.other.map((c) => c.poi.id)).toEqual(["r1"]);
    }

    // Advance past f1 exit (650 + 30 = 680 m); 700 m crosses the 25 m quantization step
    store.getState().setUserProgressM(700);
    const sepAfterEvict = store.getState().getTop3();
    expect(sepAfterEvict.layout).toBe("separated");
    if (sepAfterEvict.layout === "separated") {
      expect(sepAfterEvict.fuel.map((c) => c.poi.id)).toEqual(["f2", "f3", "f4"]);
    }

    // Switch to unified
    store.getState().setTop3Layout("unified");
    const uni = store.getState().getTop3();
    expect(uni.layout).toBe("unified");
    if (uni.layout === "unified") {
      expect(uni.items.map((c) => c.poi.id)).toEqual(["r1", "f2", "f3"]);
    }
  });

  it("keeps 3 forward fuel stations in separated layout when fuel is deselected and relaxes detour limits", () => {
    const store = createPoisStore({
      prefs: {
        getPoiCategoryOverride: () => null,
        setPoiCategoryOverride: () => undefined,
      },
    });
    store
      .getState()
      .initializeForGroup("g2", ["rest_area"], "separated");
    store.getState().setPois([
      makePoi({ id: "f-strict", category: "fuel", exit_s_m: 500, detour_distance_m: 200, detour_duration_sec: 20 }),
      makePoi({ id: "f-far", category: "fuel", exit_s_m: 1500, detour_distance_m: 2200, detour_duration_sec: 180 }),
      makePoi({ id: "f-slow", category: "fuel", exit_s_m: 2500, detour_distance_m: 800, detour_duration_sec: 300 }),
      makePoi({ id: "r1", category: "rest_area", exit_s_m: 900 }),
    ]);
    store.getState().setUserProgressM(0);

    const sep = store.getState().getTop3();
    expect(sep.layout).toBe("separated");
    if (sep.layout === "separated") {
      expect(sep.fuel.map((c) => c.poi.id)).toEqual(["f-strict", "f-far", "f-slow"]);
      expect(sep.other.map((c) => c.poi.id)).toEqual(["r1"]);
    }
  });

  it("adapts local progress quantization step to nearest stop distance and dismisses noCandidateNotice", () => {
    const store = createPoisStore({
      prefs: {
        getPoiCategoryOverride: () => null,
        setPoiCategoryOverride: () => undefined,
      },
    });
    store.getState().initializeForGroup("g3", ["fuel"], "separated");
    store.getState().setPois([
      makePoi({ id: "distant-fuel", category: "fuel", exit_s_m: 10_000 }),
    ]);

    // Far band (>= 3 km) quantizes locally to 250 m
    store.getState().setUserProgressM(100);
    expect(store.getState().userProgressM).toBe(0);
    store.getState().setUserProgressM(150);
    expect(store.getState().userProgressM).toBe(250);

    // Near band (< 1 km) quantizes locally to 50 m
    store.getState().setPois([
      makePoi({ id: "near-fuel", category: "fuel", exit_s_m: 1_000 }),
    ]);
    store.getState().setUserProgressM(280);
    expect(store.getState().userProgressM).toBe(300);

    // dismissNoCandidateNotice clears the notice cleanly
    store.setState({ noCandidateNotice: true });
    store.getState().dismissNoCandidateNotice();
    expect(store.getState().noCandidateNotice).toBe(false);
  });

  it("re-projects POIs when the route polyline is updated after adding a stop", () => {
    const store = createPoisStore({
      prefs: {
        getPoiCategoryOverride: () => null,
        setPoiCategoryOverride: () => undefined,
      },
    });
    store.getState().initializeForGroup("g4", ["fuel"], "separated");

    // Initial route starts ~34 km south of the stations
    store.getState().setRoutePolyline([
      { lat: 40.1, lng: -3.7 },
      { lat: 40.5, lng: -3.7 },
    ]);
    store.getState().setPois([
      makePoi({
        id: "f-near-1",
        lat: 40.41,
        lng: -3.7,
        exit_s_m: null,
        detour_distance_m: null,
        detour_duration_sec: null,
      }),
      makePoi({
        id: "f-near-2",
        lat: 40.42,
        lng: -3.7,
        exit_s_m: null,
        detour_distance_m: null,
        detour_duration_sec: null,
      }),
    ]);

    const initialTop3 = store.getState().getTop3();
    expect(initialTop3.layout).toBe("separated");
    if (initialTop3.layout === "separated") {
      expect(initialTop3.fuel[0]?.distance_to_exit_m).toBeGreaterThan(30_000);
    }

    // Adding a stop recalculates the route from the rider's current GPS position
    store.getState().setRoutePolyline([
      { lat: 40.4, lng: -3.7 },
      { lat: 40.5, lng: -3.7 },
    ]);
    store.getState().setUserProgressM(0);

    const updatedTop3 = store.getState().getTop3();
    expect(updatedTop3.layout).toBe("separated");
    if (updatedTop3.layout === "separated") {
      expect(updatedTop3.fuel.map((c) => c.poi.id)).toEqual(["f-near-1", "f-near-2"]);
      expect(updatedTop3.fuel[0]?.distance_to_exit_m).toBeLessThan(1_500);
      expect(updatedTop3.fuel[1]?.distance_to_exit_m).toBeLessThan(2_500);
    }
  });
});
