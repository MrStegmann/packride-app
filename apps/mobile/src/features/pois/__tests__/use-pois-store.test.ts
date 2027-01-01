import { describe, expect, it } from "vitest";
import type { PoiCategory, PoiDTO } from "@packride/shared-types";
import { createPoisStore } from "../store/use-pois-store.ts";

function createFakePrefs() {
  const map = new Map<string, PoiCategory[]>();
  return {
    getPoiCategoryOverride: (groupId: string) => map.get(groupId) ?? null,
    setPoiCategoryOverride: (groupId: string, cats: PoiCategory[] | null) => {
      if (cats === null) {
        map.delete(groupId);
      } else {
        map.set(groupId, cats);
      }
    },
  };
}

const samplePois: PoiDTO[] = [
  {
    id: "fuel-1",
    category: "fuel",
    name: "Repsol",
    lat: 40.4,
    lng: -3.7,
    exit_s_m: 1000,
    detour_distance_m: 200,
    detour_duration_sec: 30,
    oneway_opposite: false,
    fuel_prices: null,
  },
  {
    id: "rest-1",
    category: "rest_area",
    name: "Área Descanso",
    lat: 40.41,
    lng: -3.71,
    exit_s_m: 1500,
    detour_distance_m: 150,
    detour_duration_sec: 20,
    oneway_opposite: false,
    fuel_prices: null,
  },
  {
    id: "food-1",
    category: "restaurant",
    name: "Venta El Puerto",
    lat: 40.42,
    lng: -3.72,
    exit_s_m: 2000,
    detour_distance_m: 400,
    detour_duration_sec: 60,
    oneway_opposite: false,
    fuel_prices: null,
  },
];

describe("usePoisStore category inheritance and local overrides", () => {
  it("inherits group defaults when no local override exists", () => {
    const prefs = createFakePrefs();
    const store = createPoisStore({ prefs });
    store.getState().initializeForGroup("group-a", ["fuel", "rest_area"]);
    store.getState().setPois(samplePois);

    expect(store.getState().getEffectiveCategories()).toEqual(["fuel", "rest_area"]);
    expect(store.getState().getVisiblePois().map((p) => p.id)).toEqual([
      "fuel-1",
      "rest-1",
    ]);
  });

  it("applies local override without mutating group defaults or other groups", () => {
    const prefs = createFakePrefs();
    const store = createPoisStore({ prefs });
    store.getState().initializeForGroup("group-a", ["fuel", "rest_area"]);
    store.getState().setPois(samplePois);

    store.getState().toggleLocalCategory("restaurant");
    expect(store.getState().getEffectiveCategories()).toContain("restaurant");
    expect(store.getState().groupDefaultCategories).toEqual(["fuel", "rest_area"]);
    expect(store.getState().getVisiblePois().map((p) => p.id)).toEqual([
      "fuel-1",
      "rest-1",
      "food-1",
    ]);

    // Switching to another group does not leak override
    store.getState().initializeForGroup("group-b", ["fuel"]);
    expect(store.getState().localCategoryOverride).toBeNull();
    expect(store.getState().getEffectiveCategories()).toEqual(["fuel"]);

    // Returning to group-a restores persisted local override
    store.getState().initializeForGroup("group-a", ["fuel", "rest_area"]);
    expect(store.getState().localCategoryOverride).toEqual([
      "fuel",
      "rest_area",
      "restaurant",
    ]);

    // Resetting restores group defaults
    store.getState().setLocalCategoryOverride(null);
    expect(store.getState().getEffectiveCategories()).toEqual(["fuel", "rest_area"]);
  });

  it("returns fetch status and preserves existing POIs on empty error responses", async () => {
    let shouldFail = false;
    const store = createPoisStore({
      prefs: createFakePrefs(),
      proxyClient: {
        fetchPois: async () =>
          shouldFail
            ? {
                data: null,
                pois: [],
                fromCorridorCache: false,
                outOfCoverage: false,
                errorCode: "UPSTREAM_TIMEOUT",
              }
            : {
                data: null,
                pois: samplePois,
                fromCorridorCache: false,
                outOfCoverage: false,
                errorCode: null,
              },
      },
    });
    store.getState().initializeForGroup("group-a", ["fuel"]);

    const firstOk = await store.getState().fetchPoisForLocation(40.4, -3.7);
    expect(firstOk).toBe(true);
    expect(store.getState().pois).toHaveLength(3);

    shouldFail = true;
    const secondOk = await store.getState().fetchPoisForLocation(40.4, -3.7);
    expect(secondOk).toBe(false);
    expect(store.getState().lastErrorCode).toBe("UPSTREAM_TIMEOUT");
    expect(store.getState().pois).toHaveLength(3);
  });
});
