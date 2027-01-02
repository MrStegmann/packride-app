import { describe, expect, it, vi } from "vitest";
import type { PoiDTO } from "@packride/shared-types";
import {
  createInitialDwellDetectorState,
  evaluateDwellSample,
} from "../services/refuel-detector.ts";
import {
  createRefuelRepository,
  parseDecimalInput,
} from "../services/refuel-repository.ts";
import { createPoisStore } from "../store/use-pois-store.ts";

const fuelPoi: PoiDTO = {
  id: "osm:node:fuel-99",
  category: "fuel",
  name: "Cepsa A-1",
  lat: 40.4168,
  lng: -3.7038,
  exit_s_m: 1000,
  detour_distance_m: 100,
  detour_duration_sec: 15,
  oneway_opposite: false,
  fuel_prices: null,
};

const restPoi: PoiDTO = {
  ...fuelPoi,
  id: "osm:node:rest-1",
  category: "rest_area",
  name: "Área Descanso",
};

describe("refuel-detector", () => {
  it("triggers stop_completed and refuel_prompt after 15 s dwell within 100 m at < 10 km/h for an accepted fuel stop", () => {
    const state = createInitialDwellDetectorState();
    const s1 = evaluateDwellSample(state, {
      lat: 40.4168,
      lng: -3.7038,
      speedKmh: 5,
      nowMs: 1_000,
      acceptedStopPoi: fuelPoi,
      knownPois: [restPoi, fuelPoi],
      isCopilot: false,
    });
    expect(s1.emitStopCompleted).toBe(false);
    expect(s1.emitRefuelPrompt).toBe(false);

    const s2 = evaluateDwellSample(s1.state, {
      lat: 40.4168,
      lng: -3.7038,
      speedKmh: 0,
      nowMs: 16_000,
      acceptedStopPoi: fuelPoi,
      knownPois: [restPoi, fuelPoi],
      isCopilot: false,
    });
    expect(s2.emitStopCompleted).toBe(true);
    expect(s2.emitRefuelPrompt).toBe(true);
    expect(s2.station?.id).toBe(fuelPoi.id);
  });

  it("emits refuel_prompt when dwelling <= 100 m near any known fuel station even if acceptedStopPoi is non-fuel", () => {
    // ~55 m north of 40.4168 (within 100 m radius)
    const s1 = evaluateDwellSample(createInitialDwellDetectorState(), {
      lat: 40.4173,
      lng: -3.7038,
      speedKmh: 0,
      nowMs: 1_000,
      acceptedStopPoi: restPoi,
      knownPois: [restPoi, fuelPoi],
      isCopilot: false,
    });
    const s2 = evaluateDwellSample(s1.state, {
      lat: 40.4173,
      lng: -3.7038,
      speedKmh: 0,
      nowMs: 20_000,
      acceptedStopPoi: restPoi,
      knownPois: [restPoi, fuelPoi],
      isCopilot: false,
    });
    expect(s2.emitStopCompleted).toBe(true);
    expect(s2.emitRefuelPrompt).toBe(true);
    expect(s2.station?.id).toBe(fuelPoi.id);
  });

  it("does not emit refuel_prompt when more than 100 m away from any fuel stop", () => {
    // ~133 m north of 40.4168 (> 100 m radius)
    const s1 = evaluateDwellSample(createInitialDwellDetectorState(), {
      lat: 40.418,
      lng: -3.7038,
      speedKmh: 0,
      nowMs: 1_000,
      acceptedStopPoi: fuelPoi,
      knownPois: [fuelPoi],
      isCopilot: false,
    });
    const s2 = evaluateDwellSample(s1.state, {
      lat: 40.418,
      lng: -3.7038,
      speedKmh: 0,
      nowMs: 20_000,
      acceptedStopPoi: fuelPoi,
      knownPois: [fuelPoi],
      isCopilot: false,
    });
    expect(s2.emitStopCompleted).toBe(false);
    expect(s2.emitRefuelPrompt).toBe(false);
    expect(s2.station).toBeNull();
  });

  it("never emits refuel_prompt for copilots", () => {
    const s1 = evaluateDwellSample(createInitialDwellDetectorState(), {
      lat: 40.4168,
      lng: -3.7038,
      speedKmh: 0,
      nowMs: 0,
      acceptedStopPoi: fuelPoi,
      knownPois: [fuelPoi],
      isCopilot: true,
    });
    const s2 = evaluateDwellSample(s1.state, {
      lat: 40.4168,
      lng: -3.7038,
      speedKmh: 0,
      nowMs: 20_000,
      acceptedStopPoi: fuelPoi,
      knownPois: [fuelPoi],
      isCopilot: true,
    });
    expect(s2.emitStopCompleted).toBe(true);
    expect(s2.emitRefuelPrompt).toBe(false);
  });
});

