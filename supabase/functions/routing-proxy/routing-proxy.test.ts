import { assertEquals } from "jsr:@std/assert@1";
import { decodePolyline6, encodePolyline6 } from "@packride/geo-core";
import { handleRoutingProxy, type RoutingProxyDeps } from "./index.ts";

const VALID_BODY = {
  origin: { lat: 36.5417, lng: -4.6247, label: "Fuengirola" },
  destination: { lat: 36.7213, lng: -4.4214, label: "Málaga" },
  options: {
    avoid_tolls: true,
    avoid_highways: false,
    avoid_expressways: true,
  },
  mode: "planning",
};

function makeDeps(overrides: Partial<RoutingProxyDeps> = {}): RoutingProxyDeps {
  const cache = new Map<string, unknown>();
  return {
    verifyUserJwt: async (token) => (token === "valid-jwt" ? "user-1" : null),
    checkRateLimit: async () => ({
      allowed: true,
      current_count: 1,
      limit: 10,
      retry_after_sec: 30,
    }),
    getCache: async (key) => cache.get(key) ?? null,
    setCache: async (key, _endpoint, payload) => {
      cache.set(key, payload);
    },
    ...overrides,
  };
}

function makeRequest(body: unknown, token = "valid-jwt"): Request {
  return new Request("https://example.supabase.co/functions/v1/routing-proxy", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

Deno.test("routing-proxy returns Valhalla route and serves cache HIT on repeat", async () => {
  let fetchCalls = 0;
  const deps = makeDeps({
    fetchImpl: async () => {
      fetchCalls += 1;
      return new Response(
        JSON.stringify({
          trip: {
            summary: { length: 32.4, time: 1920 },
            legs: [{ shape: "valhalla_poly6" }],
          },
        }),
        { status: 200 },
      );
    },
  });

  const res1 = await handleRoutingProxy(makeRequest(VALID_BODY), deps);
  assertEquals(res1.status, 200);
  assertEquals(res1.headers.get("X-Cache"), "MISS");
  const data1 = await res1.json();
  assertEquals(data1.provider, "valhalla");
  assertEquals(data1.degraded, false);
  assertEquals(data1.distance_m, 32400);
  assertEquals(data1.cache_hit, false);

  const res2 = await handleRoutingProxy(makeRequest(VALID_BODY), deps);
  assertEquals(res2.status, 200);
  assertEquals(res2.headers.get("X-Cache"), "HIT");
  const data2 = await res2.json();
  assertEquals(data2.cache_hit, true);
  assertEquals(fetchCalls, 1);
});

Deno.test("routing-proxy falls back to OSRM with degraded=true and unapplied_exclusions", async () => {
  const deps = makeDeps({
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes("valhalla")) {
        return new Response("upstream error", { status: 503 });
      }
      return new Response(
        JSON.stringify({
          code: "Ok",
          routes: [
            {
              geometry: "osrm_poly6",
              distance: 34100,
              duration: 2050,
            },
          ],
        }),
        { status: 200 },
      );
    },
  });

  const res = await handleRoutingProxy(makeRequest(VALID_BODY), deps);
  assertEquals(res.status, 200);
  const data = await res.json();
  assertEquals(data.provider, "osrm");
  assertEquals(data.degraded, true);
  assertEquals(data.unapplied_exclusions, ["avoid_expressways"]);
});

Deno.test("routing-proxy returns 502 when both Valhalla and OSRM fail", async () => {
  const deps = makeDeps({
    fetchImpl: async () => new Response("down", { status: 502 }),
  });

  const res = await handleRoutingProxy(makeRequest(VALID_BODY), deps);
  assertEquals(res.status, 502);
  const data = await res.json();
  assertEquals(data.error.code, "UPSTREAM_ROUTING_ERROR");
});

Deno.test("routing-proxy returns 429 RATE_LIMITED with Retry-After", async () => {
  const deps = makeDeps({
    checkRateLimit: async () => ({
      allowed: false,
      current_count: 11,
      limit: 10,
      retry_after_sec: 42,
    }),
  });

  const res = await handleRoutingProxy(makeRequest(VALID_BODY), deps);
  assertEquals(res.status, 429);
  assertEquals(res.headers.get("Retry-After"), "42");
  const data = await res.json();
  assertEquals(data.error.code, "RATE_LIMITED");
});

Deno.test("routing-proxy stitches multi-waypoint Valhalla legs and deduplicates shared vertices", async () => {
  const origin = { lat: 36.5417, lng: -4.6247 };
  const waypoint = { lat: 36.6201, lng: -4.5022 };
  const destination = { lat: 36.7213, lng: -4.4214 };

  const leg1 = encodePolyline6([origin, { lat: 36.58, lng: -4.56 }, waypoint]);
  const leg2 = encodePolyline6([waypoint, { lat: 36.67, lng: -4.46 }, destination]);

  const deps = makeDeps({
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          trip: {
            summary: { length: 35.2, time: 2100 },
            legs: [{ shape: leg1 }, { shape: leg2 }],
          },
        }),
        { status: 200 },
      ),
  });

  const multiBody = {
    ...VALID_BODY,
    waypoints: [{ ...waypoint, label: "Parada" }],
  };

  const res = await handleRoutingProxy(makeRequest(multiBody), deps);
  assertEquals(res.status, 200);
  const data = await res.json();
  assertEquals(data.provider, "valhalla");
  assertEquals(data.distance_m, 35200);
  assertEquals(data.eta_sec, 2100);

  const decoded = decodePolyline6(data.polyline);
  assertEquals(decoded.length, 5);
  assertEquals(decoded[0], origin);
  assertEquals(decoded[2], waypoint);
  assertEquals(decoded[4], destination);
});
