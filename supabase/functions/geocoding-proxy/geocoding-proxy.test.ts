import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { createSafeLogger } from "../_shared/safe-logger.ts";
import { handleGeocodingProxy, type GeocodingProxyDeps } from "./index.ts";

function makeDeps(overrides: Partial<GeocodingProxyDeps> = {}): GeocodingProxyDeps {
  const cache = new Map<string, unknown>();
  return {
    verifyUserJwt: async (token) => (token === "valid-jwt" ? "user-1" : null),
    checkRateLimit: async () => ({
      allowed: true,
      current_count: 1,
      limit: 20,
      retry_after_sec: 20,
    }),
    getCache: async (key) => cache.get(key) ?? null,
    setCache: async (key, _endpoint, payload) => {
      cache.set(key, payload);
    },
    ...overrides,
  };
}

function makeReq(query: string, token = "valid-jwt"): Request {
  return new Request(`https://example.supabase.co/functions/v1/geocoding-proxy${query}`, {
    method: "GET",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}

Deno.test("geocoding-proxy rejects empty q and limit > 10 with 422 VALIDATION_ERROR", async () => {
  const deps = makeDeps();

  const resEmpty = await handleGeocodingProxy(makeReq("?q="), deps);
  assertEquals(resEmpty.status, 422);
  assertEquals((await resEmpty.json()).error.code, "VALIDATION_ERROR");

  const resLimit = await handleGeocodingProxy(makeReq("?q=Malaga&limit=11"), deps);
  assertEquals(resLimit.status, 422);
  assertEquals((await resLimit.json()).error.code, "VALIDATION_ERROR");
});

Deno.test("geocoding-proxy caches results and never logs plain q", async () => {
  const logs: string[] = [];
  const logger = createSafeLogger({
    log: (_level, payload) => logs.push(JSON.stringify(payload)),
  });

  let fetchCalls = 0;
  const deps = makeDeps({
    logger,
    fetchImpl: async () => {
      fetchCalls += 1;
      return new Response(
        JSON.stringify({
          features: [
            {
              geometry: { coordinates: [-4.4214, 36.7213] },
              properties: {
                osm_type: "node",
                osm_id: 123,
                name: "Málaga",
                state: "Andalucía",
                country: "España",
              },
            },
          ],
        }),
        { status: 200 },
      );
    },
  });

  const secretQuery = "Calle Secreta 99";
  const res1 = await handleGeocodingProxy(
    makeReq(`?q=${encodeURIComponent(secretQuery)}&limit=5`),
    deps,
  );
  assertEquals(res1.status, 200);
  assertEquals(res1.headers.get("X-Cache"), "MISS");
  const data1 = await res1.json();
  assertEquals(data1.results.length, 1);
  assertStringIncludes(data1.results[0].label, "Málaga");

  const res2 = await handleGeocodingProxy(
    makeReq(`?q=${encodeURIComponent(secretQuery)}&limit=5`),
    deps,
  );
  assertEquals(res2.status, 200);
  assertEquals(res2.headers.get("X-Cache"), "HIT");
  assertEquals(fetchCalls, 1);

  for (const entry of logs) {
    assertEquals(entry.includes(secretQuery), false);
  }
});

Deno.test("geocoding-proxy returns 504 UPSTREAM_TIMEOUT when Photon exceeds timeout", async () => {
  const deps = makeDeps({
    timeoutMs: 20,
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      }),
  });

  const res = await handleGeocodingProxy(makeReq("?q=Ronda"), deps);
  assertEquals(res.status, 504);
  const data = await res.json();
  assertEquals(data.error.code, "UPSTREAM_TIMEOUT");
});

Deno.test("geocoding-proxy returns 429 RATE_LIMITED above 20 req/min", async () => {
  const deps = makeDeps({
    checkRateLimit: async () => ({
      allowed: false,
      current_count: 21,
      limit: 20,
      retry_after_sec: 15,
    }),
  });

  const res = await handleGeocodingProxy(makeReq("?q=Ronda"), deps);
  assertEquals(res.status, 429);
  assertEquals(res.headers.get("Retry-After"), "15");
  const data = await res.json();
  assertEquals(data.error.code, "RATE_LIMITED");
});