describe("refuel-repository and store persistence", () => {
  it("parses comma and dot decimals cleanly", () => {
    expect(parseDecimalInput("12,5")).toBe(12.5);
    expect(parseDecimalInput("19.40")).toBe(19.4);
    expect(parseDecimalInput("  ")).toBeNull();
    expect(parseDecimalInput("abc")).toBeNull();
  });

  it("persists local-first refuel logs and updates vehicle fuel % only when tank capacity AND consumption are known", async () => {
    const rows: unknown[][] = [];
    const repo = createRefuelRepository({
      runAsync: async (_sql, params) => {
        rows.push(params ?? []);
      },
      getAllAsync: async () => [],
    });

    const onUpdateVehicleFuel = vi.fn();
    const store = createPoisStore({
      prefs: {
        getPoiCategoryOverride: () => null,
        setPoiCategoryOverride: () => undefined,
      },
      refuelRepo: repo,
      onUpdateVehicleFuel,
      createId: () => "550e8400-e29b-41d4-a716-446655440000",
      now: () => Date.parse("2027-01-01T13:00:00.000Z"),
    });

    // Without avgConsumptionL100km, saves log without changing remainingRangeKm / fuel %
    const withoutConsumption = await store.getState().confirmRefuel({
      isFullTank: false,
      litersRaw: "8,0",
      tankCapacityL: 20,
      avgConsumptionL100km: null,
      currentFuelPct: 20,
    });
    expect(withoutConsumption.ok).toBe(true);
    expect(rows.length).toBe(1);
    expect(onUpdateVehicleFuel).not.toHaveBeenCalled();

    // With both tankCapacityL and avgConsumptionL100km, updates fuel %
    const res = await store.getState().confirmRefuel({
      isFullTank: false,
      litersRaw: "10,5",
      totalPriceRaw: "16,80",
      tankCapacityL: 20,
      avgConsumptionL100km: 4.8,
      currentFuelPct: 20,
    });

    expect(res.ok).toBe(true);
    expect(rows.length).toBe(2);
    expect(onUpdateVehicleFuel).toHaveBeenCalledWith(72.5);
    expect(store.getState().lastRefuelLog?.liters).toBe(10.5);
    expect(store.getState().lastRefuelLog?.total_price_eur).toBe(16.8);
  });

  it("saves log without vehicle_id and rejects invalid liters", async () => {
    const repo = createRefuelRepository({
      runAsync: async () => undefined,
      getAllAsync: async () => [],
    });
    const store = createPoisStore({
      prefs: {
        getPoiCategoryOverride: () => null,
        setPoiCategoryOverride: () => undefined,
      },
      refuelRepo: repo,
      createId: () => "550e8400-e29b-41d4-a716-446655440001",
    });

    const invalid = await store.getState().confirmRefuel({
      isFullTank: false,
      litersRaw: "0",
    });
    expect(invalid.ok).toBe(false);

    const validFull = await store.getState().confirmRefuel({
      isFullTank: true,
    });
    expect(validFull.ok).toBe(true);
    expect(store.getState().lastRefuelLog?.is_full_tank).toBe(true);
  });
});
