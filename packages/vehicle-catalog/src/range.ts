import type { VehicleProfileDTO } from "@packride/shared-types";

export type RangeVehicleInput = Pick<
  VehicleProfileDTO,
  "tank_capacity_l" | "avg_consumption_l_100km" | "initial_fuel_pct"
>;

function roundToTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Computes the deterministic initial autonomy (km) from tank capacity,
 * starting fuel percentage, and average consumption.
 * Returns `0` for empty tanks or invalid non-positive/non-finite inputs.
 */
export function calculateInitialRangeKm(vehicle: RangeVehicleInput): number {
  const { tank_capacity_l, avg_consumption_l_100km, initial_fuel_pct } = vehicle;

  if (
    !Number.isFinite(tank_capacity_l) ||
    !Number.isFinite(avg_consumption_l_100km) ||
    !Number.isFinite(initial_fuel_pct) ||
    tank_capacity_l <= 0 ||
    avg_consumption_l_100km <= 0 ||
    initial_fuel_pct <= 0
  ) {
    return 0;
  }

  const clampedFuelPct = Math.min(100, initial_fuel_pct);
  const availableLiters = tank_capacity_l * (clampedFuelPct / 100);
  const rawRangeKm = (availableLiters / avg_consumption_l_100km) * 100;
  return Math.max(0, roundToTenth(rawRangeKm));
}

/**
 * Computes the deterministic remaining autonomy (km) for the current active trip.
 * Returns `null` when no vehicle is configured (`vehicle === null`).
 * Clamps negative/non-finite distance to `0` and lower-bounds result to `0`.
 */
export function calculateEstimatedRangeKm(
  vehicle: RangeVehicleInput | null,
  distanceRiddenKm: number,
): number | null {
  if (vehicle === null) {
    return null;
  }

  const initialRangeKm = calculateInitialRangeKm(vehicle);
  const safeDistanceKm =
    Number.isFinite(distanceRiddenKm) && distanceRiddenKm > 0 ? distanceRiddenKm : 0;

  return Math.max(0, roundToTenth(initialRangeKm - safeDistanceKm));
}
