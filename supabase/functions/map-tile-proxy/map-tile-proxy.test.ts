import { assertEquals } from "jsr:@std/assert@1";
import { handleMapTileProxy, type MapTileProxyDeps } from "./index.ts";

const SECRET_KEY = "super-secret-maptiler-key";

function makeDeps(overrides: Partial<MapTileProxyDeps> = {}): MapTileProxyDeps {
  return {
    verifyUserJwt: async (token) => (token === "valid-jwt" ? "user-1" : null),
    getMapTilerApiKey: () => SECRET_KEY,
    getProxyPublicBaseUrl: () => "https://example.supabase.co/functions/v1/map-tile-proxy",
    ...overrides,
  };
}

Deno.test("map-tile-proxy rejects unauthenticated requests with 401", async () => {
  const req = new Request("https://example.supabase.co/functions/v1/map-tile-proxy/style", {
    method: "GET",
  });
  const res = await handleMapTileProxy(req, makeDeps());
  assertEquals(res.status, 401);
  assertEquals((await res.json()).error.code, "UNAUTHORIZED");
});

Deno.test("map-tile-proxy rewrites style URLs without leaking MAPTILER_API_KEY", async () => {
  const deps = makeDeps({
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          version: 8,
          sources: {
            openmaptiles: {
              tiles: [
                `https://api.maptiler.com/tiles/v3/{z}/{x}/{y}.pbf?key=${SECRET_KEY}`,
              ],
            },
          },
          glyphs: `https://api.maptiler.com/fonts/{fontstack}/{range}.pbf?key=${SECRET_KEY}`,
        }),
        { status: 200 },
      ),
  });

  const req = new Request("https://example.supabase.co/functions/v1/map-tile-proxy/style", {
    method: "GET",
    headers: { Authorization: "Bearer valid-jwt" },
  });
  const res = await handleMapTileProxy(req, deps);
  assertEquals(res.status, 200);
  const text = await res.text();
  assertEquals(text.includes(SECRET_KEY), false);
  const parsed = JSON.parse(text);
  assertEquals(
    parsed.sources.openmaptiles.tiles[0],
    "https://example.supabase.co/functions/v1/map-tile-proxy/tiles/{z}/{x}/{y}.pbf",
  );
});

Deno.test("map-tile-proxy forwards vector tiles with cache header", async () => {
  const deps = makeDeps({
    fetchImpl: async () =>
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "Content-Type": "application/x-protobuf" },
      }),
  });

  const req = new Request(
    "https://example.supabase.co/functions/v1/map-tile-proxy/tiles/10/500/400.pbf",
    {
      method: "GET",
      headers: { Authorization: "Bearer valid-jwt" },
    },
  );
  const res = await handleMapTileProxy(req, deps);
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("Cache-Control"), "public, max-age=86400");
});

Deno.test("map-tile-proxy blocks SSRF paths outside allowlist", async () => {
  const req = new Request(
    "https://example.supabase.co/functions/v1/map-tile-proxy/resource?path=/../../etc/passwd",
    {
      method: "GET",
      headers: { Authorization: "Bearer valid-jwt" },
    },
  );
  const res = await handleMapTileProxy(req, makeDeps());
  assertEquals(res.status, 422);
  assertEquals((await res.json()).error.code, "VALIDATION_ERROR");
});
