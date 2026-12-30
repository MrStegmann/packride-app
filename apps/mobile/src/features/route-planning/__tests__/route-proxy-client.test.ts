import { describe, expect, it, vi } from "vitest";

vi.mock("../../auth/services/supabase-client.ts", () => ({
  getSupabaseClient: () => ({}),
}));

import { createRouteProxyClient } from "../services/route-proxy-client.ts";

describe("route-proxy-client", () => {
  it("validates routing response with Zod and sends JWT", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({
          polyline: "encoded_poly6",
          distance_m: 32400,
          eta_sec: 1920,
          provider: "valhalla",
          degraded: false,
          unapplied_exclusions: [],
          cache_hit: true,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const client = createRouteProxyClient({
      getFunctionsBaseUrl: () => "https://example.supabase.co/functions/v1",
      getAccessToken: async () => "test-jwt",
      fetchImpl,
    });

    const result = await client.calculateRoute({
      origin: { lat: 36.5417, lng: -4.6247, label: "Fuengirola" },
      destination: { lat: 36.7213, lng: -4.4214, label: "Málaga" },
      mode: "planning",
    });

    expect(result.cache_hit).toBe(true);
    expect(result.provider).toBe("valhalla");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl).toBe("https://example.supabase.co/functions/v1/routing-proxy");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-jwt");
  });

  it("maps 422, 429, 502, and 504 normalized errors to RouteProxyError", async () => {
    const cases: Array<[number, string]> = [
      [422, "VALIDATION_ERROR"],
      [429, "RATE_LIMITED"],
      [502, "UPSTREAM_ROUTING_ERROR"],
      [504, "UPSTREAM_TIMEOUT"],
    ];

    for (const [status, code] of cases) {
      const fetchImpl = vi.fn(async () =>
        new Response(
          JSON.stringify({
            error: { code, message: `Error ${code}`, details: {} },
          }),
          { status, headers: { "Content-Type": "application/json" } },
        ),
      );

      const client = createRouteProxyClient({
        getFunctionsBaseUrl: () => "https://example.supabase.co/functions/v1",
        getAccessToken: async () => "test-jwt",
        fetchImpl,
      });

      await expect(client.searchPlaces({ q: "Málaga" })).rejects.toMatchObject({
        name: "RouteProxyError",
        code,
        status,
      });
    }
  });

  it("rejects with UNAUTHORIZED when access token is missing", async () => {
    const client = createRouteProxyClient({
      getFunctionsBaseUrl: () => "https://example.supabase.co/functions/v1",
      getAccessToken: async () => null,
      fetchImpl: vi.fn(),
    });

    await expect(client.searchPlaces({ q: "Málaga" })).rejects.toMatchObject({
      name: "RouteProxyError",
      code: "UNAUTHORIZED",
      status: 401,
    });
    await expect(
      client.calculateRoute({
        origin: { lat: 36.5417, lng: -4.6247, label: "Fuengirola" },
        destination: { lat: 36.7213, lng: -4.4214, label: "Málaga" },
        mode: "planning",
      }),
    ).rejects.toMatchObject({
      name: "RouteProxyError",
      code: "UNAUTHORIZED",
      status: 401,
    });
  });

  it("sends optional lat, lng, and limit query params and parses valid geocoding response", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({
          results: [
            {
              id: "photon:node:123",
              label: "Málaga, Andalucía, España",
              lat: 36.7213,
              lng: -4.4214,
              city: "Málaga",
              region: "Andalucía",
              country: "España",
            },
          ],
          cache_hit: false,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const client = createRouteProxyClient({
      getFunctionsBaseUrl: () => "https://example.supabase.co/functions/v1/",
      getAccessToken: async () => "test-jwt",
      fetchImpl,
    });

    const res = await client.searchPlaces({
      q: "Málaga",
      lat: 36.5417,
      lng: -4.6247,
      limit: 5,
    });

    expect(res.results).toHaveLength(1);
    expect(res.cache_hit).toBe(false);
    const [calledUrl] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const parsedUrl = new URL(calledUrl);
    expect(parsedUrl.pathname).toBe("/functions/v1/geocoding-proxy");
    expect(parsedUrl.searchParams.get("q")).toBe("Málaga");
    expect(parsedUrl.searchParams.get("lat")).toBe("36.5417");
    expect(parsedUrl.searchParams.get("lng")).toBe("-4.6247");
    expect(parsedUrl.searchParams.get("limit")).toBe("5");
  });

  it("falls back to UPSTREAM_ROUTING_ERROR for non-JSON and malformed error responses", async () => {
    const nonJsonFetch = vi.fn(async () => new Response("Bad Gateway", { status: 502 }));
    const malformedJsonFetch = vi.fn(async () =>
      new Response(JSON.stringify({ unexpected: true }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const nonJsonClient = createRouteProxyClient({
      getFunctionsBaseUrl: () => "https://example.supabase.co/functions/v1",
      getAccessToken: async () => "test-jwt",
      fetchImpl: nonJsonFetch,
    });
    await expect(nonJsonClient.searchPlaces({ q: "Málaga" })).rejects.toMatchObject({
      name: "RouteProxyError",
      code: "UPSTREAM_ROUTING_ERROR",
      status: 502,
    });

    const malformedClient = createRouteProxyClient({
      getFunctionsBaseUrl: () => "https://example.supabase.co/functions/v1",
      getAccessToken: async () => "test-jwt",
      fetchImpl: malformedJsonFetch,
    });
    await expect(
      malformedClient.calculateRoute({
        origin: { lat: 36.5417, lng: -4.6247, label: "Fuengirola" },
        destination: { lat: 36.7213, lng: -4.4214, label: "Málaga" },
        mode: "planning",
      }),
    ).rejects.toMatchObject({
      name: "RouteProxyError",
      code: "UPSTREAM_ROUTING_ERROR",
      status: 500,
    });
  });
});
