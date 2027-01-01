import { assertEquals } from "jsr:@std/assert@1";
import { decodePolyline6, encodePolyline6 } from "@packride/geo-core";
import { handleRoutingProxy, type RoutingProxyDeps } from "./index.ts";

const VALID_BODY = {
  origin: { lat: 36.5417, lng: -4.6247, label: "Fuengirola" },
  destination: { lat: 36.7213, lng: -4.4214, label: "Málaga" },
  options: {
    avoid_tolls: true,
    avoid_highways: true,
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

Deno.test("routing-proxy falls back to OSRM with degraded=true and exclude param for tolls and highways", async () => {
  let osrmUrl = "";
  const deps = makeDeps({
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes("valhalla")) {
        return new Response("upstream error", { status: 503 });
      }
      osrmUrl = url;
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
  assertEquals(data.unapplied_exclusions, []);
  const parsedUrl = new URL(osrmUrl);
  assertEquals(parsedUrl.searchParams.get("exclude"), "toll,motorway");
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

Deno.test("routing-proxy forwards origin heading to Valhalla and separates cache by direction", async () => {
  const capturedBodies: Array<{ locations: Array<Record<string, unknown>> }> = [];
  const deps = makeDeps({
    fetchImpl: async (_input, init) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? "{}")));
      return new Response(
        JSON.stringify({
          trip: {
            summary: { length: 10, time: 600 },
            legs: [{ shape: "valhalla_heading_poly6" }],
          },
        }),
        { status: 200 },
      );
    },
  });

  const resNorth = await handleRoutingProxy(
    makeRequest({ ...VALID_BODY, origin_heading_deg: 12 }),
    deps,
  );
  assertEquals(resNorth.status, 200);
  assertEquals(resNorth.headers.get("X-Cache"), "MISS");
  assertEquals(capturedBodies[0].locations[0].heading, 12);
  assertEquals(capturedBodies[0].locations[0].heading_tolerance, 60);

  // Opposite travel direction must NOT reuse the northbound cached route.
  const resSouth = await handleRoutingProxy(
    makeRequest({ ...VALID_BODY, origin_heading_deg: 192 }),
    deps,
  );
  assertEquals(resSouth.status, 200);
  assertEquals(resSouth.headers.get("X-Cache"), "MISS");
  assertEquals(capturedBodies.length, 2);
  assertEquals(capturedBodies[1].locations[0].heading, 192);
  assertEquals(capturedBodies[1].locations[0].heading_tolerance, 60);
});

Deno.test("routing-proxy passes bearings and continue_straight to OSRM fallback when heading is set", async () => {
  let osrmUrl = "";
  const deps = makeDeps({
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes("valhalla")) {
        return new Response("upstream error", { status: 503 });
      }
      osrmUrl = url;
      return new Response(
        JSON.stringify({
          code: "Ok",
          routes: [
            {
              geometry: "osrm_heading_poly6",
              distance: 10200,
              duration: 620,
            },
          ],
        }),
        { status: 200 },
      );
    },
  });

  const res = await handleRoutingProxy(
    makeRequest({ ...VALID_BODY, origin_heading_deg: 185 }),
    deps,
  );
  assertEquals(res.status, 200);
  const parsedUrl = new URL(osrmUrl);
  assertEquals(parsedUrl.searchParams.get("bearings"), "185,60;");
  assertEquals(parsedUrl.searchParams.get("continue_straight"), "true");
});

Deno.test("routing-proxy detour_check hedges slow Valhalla with OSRM and aborts the loser", async () => {
  let valhallaAborted = false;
  let osrmCalls = 0;

  const deps = makeDeps({
    detourHedgeDelayMs: 25,
    detourTimeoutMs: 1000,
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.includes("valhalla")) {
        return await new Promise<Response>((resolve, reject) => {
          const timer = setTimeout(() => {
            resolve(
              new Response(
                JSON.stringify({
                  trip: {
                    summary: { length: 10, time: 600 },
                    legs: [{ shape: "valhalla_slow" }],
                  },
                }),
                { status: 200 },
              ),
            );
          }, 500);
          init?.signal?.addEventListener(
            "abort",
            () => {
              valhallaAborted = true;
              clearTimeout(timer);
              reject(new Error("aborted"));
            },
            { once: true },
          );
        });
      }

      osrmCalls += 1;
      return new Response(
        JSON.stringify({
          code: "Ok",
          routes: [
            {
              geometry: "osrm_fast_detour",
              distance: 10100,
              duration: 610,
            },
          ],
        }),
        { status: 200 },
      );
    },
  });

  const startedAt = Date.now();
  const res = await handleRoutingProxy(
    makeRequest({ ...VALID_BODY, mode: "detour_check" }),
    deps,
  );
  const elapsedMs = Date.now() - startedAt;

  assertEquals(res.status, 200);
  const data = await res.json();
  assertEquals(data.provider, "osrm");
  assertEquals(data.degraded, true);
  assertEquals(data.polyline, "osrm_fast_detour");
  assertEquals(osrmCalls, 1);
  assertEquals(valhallaAborted, true);
  assertEquals(elapsedMs < 350, true);
});

