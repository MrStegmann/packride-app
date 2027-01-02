import {
  PoiProxyResponseDTOSchema,
  type PoiCategory,
  type PoiDTO,
  type PoiProxyResponseDTO,
} from "@packride/shared-types";
import type { PoiCorridorCacheEntry } from "../../../shared/mmkv-prefs.ts";

export interface PoisProxyQuery {
  groupId: string;
  lat: number;
  lng: number;
  categories: readonly PoiCategory[];
  includePrices?: boolean;
  pricesOnly?: boolean;
}

export interface PoisProxyClientResult {
  data: PoiProxyResponseDTO | null;
  pois: PoiDTO[];
  fromCorridorCache: boolean;
  outOfCoverage: boolean;
  errorCode: string | null;
}

export interface PoisProxyClientConfig {
  /** Base URL of the Supabase project (e.g. `https://<ref>.supabase.co`). */
  supabaseUrl: string;
  /** Async provider for the current authenticated user's JWT. */
  getAccessToken: () => Promise<string | null>;
  fetchImpl?: typeof fetch;
  corridorCache?: {
    get(groupId: string): PoiCorridorCacheEntry | null;
    set(groupId: string, entry: PoiCorridorCacheEntry): void;
  };
}

/**
 * Mobile proxy client exclusively calling `GET /functions/v1/pois-proxy`.
 * Zero direct calls to OSM/Overpass or the Spain Ministry API (`CONST-CTR-005`).
 * Falls back to MMKV corridor cache (± 2 km) on network/upstream errors.
 */
function createDefaultCorridorCache() {
  const store = new Map<string, PoiCorridorCacheEntry>();
  return {
    get: (groupId: string) => store.get(groupId) ?? null,
    set: (groupId: string, entry: PoiCorridorCacheEntry) => {
      store.set(groupId, entry);
    },
  };
}

export function createPoisProxyClient(config: PoisProxyClientConfig) {
  const fetchImpl = config.fetchImpl ?? fetch;
  const cache = config.corridorCache ?? createDefaultCorridorCache();

  const baseEndpoint = `${config.supabaseUrl.replace(/\/+$/, "")}/functions/v1/pois-proxy`;

  return {
    async fetchPois(query: PoisProxyQuery): Promise<PoisProxyClientResult> {
      const token = await config.getAccessToken();
      if (!token) {
        const cached = cache.get(query.groupId);
        return {
          data: null,
          pois: cached?.pois ?? [],
          fromCorridorCache: Boolean(cached),
          outOfCoverage: false,
          errorCode: "UNAUTHORIZED",
        };
      }

      const params = new URLSearchParams({
        lat: String(query.lat),
        lng: String(query.lng),
        categories: query.categories.join(","),
      });
      if (typeof query.includePrices === "boolean") {
        params.set("include_prices", String(query.includePrices));
      }
      if (typeof query.pricesOnly === "boolean") {
        params.set("prices_only", String(query.pricesOnly));
      }

      try {
        const res = await fetchImpl(`${baseEndpoint}?${params.toString()}`, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
          },
        });

        if (res.status === 422) {
          const errJson = (await res.json().catch(() => null)) as {
            error?: { code?: string };
          } | null;
          if (errJson?.error?.code === "GEO_OUT_OF_COVERAGE") {
            const cached = cache.get(query.groupId);
            return {
              data: null,
              pois: cached?.pois ?? [],
              fromCorridorCache: Boolean(cached),
              outOfCoverage: true,
              errorCode: "GEO_OUT_OF_COVERAGE",
            };
          }
          const cached = cache.get(query.groupId);
          return {
            data: null,
            pois: cached?.pois ?? [],
            fromCorridorCache: Boolean(cached),
            outOfCoverage: false,
            errorCode: errJson?.error?.code ?? "VALIDATION_ERROR",
          };
        }

        if (!res.ok) {
          const errJson = (await res.json().catch(() => null)) as {
            error?: { code?: string };
          } | null;
          const cached = cache.get(query.groupId);
          return {
            data: null,
            pois: cached?.pois ?? [],
            fromCorridorCache: Boolean(cached),
            outOfCoverage: false,
            errorCode: errJson?.error?.code ?? `HTTP_${res.status}`,
          };
        }

        const parsed = PoiProxyResponseDTOSchema.parse(await res.json());
        cache.set(query.groupId, {
          pois: parsed.pois,
          saved_at: parsed.fetched_at,
        });

        return {
          data: parsed,
          pois: parsed.pois,
          fromCorridorCache: false,
          outOfCoverage: parsed.prices_status === "out_of_coverage",
          errorCode: null,
        };
      } catch {
        const cached = cache.get(query.groupId);
        return {
          data: null,
          pois: cached?.pois ?? [],
          fromCorridorCache: Boolean(cached),
          outOfCoverage: false,
          errorCode: "NETWORK_ERROR",
        };
      }
    },
  };
}

export type PoisProxyClient = ReturnType<typeof createPoisProxyClient>;
