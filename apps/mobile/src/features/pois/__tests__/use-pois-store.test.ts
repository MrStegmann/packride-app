import { describe, expect, it, vi } from "vitest";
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

  it("merges POIs across adjacent cell fetches without dropping upcoming stations or their metrics", async () => {
    const stationCellA: PoiDTO = {
      id: "fuel-a",
      category: "fuel",
      name: "Repsol A",
      lat: 40.495,
      lng: -3.7,
      exit_s_m: 1000,
      detour_distance_m: 100,
      detour_duration_sec: 15,
      oneway_opposite: false,
      fuel_prices: null,
    };
    const stationPassed: PoiDTO = {
      id: "fuel-old",
      category: "fuel",
      name: "Old Station",
      lat: 40.41,
      lng: -3.7,
      exit_s_m: 100,
      detour_distance_m: 100,
      detour_duration_sec: 15,
      oneway_opposite: false,
      fuel_prices: null,
    };
    const stationCellB: PoiDTO = {
      id: "fuel-b",
      category: "fuel",
      name: "Cepsa B",
      lat: 40.51,
      lng: -3.7,
      exit_s_m: 2500,
      detour_distance_m: 100,
      detour_duration_sec: 15,
      oneway_opposite: false,
      fuel_prices: null,
    };

    let fetchCount = 0;
    const store = createPoisStore({
      prefs: createFakePrefs(),
      proxyClient: {
        fetchPois: async () => {
          fetchCount += 1;
          if (fetchCount === 1) {
            return {
              data: null,
              pois: [stationPassed, stationCellA],
              fromCorridorCache: false,
              outOfCoverage: false,
              errorCode: null,
            };
          }
          if (fetchCount === 2) {
            return {
              data: null,
              pois: [stationCellB],
              fromCorridorCache: false,
              outOfCoverage: false,
              errorCode: null,
            };
          }
          return {
            data: null,
            pois: [],
            fromCorridorCache: false,
            outOfCoverage: false,
            errorCode: null,
          };
        },
      },
      routeMatrixClient: {
        calculateRouteDistances: async (payload) => ({
          results: payload.targets.map((t) => ({
            id: t.id,
            distance_m: t.id === "fuel-a" ? 900 : 2400,
            duration_sec: t.id === "fuel-a" ? 60 : 140,
          })),
          provider: "valhalla",
          degraded: false,
          cache_hit: false,
        }),
      },
    });

    store.getState().initializeForGroup("group-merge", ["fuel"]);
    store.getState().setRoutePolyline([
      { lat: 40.4, lng: -3.7 },
      { lat: 40.55, lng: -3.7 },
    ]);

    // Fetch cell A
    await store.getState().fetchPoisForLocation(40.48, -3.7);
    store.getState().setUserProgressM(800);
    await store.getState().refreshPoiRouteDistances({ lat: 40.48, lng: -3.7 });

    // Prefetch cell B: retains fuel-a & its route metric, adds fuel-b, prunes stale fuel-old (< 800 - 500)
    await store.getState().fetchPoisForLocation(40.51, -3.7);
    expect(store.getState().pois.map((p) => p.id).sort()).toEqual([
      "fuel-a",
      "fuel-b",
    ]);
    expect(store.getState().routeMetricsByPoiId["fuel-a"]).toEqual({
      distance_m: 900,
      duration_sec: 60,
    });
    const nearest = store.getState().getNearestStops();
    expect(nearest.fuel?.poi.id).toBe("fuel-a");
    expect(nearest.next_fuel?.poi.id).toBe("fuel-b");

    // Empty cell C must NOT wipe out upcoming stations from A/B
    await store.getState().fetchPoisForLocation(40.56, -3.7);
    expect(store.getState().pois.map((p) => p.id).sort()).toEqual([
      "fuel-a",
      "fuel-b",
    ]);
  });

  it("refreshes road-route distances with GPS origin and heading", async () => {
    let capturedOrigin: { lat: number; lng: number } | null = null;
    let capturedHeading: number | undefined;
    const store = createPoisStore({
      prefs: createFakePrefs(),
      routeMatrixClient: {
        calculateRouteDistances: async (payload) => {
          capturedOrigin = { lat: payload.origin.lat, lng: payload.origin.lng };
          capturedHeading = payload.origin_heading_deg;
          return {
            results: payload.targets.map((t) => ({
              id: t.id,
              distance_m: t.id === "fuel-1" ? 2850 : 1900,
              duration_sec: t.id === "fuel-1" ? 180 : 120,
            })),
            provider: "valhalla",
            degraded: false,
            cache_hit: false,
          };
        },
      },
    });
    store.getState().initializeForGroup("group-a", ["fuel", "rest_area"]);
    store.getState().setPois(samplePois);

    const poisRefBefore = store.getState().pois;
    const ok = await store
      .getState()
      .refreshPoiRouteDistances({ lat: 40.39, lng: -3.7 }, 365);
    expect(ok).toBe(true);
    expect(capturedOrigin).toEqual({ lat: 40.39, lng: -3.7 });
    expect(capturedHeading).toBe(5);
    // Keep pois array reference stable so PoiMapLayer memoization is preserved.
    expect(store.getState().pois).toBe(poisRefBefore);
    expect(store.getState().routeMetricsByPoiId["fuel-1"]).toEqual({
      distance_m: 2850,
      duration_sec: 180,
    });

    const nearest = store.getState().getNearestStops();
    expect(nearest.fuel?.distance_to_exit_m).toBe(2850);
    expect(nearest.fuel?.formatted_distance).toBe("2.9 km");
  });

  it("does not notify subscribers for unchanged quantized progress, reminder ticks, or idle dwell samples", () => {
    const store = createPoisStore({ prefs: createFakePrefs() });
    const listener = vi.fn();
    const unsub = store.subscribe(listener);

    // 1. setUserProgressM quantizes to 25 m and skips redundant updates.
    store.getState().setUserProgressM(10); // rounds to 0 (matches initial 0)
    expect(listener).not.toHaveBeenCalled();

    store.getState().setUserProgressM(15); // rounds to 25
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getState().userProgressM).toBe(25);

    store.getState().setUserProgressM(30); // still rounds to 25
    expect(listener).toHaveBeenCalledTimes(1);

    // 2. tickReminder does not notify when neither trigger nor timeout fires.
    store.getState().tickReminder({
      currentDistanceKm: 1,
      nowMs: 1_000,
      stopFrequencyKm: 100,
      hasVehicle: false,
    });
    expect(listener).toHaveBeenCalledTimes(1);

    // 3. processDwellSample does not notify when idle with no accepted stop.
    store.getState().processDwellSample({
      lat: 40.4,
      lng: -3.7,
      speedKmh: 60,
      nowMs: 2_000,
      isCopilot: false,
      currentDistanceKm: 1,
      stopFrequencyKm: 100,
    });
    expect(listener).toHaveBeenCalledTimes(1);

    unsub();
  });

  it("arms reminder with stopFrequencyKm via initializeForGroup and syncStopFrequency without disrupting active alerts", () => {
    const store = createPoisStore({ prefs: createFakePrefs() });

    store.getState().initializeForGroup("group-10km", ["fuel"], 10);
    expect(store.getState().reminder.next_trigger_km).toBe(10);
    expect(store.getState().reminder.stop_frequency_km).toBe(10);

    // Updating stop frequency while idle recomputes the pending trigger
    store.getState().syncStopFrequency(25);
    expect(store.getState().reminder.next_trigger_km).toBe(25);

    store.getState().syncStopFrequency(10);
    expect(store.getState().reminder.next_trigger_km).toBe(10);

    // Trigger at 10 km
    store.getState().tickReminder({
      currentDistanceKm: 10,
      nowMs: 1_000,
      stopFrequencyKm: 10,
    });
    expect(store.getState().reminder.status).toBe("alert_shown");

    // Changing stop frequency while alert_shown must not disrupt the active alert
    store.getState().syncStopFrequency(50);
    expect(store.getState().reminder.status).toBe("alert_shown");
    expect(store.getState().reminder.next_trigger_km).toBe(10);

    // Changing stop frequency while snoozed must not disrupt the snooze target
    expect(store.getState().handleReminderSnooze(10)).toBe(true);
    expect(store.getState().reminder.status).toBe("snoozed");
    expect(store.getState().reminder.next_trigger_km).toBe(25);

    store.getState().syncStopFrequency(5);
    expect(store.getState().reminder.status).toBe("snoozed");
    expect(store.getState().reminder.next_trigger_km).toBe(25);
  });

  it("resetReminder clears snoozes, fuel_limit_dismissed, and next_trigger_km", () => {
    const store = createPoisStore({ prefs: createFakePrefs() });
    store.getState().initializeForGroup("group-a", ["fuel"], 10);
    store.getState().tickReminder({
      currentDistanceKm: 10,
      nowMs: 1_000,
      stopFrequencyKm: 10,
      hasVehicle: true,
      remainingFuelPct: 10,
    });
    expect(store.getState().handleReminderSnooze(10)).toBe(true);
    store.getState().tickReminder({
      currentDistanceKm: 25,
      nowMs: 2_000,
      stopFrequencyKm: 10,
      hasVehicle: true,
      remainingFuelPct: 10,
    });
    store.getState().handleReminderNo(25, 10);
    expect(store.getState().reminder.fuel_limit_dismissed).toBe(true);
    expect(store.getState().reminder.next_trigger_km).toBe(35);

    store.getState().resetReminder(0, 10);
    expect(store.getState().reminder).toEqual({
      status: "idle",
      reason: null,
      snoozes: 0,
      snooze_unit: null,
      next_trigger_km: 10,
      next_trigger_at_ms: null,
      shown_at_ms: null,
      fuel_limit_dismissed: false,
      last_anchor_km: 0,
      stop_frequency_km: 10,
    });
  });
});
