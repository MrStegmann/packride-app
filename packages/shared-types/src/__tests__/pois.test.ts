import { describe, expect, it } from "vitest";
import {
  FuelPricesSchema,
  NearestStopCandidateDTOSchema,
  PoiDTOSchema,
  PoiProxyPricesStatusSchema,
  PoiProxyResponseDTOSchema,
  RefuelLogLocalSchema,
} from "../index.ts";

describe("POI shared-types contracts", () => {
  const validFuelPrices = {
    gasolina_95: 1.549,
    gasolina_98: 1.699,
    diesel: 1.489,
    updated_at: "2027-01-01T12:00:00.000Z",
  };

  const validPoi = {
    id: "osm:node:1049281",
    category: "fuel" as const,
    name: "Estación Repsol A-1 km 42",
    lat: 40.71234,
    lng: -3.59123,
    exit_s_m: 42150,
    detour_distance_m: 320,
    detour_duration_sec: 45,
    oneway_opposite: false,
    fuel_prices: validFuelPrices,
  };

  it("validates FuelPrices with nullable fuel entries", () => {
    expect(FuelPricesSchema.parse(validFuelPrices)).toEqual(validFuelPrices);
    expect(
      FuelPricesSchema.parse({
        gasolina_95: 1.52,
        gasolina_98: null,
        diesel: null,
        updated_at: "2027-01-01T12:00:00.000Z",
      }),
    ).toBeDefined();
  });

  it("rejects negative or zero fuel prices", () => {
    expect(
      FuelPricesSchema.safeParse({
        ...validFuelPrices,
        gasolina_95: 0,
      }).success,
    ).toBe(false);
    expect(
      FuelPricesSchema.safeParse({
        ...validFuelPrices,
        diesel: -1.1,
      }).success,
    ).toBe(false);
  });

  it("validates PoiDTO and rejects invalid coords or category", () => {
    expect(PoiDTOSchema.parse(validPoi)).toEqual(validPoi);
    expect(
      PoiDTOSchema.safeParse({ ...validPoi, lat: 95 }).success,
    ).toBe(false);
    expect(
      PoiDTOSchema.safeParse({ ...validPoi, lng: -190 }).success,
    ).toBe(false);
    expect(
      PoiDTOSchema.safeParse({ ...validPoi, category: "parking" }).success,
    ).toBe(false);
  });

  it("validates NearestStopCandidateDTO with combined_categories and exceeds_remaining_range", () => {
    const candidate = {
      poi: validPoi,
      combined_categories: ["fuel" as const, "rest_area" as const],
      distance_to_exit_m: 650,
      formatted_distance: "650 m",
      exceeds_remaining_range: false,
    };
    expect(NearestStopCandidateDTOSchema.parse(candidate)).toEqual(candidate);
    expect(
      NearestStopCandidateDTOSchema.safeParse({
        ...candidate,
        combined_categories: [],
      }).success,
    ).toBe(false);
    expect(
      NearestStopCandidateDTOSchema.safeParse({
        ...candidate,
        exceeds_remaining_range: "yes",
      }).success,
    ).toBe(false);
  });

  it("aligns PoiProxyPricesStatusSchema with contract values", () => {
    expect(PoiProxyPricesStatusSchema.options).toEqual([
      "ok",
      "stale_fallback",
      "out_of_coverage",
      "not_requested",
    ]);
    expect(PoiProxyPricesStatusSchema.safeParse("unavailable").success).toBe(
      false,
    );
  });

  it("validates PoiProxyResponseDTO", () => {
    const response = {
      pois: [validPoi],
      source_cache: "hit" as const,
      prices_status: "ok" as const,
      cell_key: "40.7_-3.6",
      fetched_at: "2027-01-01T12:50:00.000Z",
    };
    expect(PoiProxyResponseDTOSchema.parse(response)).toEqual(response);
  });

  it("validates RefuelLogLocal", () => {
    const log = {
      id: "550e8400-e29b-41d4-a716-446655440000",
      vehicle_id: null,
      group_id: null,
      is_full_tank: false,
      liters: 12.5,
      total_price_eur: 19.36,
      station_poi_id: validPoi.id,
      station_name: validPoi.name,
      created_at: "2027-01-01T13:00:00.000Z",
    };
    expect(RefuelLogLocalSchema.parse(log)).toEqual(log);
    expect(
      RefuelLogLocalSchema.safeParse({ ...log, liters: -2 }).success,
    ).toBe(false);
    expect(
      RefuelLogLocalSchema.safeParse({ ...log, total_price_eur: -1 }).success,
    ).toBe(false);
  });
});
