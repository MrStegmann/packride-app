export const GEO_CORE_PACKAGE = "@packride/geo-core" as const;

export {
  encodePolyline6,
  decodePolyline6,
  type LatLng,
} from "./polyline.ts";

export {
  computeCorridorBounds,
  type CorridorBounds,
} from "./corridor.ts";
