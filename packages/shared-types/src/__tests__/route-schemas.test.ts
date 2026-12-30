import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROUTE_OPTIONS,
  ERROR_HTTP_STATUS,
  ErrorCodeSchema,
  GeocodingProxyQuerySchema,
  GeocodingProxyResponseSchema,
  GroupRouteDTOSchema,
  RouteOptionsSchema,
  RoutePointSchema,
  RoutingProxyRequestSchema,
  RoutingProxyResponseSchema,
} from "../index.ts";

const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";
const UUID_3 = "33333333-3333-4333-8333-333333333333";

describe("route and proxy Zod schemas", () => {
  it("registers RATE_LIMITED with HTTP 429", () => {
    expect(ERROR_HTTP_STATUS.RATE_LIMITED).toBe(429);
    expect(ErrorCodeSchema.parse("RATE_LIMITED")).toBe("RATE_LIMITED");
  });

  it("defaults all route exclusions to false", () => {
    expect(RouteOptionsSchema.parse({})).toEqual({
      avoid_tolls: false,
      avoid_highways: false,
      avoid_expressways: false,
    });
    expect(DEFAULT_ROUTE_OPTIONS).toEqual({
      avoid_tolls: false,
      avoid_highways: false,
      avoid_expressways: false,
    });
  });

  it("validates RoutePoint coordinates and label", () => {
    expect(
      RoutePointSchema.parse({ lat: 36.5417, lng: -4.6247, label: "  Fuengirola  " }),
    ).toEqual({ lat: 36.5417, lng: -4.6247, label: "Fuengirola" });

    expect(RoutePointSchema.safeParse({ lat: 91, lng: 0, label: "Bad" }).success).toBe(false);
    expect(RoutePointSchema.safeParse({ lat: 0, lng: -181, label: "Bad" }).success).toBe(false);
    expect(RoutePointSchema.safeParse({ lat: 36, lng: -4, label: "   " }).success).toBe(false);
  });

  it("validates RoutingProxyRequestSchema and caps waypoints at 20", () => {
    const base = {
      origin: { lat: 36.5417, lng: -4.6247, label: "Fuengirola" },
      destination: { lat: 36.7213, lng: -4.4214, label: "Málaga" },
    };

    const parsed = RoutingProxyRequestSchema.parse(base);
    expect(parsed.mode).toBe("planning");

    const tooManyWaypoints = Array.from({ length: 21 }, (_, idx) => ({
      lat: 36.55 + idx * 0.001,
      lng: -4.5,
      label: `Stop ${idx + 1}`,
    }));
    expect(
      RoutingProxyRequestSchema.safeParse({ ...base, waypoints: tooManyWaypoints }).success,
    ).toBe(false);
  });

  it("validates RoutingProxyResponseSchema including degraded fallback", () => {
    const ok = RoutingProxyResponseSchema.parse({
      polyline: "encoded_poly",
      distance_m: 34100,
      eta_sec: 2050,
      provider: "osrm",
      degraded: true,
      unapplied_exclusions: ["avoid_expressways"],
      cache_hit: false,
    });
    expect(ok.provider).toBe("osrm");
    expect(ok.unapplied_exclusions).toEqual(["avoid_expressways"]);
  });

  it("validates GeocodingProxyQuerySchema rules", () => {
    expect(GeocodingProxyQuerySchema.parse({ q: "  Málaga  " })).toEqual({
      q: "Málaga",
      limit: 5,
    });

    expect(GeocodingProxyQuerySchema.safeParse({ q: "   " }).success).toBe(false);
    expect(GeocodingProxyQuerySchema.safeParse({ q: "Málaga", limit: 11 }).success).toBe(false);
    expect(GeocodingProxyQuerySchema.safeParse({ q: "Málaga", limit: 0 }).success).toBe(false);
    expect(GeocodingProxyQuerySchema.safeParse({ q: "Málaga", lat: 36.7 }).success).toBe(false);
    expect(GeocodingProxyQuerySchema.safeParse({ q: "Málaga", lng: -4.4 }).success).toBe(false);
    expect(
      GeocodingProxyQuerySchema.safeParse({ q: "Málaga", lat: 36.7, lng: -4.4, limit: 10 })
        .success,
    ).toBe(true);
  });

  it("validates GeocodingProxyResponseSchema and GroupRouteDTOSchema", () => {
    const geo = GeocodingProxyResponseSchema.parse({
      results: [
        {
          id: "photon:node:123",
          label: "Málaga, España",
          lat: 36.7213,
          lng: -4.4214,
          city: "Málaga",
        },
      ],
      cache_hit: true,
    });
    expect(geo.results).toHaveLength(1);

    const route = GroupRouteDTOSchema.parse({
      id: UUID_1,
      group_id: UUID_2,
      status: "planning",
      origin: { lat: 36.5417, lng: -4.6247, label: "Fuengirola" },
      destination: { lat: 36.7213, lng: -4.4214, label: "Málaga" },
      polyline: "abc123",
      distance_m: 32400,
      eta_sec: 1920,
      updated_by: UUID_3,
      created_at: "2026-12-30T10:00:00Z",
      updated_at: "2026-12-30T10:00:00Z",
    });
    expect(route.options.avoid_tolls).toBe(false);
    expect(route.degraded).toBe(false);
    expect(route.provider).toBe("valhalla");
  });
});
