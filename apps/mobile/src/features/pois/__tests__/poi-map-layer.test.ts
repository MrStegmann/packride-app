import { describe, expect, it } from "vitest";
import type { PoiDTO, RouteWaypointDTO } from "@packride/shared-types";
import {
  POI_LAYER_VISUAL_STYLE,
  partitionPoisForMap,
} from "../components/poi-map-utils.ts";

const fuelA: PoiDTO = {
  id: "osm:node:fuel-a",
  category: "fuel",
  name: "Repsol A",
  lat: 40.4168,
  lng: -3.7038,
  exit_s_m: 1000,
  detour_distance_m: 100,
  detour_duration_sec: 15,
  oneway_opposite: false,
  fuel_prices: null,
};

const fuelB: PoiDTO = {
  ...fuelA,
  id: "osm:node:fuel-b",
  name: "Cepsa B",
  lat: 40.4268,
  lng: -3.7138,
};

const restPoi: PoiDTO = {
  ...fuelA,
  id: "osm:node:rest-1",
  category: "rest_area",
  name: "Área Descanso",
  lat: 40.42,
  lng: -3.705,
};

const waypointAtFuelA: RouteWaypointDTO = {
  id: "wp-1",
  order: 1,
  lat: 40.41685,
  lng: -3.70382,
  label: "Repsol A",
};

describe("partitionPoisForMap", () => {
  it("keeps all fuel POIs regular when no stop is added", () => {
    const result = partitionPoisForMap([fuelA, fuelB, restPoi], [], null);

    expect(result.otherPois).toEqual([restPoi]);
    expect(result.regularFuelPois).toEqual([fuelA, fuelB]);
    expect(result.activeFuelStopPois).toEqual([]);
    expect(result.matchedWaypointIds.size).toBe(0);
  });

  it("highlights a fuel POI matched by waypoint proximity even without category", () => {
    const result = partitionPoisForMap(
      [fuelA, fuelB, restPoi],
      [waypointAtFuelA],
      null,
    );

    expect(result.activeFuelStopPois).toEqual([fuelA]);
    expect(result.regularFuelPois).toEqual([fuelB]);
    expect(result.otherPois).toEqual([restPoi]);
    expect(result.matchedWaypointIds.has("wp-1")).toBe(true);
  });

  it("highlights a fuel POI matched by acceptedStopPoi id", () => {
    const result = partitionPoisForMap([fuelA, fuelB], [], fuelB);

    expect(result.activeFuelStopPois).toEqual([fuelB]);
    expect(result.regularFuelPois).toEqual([fuelA]);
  });

  it("retains accepted fuel stop even if absent from visible POIs list", () => {
    const result = partitionPoisForMap(
      [fuelB, restPoi],
      [waypointAtFuelA],
      fuelA,
    );

    expect(result.activeFuelStopPois).toEqual([fuelA]);
    expect(result.regularFuelPois).toEqual([fuelB]);
    expect(result.matchedWaypointIds.has("wp-1")).toBe(true);
  });

  it("ignores non-fuel acceptedStopPoi", () => {
    const result = partitionPoisForMap([fuelA, fuelB, restPoi], [], restPoi);

    expect(result.activeFuelStopPois).toEqual([]);
    expect(result.regularFuelPois).toEqual([fuelA, fuelB]);
    expect(result.otherPois).toEqual([restPoi]);
  });
});

describe("POI_LAYER_VISUAL_STYLE hierarchy", () => {
  it("matches FR-003 scale/opacity spec values for fuel vs other categories", () => {
    expect(POI_LAYER_VISUAL_STYLE.fuelScale).toBe(1.25);
    expect(POI_LAYER_VISUAL_STYLE.fuelOpacity).toBe(1.0);
    expect(POI_LAYER_VISUAL_STYLE.otherScale).toBe(0.85);
    expect(POI_LAYER_VISUAL_STYLE.otherOpacity).toBe(0.65);
  });

  it("makes highlighted fuel stops more prominent than default and reduced fuel markers", () => {
    const defaultFuelRadius =
      POI_LAYER_VISUAL_STYLE.fuelRadius * POI_LAYER_VISUAL_STYLE.fuelScale;
    const reducedFuelRadius =
      POI_LAYER_VISUAL_STYLE.fuelReducedRadius *
      POI_LAYER_VISUAL_STYLE.fuelReducedScale;

    expect(POI_LAYER_VISUAL_STYLE.fuelStopRadius).toBeGreaterThan(defaultFuelRadius);
    expect(defaultFuelRadius).toBeGreaterThan(reducedFuelRadius);

    expect(POI_LAYER_VISUAL_STYLE.fuelStopOpacity).toBe(1);
    expect(POI_LAYER_VISUAL_STYLE.fuelStopOpacity).toBeGreaterThanOrEqual(
      POI_LAYER_VISUAL_STYLE.fuelOpacity,
    );
    expect(POI_LAYER_VISUAL_STYLE.fuelOpacity).toBeGreaterThan(
      POI_LAYER_VISUAL_STYLE.fuelReducedOpacity,
    );
    expect(POI_LAYER_VISUAL_STYLE.fuelOpacity).toBeGreaterThan(
      POI_LAYER_VISUAL_STYLE.otherOpacity,
    );

    expect(POI_LAYER_VISUAL_STYLE.fuelStopHaloRadius).toBeGreaterThan(
      POI_LAYER_VISUAL_STYLE.fuelStopRadius,
    );
    expect(POI_LAYER_VISUAL_STYLE.fuelStopIconSize).toBeGreaterThan(
      POI_LAYER_VISUAL_STYLE.fuelIconSize,
    );
    expect(POI_LAYER_VISUAL_STYLE.fuelIconSize).toBeGreaterThan(
      POI_LAYER_VISUAL_STYLE.fuelReducedIconSize,
    );
  });
});
