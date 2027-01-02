import { z } from "zod";
import { IsoUtcTimestampSchema, UuidV4Schema } from "./conventions.ts";
import { PoiCategorySchema, TripStatusSchema } from "./enums.ts";

/**
 * Shared Zod schemas & DTOs for FEAT-004 (`004-route-planning-proxies`).
 * Source of truth: specs/004-route-planning-proxies/data-model.md & contracts/edge-functions.md
 */

export const ExclusionKeySchema = z.enum([
  "avoid_tolls",
  "avoid_highways",
]);
export type ExclusionKey = z.infer<typeof ExclusionKeySchema>;

export const RoutingProviderSchema = z.enum(["valhalla", "osrm"]);
export type RoutingProvider = z.infer<typeof RoutingProviderSchema>;

export const RoutingModeSchema = z.enum(["planning", "detour_check"]);
export type RoutingMode = z.infer<typeof RoutingModeSchema>;

/** `public.group_routes.options` — all exclusions default to `false`. */
export const DEFAULT_ROUTE_OPTIONS = {
  avoid_tolls: false,
  avoid_highways: false,
} as const;

export const RouteOptionsSchema = z.object({
  avoid_tolls: z.boolean().default(false),
  avoid_highways: z.boolean().default(false),
});
export type RouteOptions = z.infer<typeof RouteOptionsSchema>;

/** `public.group_routes.origin` / `public.group_routes.destination` */
export const RoutePointSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  label: z.string().trim().min(1).max(160),
});
export type RoutePoint = z.infer<typeof RoutePointSchema>;

/** `public.group_routes.waypoints` element */
export const RouteWaypointDTOSchema = z.object({
  id: z.string().trim().min(1),
  order: z.number().int().min(1),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  label: z.string().trim().min(1).max(160),
  category: PoiCategorySchema.optional(),
  exit_s_m: z.number().finite().min(0).optional(),
});
export type RouteWaypointDTO = z.infer<typeof RouteWaypointDTOSchema>;

/** `public.group_routes` row DTO */
export const GroupRouteDTOSchema = z.object({
  id: UuidV4Schema,
  group_id: UuidV4Schema,
  status: TripStatusSchema,
  options: RouteOptionsSchema.default(DEFAULT_ROUTE_OPTIONS),
  origin: RoutePointSchema,
  destination: RoutePointSchema,
  waypoints: z.array(RouteWaypointDTOSchema).default([]),
  polyline: z.string().min(1),
  distance_m: z.number().int().min(0),
  eta_sec: z.number().int().min(0),
  degraded: z.boolean().default(false),
  unapplied_exclusions: z.array(ExclusionKeySchema).default([]),
  provider: RoutingProviderSchema.default("valhalla"),
  updated_by: UuidV4Schema,
  created_at: IsoUtcTimestampSchema,
  updated_at: IsoUtcTimestampSchema,
});
export type GroupRouteDTO = z.infer<typeof GroupRouteDTOSchema>;

/** `POST /functions/v1/routing-proxy` request body */
export const RoutingProxyRequestSchema = z.object({
  origin: RoutePointSchema,
  destination: RoutePointSchema,
  waypoints: z.array(RoutePointSchema).max(20).optional(),
  options: RouteOptionsSchema.optional(),
  mode: RoutingModeSchema.default("planning"),
  origin_heading_deg: z.number().finite().min(0).max(360).optional(),
});
export type RoutingProxyRequest = z.infer<typeof RoutingProxyRequestSchema>;

/** `POST /functions/v1/routing-proxy` response body */
export const RoutingProxyResponseSchema = z.object({
  polyline: z.string().min(1),
  distance_m: z.number().int().min(0),
  eta_sec: z.number().int().min(0),
  provider: RoutingProviderSchema,
  degraded: z.boolean(),
  unapplied_exclusions: z.array(ExclusionKeySchema),
  cache_hit: z.boolean(),
});
export type RoutingProxyResponse = z.infer<typeof RoutingProxyResponseSchema>;

/** Target coordinate for batched road-distance matrix queries. */
export const RoutingMatrixTargetSchema = z.object({
  id: z.string().trim().min(1).max(160),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
});
export type RoutingMatrixTarget = z.infer<typeof RoutingMatrixTargetSchema>;

/** `POST /functions/v1/routing-proxy` batched 1-to-N road-distance request body. */
export const RoutingMatrixRequestSchema = z.object({
  origin: z.object({
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
    label: z.string().trim().min(1).max(160).optional(),
  }),
  origin_heading_deg: z.number().finite().min(0).max(360).optional(),
  targets: z.array(RoutingMatrixTargetSchema).min(1).max(25),
  options: RouteOptionsSchema.optional(),
});
export type RoutingMatrixRequest = z.infer<typeof RoutingMatrixRequestSchema>;

export const RoutingMatrixResultItemSchema = z.object({
  id: z.string().min(1),
  distance_m: z.number().int().nonnegative().nullable(),
  duration_sec: z.number().int().nonnegative().nullable(),
});
export type RoutingMatrixResultItem = z.infer<typeof RoutingMatrixResultItemSchema>;

/** `POST /functions/v1/routing-proxy` batched 1-to-N road-distance response body. */
export const RoutingMatrixResponseSchema = z.object({
  results: z.array(RoutingMatrixResultItemSchema),
  provider: RoutingProviderSchema,
  degraded: z.boolean(),
  cache_hit: z.boolean(),
});
export type RoutingMatrixResponse = z.infer<typeof RoutingMatrixResponseSchema>;

/** `GET /functions/v1/geocoding-proxy` query parameters */
export const GeocodingProxyQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(120),
    lat: z.number().finite().min(-90).max(90).optional(),
    lng: z.number().finite().min(-180).max(180).optional(),
    limit: z.number().int().min(1).max(10).default(5),
  })
  .superRefine((data, ctx) => {
    const hasLat = data.lat !== undefined;
    const hasLng = data.lng !== undefined;
    if (hasLat !== hasLng) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "lat and lng must both be provided together.",
        path: [hasLat ? "lng" : "lat"],
      });
    }
  });
export type GeocodingProxyQuery = z.infer<typeof GeocodingProxyQuerySchema>;

export const GeocodingSuggestionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  city: z.string().optional(),
  region: z.string().optional(),
  country: z.string().optional(),
});
export type GeocodingSuggestion = z.infer<typeof GeocodingSuggestionSchema>;

/** `GET /functions/v1/geocoding-proxy` response body */
export const GeocodingProxyResponseSchema = z.object({
  results: z.array(GeocodingSuggestionSchema),
  cache_hit: z.boolean(),
});
export type GeocodingProxyResponse = z.infer<typeof GeocodingProxyResponseSchema>;
