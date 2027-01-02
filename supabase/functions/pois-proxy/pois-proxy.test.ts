import {
  assertEquals,
  assertExists,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { PoiProxyResponseDTOSchema } from "@packride/shared-types";
import {
  handlePoisProxy,
  POIS_FUEL_ES_CACHE_KEY,
  POIS_FUEL_ES_CACHE_TTL_SECONDS,
  POIS_OSM_CACHE_TTL_SECONDS,
  POIS_RATE_LIMIT_PER_MIN,
  type PoisProxyDeps,
} from "./index.ts";

function createMockDeps(overrides: Partial<PoisProxyDeps> = {}) {
  const cache = new Map<string, unknown>();
  const staleCache = new Map<string, unknown>();
  const ttls = new Map<string, number>();
  let rateCount = 0;

  const deps: PoisProxyDeps = {
    verifyUserJwt: async (token) => (token === "valid-jwt" ? "user-1" : null),
    checkRateLimit: async (_userId, _endpoint, limit) => {
      rateCount += 1;
      return {
        allowed: rateCount <= limit,
        current_count: rateCount,
        limit,
        retry_after_sec: 42,
      };
    },
    getCache: async (key) => cache.get(key) ?? null,
    getCacheAllowStale: async (key) => staleCache.get(key) ?? null,
    setCache: async (key, _endpoint, payload, ttl) => {
      cache.set(key, payload);
      staleCache.set(key, payload);
      ttls.set(key, ttl);
    },
    now: () => new Date("2027-01-01T12:00:00.000Z"),
    fetchImpl: async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("overpass")) {
        return new Response(
          JSON.stringify({
            elements: [
              {
                type: "node",
                id: 101,
                lat: 40.4168,
                lon: -3.7038,
                tags: { amenity: "fuel", name: "Repsol Centro" },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          ListaEESSPrecio: [
            {
              Latitud: "40,4169",
              "Longitud (WGS84)": "-3,7037",
              "Rótulo": "REPSOL",
              "Precio Gasolina 95 E5": "1,549",
              "Precio Gasolina 98 E5": "1,699",
              "Precio Gasoleo A": "1,489",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
    ...overrides,
  };

  return { deps, cache, staleCache, ttls };
}

Deno.test("returns 401 UNAUTHORIZED when JWT is missing or invalid", async () => {
  const { deps } = createMockDeps();
  const resMissing = await handlePoisProxy(
    new Request("https://example.com/pois-proxy?lat=40.4&lng=-3.7"),
    deps,
  );
  assertEquals(resMissing.status, 401);

  const resInvalid = await handlePoisProxy(
    new Request("https://example.com/pois-proxy?lat=40.4&lng=-3.7", {
      headers: { Authorization: "Bearer bad-jwt" },
    }),
    deps,
  );
  assertEquals(resInvalid.status, 401);
});

Deno.test("fetches OSM + Spain fuel prices with 7d and 12h TTLs and reuses cache", async () => {
  const { deps, ttls } = createMockDeps();
  const req1 = new Request(
    "https://example.com/pois-proxy?lat=40.4168&lng=-3.7038&categories=fuel",
    { headers: { Authorization: "Bearer valid-jwt" } },
  );
  const res1 = await handlePoisProxy(req1, deps);
  assertEquals(res1.status, 200);
  const body1 = PoiProxyResponseDTOSchema.parse(await res1.json());
  assertEquals(body1.source_cache, "miss");
  assertEquals(body1.prices_status, "ok");
  assertEquals(body1.cell_key, "40.4_-3.8");
  assertEquals(body1.pois.length, 1);
  assertExists(body1.pois[0]?.fuel_prices);
  assertEquals(body1.pois[0]?.fuel_prices?.gasolina_95, 1.549);

  // Verify TTLs
  assertEquals(ttls.get(POIS_FUEL_ES_CACHE_KEY), POIS_FUEL_ES_CACHE_TTL_SECONDS);
  const osmTtl = Array.from(ttls.entries()).find(([k]) => k.startsWith("pois_osm:"))?.[1];
  assertEquals(osmTtl, POIS_OSM_CACHE_TTL_SECONDS);

  // Second request hits cache
  const res2 = await handlePoisProxy(req1, deps);
  assertEquals(res2.status, 200);
  const body2 = PoiProxyResponseDTOSchema.parse(await res2.json());
  assertEquals(body2.source_cache, "hit");
});

Deno.test("returns 422 GEO_OUT_OF_COVERAGE for prices_only outside Spain", async () => {
  const { deps } = createMockDeps();
  const res = await handlePoisProxy(
    new Request(
      "https://example.com/pois-proxy?lat=38.7223&lng=-9.1393&prices_only=true",
      { headers: { Authorization: "Bearer valid-jwt" } },
    ),
    deps,
  );
  assertEquals(res.status, 422);
  const body = await res.json();
  assertEquals(body.error.code, "GEO_OUT_OF_COVERAGE");
});

Deno.test("returns 200 with out_of_coverage prices_status for mixed query outside Spain", async () => {
  const { deps } = createMockDeps();
  const res = await handlePoisProxy(
    new Request(
      "https://example.com/pois-proxy?lat=38.7223&lng=-9.1393&categories=fuel",
      { headers: { Authorization: "Bearer valid-jwt" } },
    ),
    deps,
  );
  assertEquals(res.status, 200);
  const body = PoiProxyResponseDTOSchema.parse(await res.json());
  assertEquals(body.prices_status, "out_of_coverage");
});

Deno.test("enforces 15 req/min rate limit returning 429 on 16th request", async () => {
  const { deps } = createMockDeps();
  const url = "https://example.com/pois-proxy?lat=40.4&lng=-3.7&categories=fuel";
  for (let i = 1; i <= POIS_RATE_LIMIT_PER_MIN; i++) {
    const res = await handlePoisProxy(
      new Request(url, { headers: { Authorization: "Bearer valid-jwt" } }),
      deps,
    );
    assertEquals(res.status, 200);
  }
  const res16 = await handlePoisProxy(
    new Request(url, { headers: { Authorization: "Bearer valid-jwt" } }),
    deps,
  );
  assertEquals(res16.status, 429);
  const body = await res16.json();
  assertEquals(body.error.code, "RATE_LIMITED");
  assertExists(res16.headers.get("Retry-After"));
});

Deno.test("uses stale_fallback when Ministry fuel API fails", async () => {
  const { deps, staleCache } = createMockDeps({
    fetchImpl: async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("overpass")) {
        return new Response(
          JSON.stringify({
            elements: [
              {
                type: "node",
                id: 202,
                lat: 40.4168,
                lon: -3.7038,
                tags: { amenity: "fuel", name: "Galp Stale" },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("upstream down", { status: 503 });
    },
  });
  staleCache.set(POIS_FUEL_ES_CACHE_KEY, [
    {
      lat: 40.4168,
      lng: -3.7038,
      fuel_prices: {
        gasolina_95: 1.51,
        gasolina_98: null,
        diesel: 1.45,
        updated_at: "2027-01-01T00:00:00.000Z",
      },
    },
  ]);

  const res = await handlePoisProxy(
    new Request(
      "https://example.com/pois-proxy?lat=40.4168&lng=-3.7038&categories=fuel",
      { headers: { Authorization: "Bearer valid-jwt" } },
    ),
    deps,
  );
  assertEquals(res.status, 200);
  const body = PoiProxyResponseDTOSchema.parse(await res.json());
  assertEquals(body.prices_status, "stale_fallback");
  assertEquals(body.pois[0]?.fuel_prices?.gasolina_95, 1.51);
});

Deno.test("returns stale_fallback with null fuel_prices when Ministry fuel API fails and no stale cache exists", async () => {
  const { deps } = createMockDeps({
    fetchImpl: async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("overpass")) {
        return new Response(
          JSON.stringify({
            elements: [
              {
                type: "node",
                id: 303,
                lat: 40.4168,
                lon: -3.7038,
                tags: { amenity: "fuel", name: "BP No Cache" },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("upstream down", { status: 503 });
    },
  });

  const res = await handlePoisProxy(
    new Request(
      "https://example.com/pois-proxy?lat=40.4168&lng=-3.7038&categories=fuel",
      { headers: { Authorization: "Bearer valid-jwt" } },
    ),
    deps,
  );
  assertEquals(res.status, 200);
  const body = PoiProxyResponseDTOSchema.parse(await res.json());
  assertEquals(body.prices_status, "stale_fallback");
  assertEquals(body.pois[0]?.fuel_prices, null);
});

Deno.test("populates road_heading_deg from parent oneway='yes' Overpass way geometry", async () => {
  const { deps } = createMockDeps({
    fetchImpl: async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("overpass")) {
        return new Response(
          JSON.stringify({
            elements: [
              {
                type: "node",
                id: 404,
                lat: 40.42,
                lon: -3.7,
                tags: { amenity: "fuel", name: "Oneway Fuel", oneway: "yes" },
              },
              {
                type: "way",
                id: 9001,
                tags: { highway: "motorway", oneway: "yes" },
                nodes: [404, 405],
                geometry: [
                  { lat: 40.42, lon: -3.7 },
                  { lat: 40.43, lon: -3.7 },
                ],
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ListaEESSPrecio: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  });

  const res = await handlePoisProxy(
    new Request(
      "https://example.com/pois-proxy?lat=40.42&lng=-3.7&categories=fuel",
      { headers: { Authorization: "Bearer valid-jwt" } },
    ),
    deps,
  );
  assertEquals(res.status, 200);
  const body = PoiProxyResponseDTOSchema.parse(await res.json());
  assertEquals(body.pois.length, 1);
  assertEquals(body.pois[0]?.oneway_tag, "yes");
  assertExists(body.pois[0]?.road_heading_deg);
  // Northbound segment bearing should be ~0°
  const heading = body.pois[0]!.road_heading_deg!;
  assertEquals(heading < 5 || heading > 355, true);
});
