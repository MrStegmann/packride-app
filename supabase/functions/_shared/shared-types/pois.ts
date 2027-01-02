import { z } from "zod";
import { IsoUtcTimestampSchema, UuidV4Schema } from "./conventions.ts";
import { PoiCategorySchema } from "./enums.ts";

/**
 * Official Spain fuel prices (€/L) from the Ministry snapshot.
 * Only populated for `category === "fuel"` inside Spain coverage.
 */
export const FuelPricesSchema = z.object({
  gasolina_95: z.number().positive().nullable(),
  gasolina_98: z.number().positive().nullable(),
  diesel: z.number().positive().nullable(),
  updated_at: IsoUtcTimestampSchema,
});
export type FuelPrices = z.infer<typeof FuelPricesSchema>;

/**
 * Static + enriched Point of Interest DTO shared across Edge Functions and mobile.
 */
export const PoiDTOSchema = z.object({
  id: z.string().min(1),
  category: PoiCategorySchema,
  name: z.string().min(1),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  exit_s_m: z.number().nonnegative().nullable(),
  detour_distance_m: z.number().nonnegative().nullable(),
  detour_duration_sec: z.number().nonnegative().nullable(),
  oneway_opposite: z.boolean(),
  oneway_tag: z.string().nullable().optional(),
  road_heading_deg: z.number().min(0).max(360).nullable().optional(),
  /** Road-route distance in meters from the user's GPS position (respecting heading). */
  route_distance_m: z.number().nonnegative().nullable().optional(),
  /** Road-route duration in seconds from the user's GPS position (respecting heading). */
  route_duration_sec: z.number().nonnegative().nullable().optional(),
  fuel_prices: FuelPricesSchema.nullable(),
});
export type PoiDTO = z.infer<typeof PoiDTOSchema>;

/**
 * Projection of a valid anti-detour POI candidate (or unified group of nearby POIs)
 * inside the Nearest Stops widget.
 */
export const NearestStopCandidateDTOSchema = z.object({
  poi: PoiDTOSchema,
  combined_categories: z.array(PoiCategorySchema).min(1),
  distance_to_exit_m: z.number().nonnegative(),
  formatted_distance: z.string().min(1),
  exceeds_remaining_range: z.boolean(),
});
export type NearestStopCandidateDTO = z.infer<
  typeof NearestStopCandidateDTOSchema
>;

export const PoiProxySourceCacheSchema = z.enum([
  "hit",
  "miss",
  "stale_fallback",
]);
export type PoiProxySourceCache = z.infer<typeof PoiProxySourceCacheSchema>;

export const PoiProxyPricesStatusSchema = z.enum([
  "ok",
  "stale_fallback",
  "out_of_coverage",
  "not_requested",
]);
export type PoiProxyPricesStatus = z.infer<typeof PoiProxyPricesStatusSchema>;

/**
 * Response contract for `GET /functions/v1/pois-proxy`.
 */
export const PoiProxyResponseDTOSchema = z.object({
  pois: z.array(PoiDTOSchema),
  source_cache: PoiProxySourceCacheSchema,
  prices_status: PoiProxyPricesStatusSchema,
  cell_key: z.string().min(1),
  fetched_at: IsoUtcTimestampSchema,
});
export type PoiProxyResponseDTO = z.infer<typeof PoiProxyResponseDTOSchema>;

/**
 * Local-first refuel log entry stored in SQLite (`refuel_logs`).
 */
export const RefuelLogLocalSchema = z.object({
  id: UuidV4Schema,
  vehicle_id: UuidV4Schema.nullable(),
  group_id: UuidV4Schema.nullable(),
  is_full_tank: z.boolean(),
  liters: z.number().positive().nullable(),
  total_price_eur: z.number().nonnegative().nullable(),
  station_poi_id: z.string().min(1).nullable(),
  station_name: z.string().min(1).nullable(),
  created_at: IsoUtcTimestampSchema,
});
export type RefuelLogLocal = z.infer<typeof RefuelLogLocalSchema>;
