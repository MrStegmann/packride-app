import { describe, expect, it } from "vitest";
import {
  calculateEstimatedRangeKm,
  calculateInitialRangeKm,
} from "../index.ts";

describe("calculateInitialRangeKm", () => {
  it("computes deterministic range rounded to 0.1 km", () => {
    expect(
      calculateInitialRangeKm({
        tank_capacity_l: 15,
        avg_consumption_l_100km: 5,
        initial_fuel_pct: 100,
      }),
    ).toBe(300);

    expect(
      calculateInitialRangeKm({
        tank_capacity_l: 14,
        avg_consumption_l_100km: 4.2,
        initial_fuel_pct: 80,
      }),
    ).toBe(266.7);
  });

  it("returns 0 for empty tank or invalid inputs", () => {
    expect(
      calculateInitialRangeKm({
        tank_capacity_l: 15,
        avg_consumption_l_100km: 5,
        initial_fuel_pct: 0,
      }),
    ).toBe(0);

    expect(
      calculateInitialRangeKm({
        tank_capacity_l: 0,
        avg_consumption_l_100km: 5,
        initial_fuel_pct: 100,
      }),
    ).toBe(0);

    expect(
      calculateInitialRangeKm({
        tank_capacity_l: 15,
        avg_consumption_l_100km: -1,
        initial_fuel_pct: 100,
      }),
    ).toBe(0);

    expect(
      calculateInitialRangeKm({
        tank_capacity_l: Number.NaN,
        avg_consumption_l_100km: 5,
        initial_fuel_pct: 100,
      }),
    ).toBe(0);
  });
});

describe("calculateEstimatedRangeKm", () => {
  const sampleVehicle = {
    tank_capacity_l: 15,
    avg_consumption_l_100km: 5,
    initial_fuel_pct: 100,
  };

  it("returns null when no vehicle is configured", () => {
    expect(calculateEstimatedRangeKm(null, 50)).toBeNull();
  });

  it("subtracts active trip ridden distance and clamps to 0", () => {
    expect(calculateEstimatedRangeKm(sampleVehicle, 0)).toBe(300);
    expect(calculateEstimatedRangeKm(sampleVehicle, 100)).toBe(200);
    expect(calculateEstimatedRangeKm(sampleVehicle, 300)).toBe(0);
    expect(calculateEstimatedRangeKm(sampleVehicle, 350)).toBe(0);
  });

  it("treats negative and non-finite distances as 0", () => {
    expect(calculateEstimatedRangeKm(sampleVehicle, -25)).toBe(300);
    expect(calculateEstimatedRangeKm(sampleVehicle, Number.NaN)).toBe(300);
    expect(calculateEstimatedRangeKm(sampleVehicle, Number.POSITIVE_INFINITY)).toBe(
      300,
    );
  });

  it("handles partial starting fuel percentage deterministically", () => {
    expect(
      calculateEstimatedRangeKm(
        { ...sampleVehicle, initial_fuel_pct: 50 },
        25,
      ),
    ).toBe(125);
  });
});