Deno.test("routing-proxy detour_check skips OSRM when Valhalla responds before hedge delay", async () => {
  let osrmCalls = 0;

  const deps = makeDeps({
    detourHedgeDelayMs: 200,
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes("osrm")) {
        osrmCalls += 1;
      }
      return new Response(
        JSON.stringify({
          trip: {
            summary: { length: 12, time: 700 },
            legs: [{ shape: "valhalla_fast_detour" }],
          },
        }),
        { status: 200 },
      );
    },
  });

  const res = await handleRoutingProxy(
    makeRequest({ ...VALID_BODY, mode: "detour_check" }),
    deps,
  );
  assertEquals(res.status, 200);
  const data = await res.json();
  assertEquals(data.provider, "valhalla");
  assertEquals(data.degraded, false);
  assertEquals(osrmCalls, 0);
});

Deno.test("routing-proxy detour_check returns 502 when both hedged upstreams fail", async () => {
  const deps = makeDeps({
    detourHedgeDelayMs: 200,
    fetchImpl: async () => new Response("down", { status: 503 }),
  });

  const res = await handleRoutingProxy(
    makeRequest({ ...VALID_BODY, mode: "detour_check" }),
    deps,
  );
  assertEquals(res.status, 502);
  const data = await res.json();
  assertEquals(data.error.code, "UPSTREAM_ROUTING_ERROR");
});

Deno.test("routing-proxy does not block response on background cache write", async () => {
  let cacheResolved = false;
  let bgTask: Promise<unknown> | null = null;
  let releaseCacheWrite!: () => void;

  const deps = makeDeps({
    setCache: async () => {
      await new Promise<void>((resolve) => {
        releaseCacheWrite = () => {
          cacheResolved = true;
          resolve();
        };
      });
    },
    runInBackground: (task) => {
      bgTask = task;
    },
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          trip: {
            summary: { length: 15, time: 900 },
            legs: [{ shape: "valhalla_bg_cache" }],
          },
        }),
        { status: 200 },
      ),
  });

  const res = await handleRoutingProxy(makeRequest(VALID_BODY), deps);
  assertEquals(res.status, 200);
  assertEquals(cacheResolved, false);
  assertEquals(bgTask !== null, true);

  releaseCacheWrite();
  await bgTask!;
  assertEquals(cacheResolved, true);
});

Deno.test("routing-proxy handles batched matrix requests with Valhalla primary and OSRM fallback", async () => {
  let calledUrl = "";
  let calledBody: Record<string, unknown> = {};
  const deps = makeDeps({
    fetchImpl: async (input, init) => {
      calledUrl = String(input);
      if (calledUrl.includes("/sources_to_targets")) {
        calledBody = JSON.parse(String(init?.body ?? "{}"));
        return new Response(
          JSON.stringify({
            sources_to_targets: [
              [
                { distance: 2.34, time: 180 },
                { distance: null, time: null },
              ],
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("unexpected", { status: 500 });
    },
  });

  const matrixBody = {
    origin: { lat: 40.41, lng: -3.7 },
    origin_heading_deg: 90,
    targets: [
      { id: "fuel-1", lat: 40.42, lng: -3.69 },
      { id: "fuel-2", lat: 40.43, lng: -3.68 },
    ],
  };

  const res = await handleRoutingProxy(makeRequest(matrixBody), deps);
  assertEquals(res.status, 200);
  const json = await res.json();
  assertEquals(json.provider, "valhalla");
  assertEquals(json.degraded, false);
  assertEquals(json.results, [
    { id: "fuel-1", distance_m: 2340, duration_sec: 180 },
    { id: "fuel-2", distance_m: null, duration_sec: null },
  ]);
  const sources = calledBody.sources as Array<{ heading?: number }>;
  assertEquals(sources[0]?.heading, 90);

  // Fallback to OSRM /table when Valhalla fails
  const fallbackDeps = makeDeps({
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes("/sources_to_targets")) {
        return new Response("boom", { status: 502 });
      }
      return new Response(
        JSON.stringify({
          code: "Ok",
          distances: [[1850, 4200]],
          durations: [[140, 310]],
        }),
        { status: 200 },
      );
    },
  });
  const fallbackRes = await handleRoutingProxy(makeRequest(matrixBody), fallbackDeps);
  assertEquals(fallbackRes.status, 200);
  const fallbackJson = await fallbackRes.json();
  assertEquals(fallbackJson.provider, "osrm");
  assertEquals(fallbackJson.degraded, true);
  assertEquals(fallbackJson.results, [
    { id: "fuel-1", distance_m: 1850, duration_sec: 140 },
    { id: "fuel-2", distance_m: 4200, duration_sec: 310 },
  ]);
});
