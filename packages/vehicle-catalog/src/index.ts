export const VEHICLE_CATALOG_PACKAGE = "@packride/vehicle-catalog" as const;

export {
  VEHICLE_CATALOG,
  searchVehicleCatalog,
  getCatalogEntryById,
} from "./catalog-data.ts";

export {
  calculateInitialRangeKm,
  calculateEstimatedRangeKm,
  type RangeVehicleInput,
} from "./range.ts";
