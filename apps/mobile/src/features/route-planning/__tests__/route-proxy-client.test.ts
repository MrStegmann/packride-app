import { describe, expect, it, vi } from "vitest";

vi.mock("../../auth/services/supabase-client.ts", () => ({
  getSupabaseClient: () => ({}),
}));

import { createRouteProxyClient, RouteProxyError } from "../services/route-proxy-client.ts";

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

    await expect(client.searchPlaces({ q: "Málaga" })).rejects.toBeInstanceOf(RouteProxyError);
  });
});
