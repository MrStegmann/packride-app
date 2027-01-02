import { describe, expect, it, vi } from "vitest";
import type { PoiDTO } from "@packride/shared-types";
import { createPoisStore } from "../store/use-pois-store.ts";

function makePoi(overrides: Partial<PoiDTO> & { id: string }): PoiDTO {
  return {
    category: "fuel",
    name: `POI ${overrides.id}`,
    lat: 40.4168,
    lng: -3.7038,
    exit_s_m: 1000,
    detour_distance_m: 200,
    detour_duration_sec: 30,
    oneway_opposite: false,
    fuel_prices: null,
    ...overrides,
  };
}

describe("nearest stops integration (anti-detour, unification, next_fuel, voice parity)", () => {
  it("filters anti-detour, excludes lodging/tourism, unifies <= 250 m, and evicts after +30 m", () => {
    const store = createPoisStore();
    store.getState().initializeForGroup("group-1", [
      "fuel",
      "restaurant",
      "rest_area",
      "lodging",
      "tourism",
    ]);
    store.getState().setPois([
      makePoi({ id: "opp", oneway_opposite: true, exit_s_m: 300 }),
      makePoi({ id: "detour-d", detour_distance_m: 1800, exit_s_m: 400 }),
      makePoi({ id: "detour-t", detour_duration_sec: 240, exit_s_m: 500 }),
      makePoi({ id: "hotel", category: "lodging", exit_s_m: 600 }),
      makePoi({ id: "castle", category: "tourism", exit_s_m: 620 }),
      makePoi({
        id: "fuel-1",
        category: "fuel",
        lat: 40.4168,
        lng: -3.7038,
        exit_s_m: 1000,
      }),
      makePoi({
        id: "rest-near-fuel",
        category: "rest_area",
        lat: 40.4175,
        lng: -3.7038,
        exit_s_m: 1050,
      }),
      makePoi({
        id: "restaurant-far",
        category: "restaurant",
        lat: 40.44,
        lng: -3.7,
        exit_s_m: 3500,
      }),
      makePoi({
        id: "fuel-2",
        category: "fuel",
        lat: 40.48,
        lng: -3.7,
        exit_s_m: 8000,
      }),
    ]);

    const s0 = store.getState().getNearestStops(6);
    expect(s0.fuel?.poi.id).toBe("fuel-1");
    expect(s0.fuel?.combined_categories).toEqual(["fuel", "rest_area"]);
    expect(s0.restaurant?.poi.id).toBe("restaurant-far");
    expect(s0.rest_area).toBeNull();
    // fuel-1 is 1.0 km <= 5.0 km -> next_fuel is visible with absolute 8.0 km & amber warning (> 6 km)
    expect(s0.next_fuel?.poi.id).toBe("fuel-2");
    expect(s0.next_fuel?.distance_to_exit_m).toBe(8000);
    expect(s0.next_fuel?.formatted_distance).toBe("8.0 km");
    expect(s0.next_fuel?.exceeds_remaining_range).toBe(true);
    expect(s0.fuel?.exceeds_remaining_range).toBe(false);

    // Advance past exit_s_m + 30 -> fuel-1 and rest-near-fuel evicted
    store.getState().setUserProgressM(1100);
    const s1 = store.getState().getNearestStops(20);
    expect(s1.fuel?.poi.id).toBe("fuel-2");
    expect(s1.next_fuel).toBeNull();
  });

  it("maintains next_fuel hysteresis across setUserProgressM updates", () => {
    const store = createPoisStore();
    store.getState().initializeForGroup("group-hyst", ["fuel"]);
    store.getState().setPois([
      makePoi({ id: "f1", lat: 40.41, lng: -3.7, exit_s_m: 10000 }),
      makePoi({ id: "f2", lat: 40.48, lng: -3.7, exit_s_m: 15000 }),
    ]);

    // At progress 0 -> f1 is 10 km away -> hidden & not pre-warmed
    expect(store.getState().getNearestStops().next_fuel).toBeNull();
    expect(store.getState().shouldPrewarmNextFuel()).toBe(false);

    // Move to 4500 -> f1 is 5500 m away -> pre-warm true, still hidden
    store.getState().setUserProgressM(4500);
    expect(store.getState().shouldPrewarmNextFuel()).toBe(true);
    expect(store.getState().wasNextFuelVisible).toBe(false);
    expect(store.getState().getNearestStops().next_fuel).toBeNull();

    // Move to 5000 -> f1 is 5000 m away -> next_fuel becomes visible
    store.getState().setUserProgressM(5000);
    expect(store.getState().wasNextFuelVisible).toBe(true);
    expect(store.getState().getNearestStops().next_fuel?.poi.id).toBe("f2");

    // Back off slightly to 4750 -> f1 is 5250 m away -> hysteresis keeps next_fuel visible
    store.getState().setUserProgressM(4750);
    expect(store.getState().wasNextFuelVisible).toBe(true);
    expect(store.getState().getNearestStops().next_fuel?.poi.id).toBe("f2");

    // Back off further to 4250 -> f1 is 5750 m away (> 5500) -> hides
    store.getState().setUserProgressM(4250);
    expect(store.getState().wasNextFuelVisible).toBe(false);
    expect(store.getState().getNearestStops().next_fuel).toBeNull();
  });

  it("supports 1:1 offline voice parity for all 4 nearest-stop buttons", async () => {
    const onProposeStop = vi.fn(async () => undefined);
    const store = createPoisStore({ onProposeStop });
    store.getState().initializeForGroup("group-voice", [
      "fuel",
      "restaurant",
      "rest_area",
    ]);
    const f1 = makePoi({ id: "f1", lat: 40.41, lng: -3.7, exit_s_m: 1000 });
    const f2 = makePoi({ id: "f2", lat: 40.45, lng: -3.7, exit_s_m: 6000 });
    const r1 = makePoi({
      id: "r1",
      category: "restaurant",
      lat: 40.43,
      lng: -3.7,
      exit_s_m: 3000,
    });
    const a1 = makePoi({
      id: "a1",
      category: "rest_area",
      lat: 40.47,
      lng: -3.7,
      exit_s_m: 8000,
    });
    store.getState().setPois([f1, f2, r1, a1]);

    expect(await store.getState().handleNearestStopVoice("Gasolinera")).toBe(true);
    expect(onProposeStop).toHaveBeenLastCalledWith(f1);

    expect(
      await store.getState().handleNearestStopVoice("Siguiente gasolinera"),
    ).toBe(true);
    expect(onProposeStop).toHaveBeenLastCalledWith(f2);

    expect(await store.getState().handleNearestStopVoice("Restaurante")).toBe(true);
    expect(onProposeStop).toHaveBeenLastCalledWith(r1);

    expect(
      await store.getState().handleNearestStopVoice("Área de descanso"),
    ).toBe(true);
    expect(onProposeStop).toHaveBeenLastCalledWith(a1);

    expect(await store.getState().handleNearestStopVoice("música")).toBe(false);
  });
});
