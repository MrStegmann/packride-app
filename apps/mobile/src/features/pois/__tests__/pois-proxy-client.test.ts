import { describe, expect, it, vi } from "vitest";
import type { PoiCorridorCacheEntry } from "../../../shared/mmkv-prefs.ts";
import { createPoisProxyClient } from "../services/pois-proxy-client.ts";

function createMemoryCorridorCache() {
  const store = new Map<string, PoiCorridorCacheEntry>();
  return {
    get: (groupId: string) => store.get(groupId) ?? null,
    set: (groupId: string, entry: PoiCorridorCacheEntry) => {
      store.set(groupId, entry);
    },
  };
}

const validResponse = {
  pois: [
    {
      id: "osm:node:1",
      category: "fuel",
      name: "Repsol",
      lat: 40.4,
      lng: -3.7,
      exit_s_m: 1200,
      detour_distance_m: 200,
      detour_duration_sec: 30,
      oneway_opposite: false,
      fuel_prices: {
        gasolina_95: 1.55,
        gasolina_98: null,
        diesel: 1.49,
        updated_at: "2027-01-01T12:00:00.000Z",
      },
    },
  ],
  source_cache: "hit",
  prices_status: "ok",
  cell_key: "40.4_-3.7",
  fetched_at: "2027-01-01T12:30:00.000Z",
};

describe("createPoisProxyClient", () => {
  it("calls only /functions/v1/pois-proxy and caches corridor POIs", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      expect(target).toContain("/functions/v1/pois-proxy");
      expect(target).not.toContain("overpass");
      expect(target).not.toContain("minetur");
      return new Response(JSON.stringify(validResponse), { status: 200 });
    });

    const cache = createMemoryCorridorCache();
    const client = createPoisProxyClient({
      supabaseUrl: "https://proj.supabase.co",
      getAccessToken: async () => "jwt-token",
      fetchImpl: fetchMock as unknown as typeof fetch,
      corridorCache: cache,
    });

    const result = await client.fetchPois({
      groupId: "g1",
      lat: 40.4,
      lng: -3.7,
      categories: ["fuel"],
    });

    expect(result.errorCode).toBeNull();
    expect(result.fromCorridorCache).toBe(false);
    expect(result.pois.length).toBe(1);
    expect(cache.get("g1")?.pois.length).toBe(1);
  });

  it("falls back to corridor cache on network error", async () => {
    const cache = createMemoryCorridorCache();
    cache.set("g1", {
      pois: validResponse.pois as unknown as PoiCorridorCacheEntry["pois"],
      saved_at: "2027-01-01T12:00:00.000Z",
    });

    const client = createPoisProxyClient({
      supabaseUrl: "https://proj.supabase.co",
      getAccessToken: async () => "jwt-token",
      fetchImpl: (async () => {
        throw new Error("offline");
      }) as unknown as typeof fetch,
      corridorCache: cache,
    });

    const result = await client.fetchPois({
      groupId: "g1",
      lat: 40.4,
      lng: -3.7,
      categories: ["fuel"],
    });

    expect(result.fromCorridorCache).toBe(true);
    expect(result.errorCode).toBe("NETWORK_ERROR");
    expect(result.pois.length).toBe(1);
  });

  it("flags outOfCoverage on 422 GEO_OUT_OF_COVERAGE", async () => {
    const client = createPoisProxyClient({
      supabaseUrl: "https://proj.supabase.co",
      getAccessToken: async () => "jwt-token",
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            error: {
              code: "GEO_OUT_OF_COVERAGE",
              message: "Out of coverage",
              details: {},
            },
          }),
          { status: 422 },
        )) as unknown as typeof fetch,
      corridorCache: createMemoryCorridorCache(),
    });

    const result = await client.fetchPois({
      groupId: "g1",
      lat: 38.7,
      lng: -9.1,
      categories: ["fuel"],
      pricesOnly: true,
    });

    expect(result.outOfCoverage).toBe(true);
    expect(result.errorCode).toBe("GEO_OUT_OF_COVERAGE");
  });
});
