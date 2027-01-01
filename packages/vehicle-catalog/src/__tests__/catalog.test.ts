import { describe, expect, it } from "vitest";
import { VehicleCatalogEntrySchema } from "@packride/shared-types";
import {
  VEHICLE_CATALOG,
  getCatalogEntryById,
  searchVehicleCatalog,
} from "../index.ts";

describe("VEHICLE_CATALOG integrity", () => {
  it("contains exactly 18 valid combustion motorcycles with zero electrico entries", () => {
    expect(VEHICLE_CATALOG).toHaveLength(18);

    const ids = new Set<string>();
    for (const entry of VEHICLE_CATALOG) {
      expect(() => VehicleCatalogEntrySchema.parse(entry)).not.toThrow();
      expect(entry.fuel_type).not.toBe("electrico");
      expect(ids.has(entry.id)).toBe(false);
      ids.add(entry.id);
    }
  });

  it("is sorted alphabetically by brand, then model_name", () => {
    const sorted = [...VEHICLE_CATALOG].sort((a, b) => {
      const brandCmp = a.brand.localeCompare(b.brand, "es", { sensitivity: "base" });
      if (brandCmp !== 0) {
        return brandCmp;
      }
      return a.model_name.localeCompare(b.model_name, "es", { sensitivity: "base" });
    });

    expect(VEHICLE_CATALOG.map((e) => e.id)).toEqual(sorted.map((e) => e.id));
  });
});

describe("searchVehicleCatalog", () => {
  it("returns a shallow copy of the full catalog for empty or whitespace queries", () => {
    const all = searchVehicleCatalog("   ");
    expect(all).toHaveLength(18);
    expect(all).not.toBe(VEHICLE_CATALOG);
  });

  it("matches case-insensitively and accent-insensitively by brand, model, and category", () => {
    expect(searchVehicleCatalog("tenere").map((e) => e.id)).toContain(
      "yamaha-tenere-700",
    );
    expect(searchVehicleCatalog("TÉNÉRÉ").map((e) => e.id)).toContain(
      "yamaha-tenere-700",
    );
    expect(searchVehicleCatalog("bmw")).toHaveLength(3);
    expect(searchVehicleCatalog("scooter").map((e) => e.id)).toEqual([
      "honda-forza-350",
      "yamaha-xmax-300",
    ]);
  });

  it("returns an empty array when no motorcycle matches", () => {
    expect(searchVehicleCatalog("nonexistent-bike-xyz")).toEqual([]);
  });
});

describe("getCatalogEntryById", () => {
  it("returns matching entry or null when not found", () => {
    const entry = getCatalogEntryById("yamaha-mt-07");
    expect(entry).not.toBeNull();
    expect(entry?.brand).toBe("Yamaha");
    expect(entry?.tank_capacity_l).toBe(14);
    expect(getCatalogEntryById("does-not-exist")).toBeNull();
  });
});
