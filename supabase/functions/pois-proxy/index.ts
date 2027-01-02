import {
  PoiCategorySchema,
  PoiProxyResponseDTOSchema,
  type FuelPrices,
  type PoiCategory,
  type PoiDTO,
  type PoiProxyPricesStatus,
  type PoiProxySourceCache,
} from "@packride/shared-types";
import {
  computeBearingDeg,
  getOsmCellKey,
  isWithinSpainFuelCoverage,
} from "@packride/geo-core";
import {
  buildCacheKey,
  CORS_HEADERS,
  errorJson,
  extractBearerToken,
  fetchWithTimeout,
  jsonResponse,
  type RateLimitResult,
} from "../_shared/proxy-utils.ts";
import { createSafeLogger } from "../_shared/safe-logger.ts";

export const POIS_RATE_LIMIT_PER_MIN = 15;
export const POIS_OSM_CACHE_TTL_SECONDS = 604800; // 7 days
export const POIS_FUEL_ES_CACHE_TTL_SECONDS = 43200; // 12 hours
export const POIS_UPSTREAM_TIMEOUT_MS = 9500;
export const POIS_FUEL_ES_CACHE_KEY = "pois_fuel_es:national";

const DEFAULT_CATEGORIES: PoiCategory[] = ["fuel", "rest_area"];
const DEFAULT_OVERPASS_URL = "https://overpass-api.de/api/interpreter";
const FALLBACK_OVERPASS_URL = "https://overpass.private.coffee/api/interpreter";
const DEFAULT_MINISTRY_FUEL_URL =
  "https://sedeaplicaciones.minetur.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres/";
const UPSTREAM_USER_AGENT = "PackRide/1.0 (https://packride.app)";

export interface FuelPriceStationSnapshot {
  lat: number;
  lng: number;
  name?: string;
  fuel_prices: FuelPrices;
}

export interface PoisProxyDeps {
  verifyUserJwt(bearerToken: string): Promise<string | null>;
  checkRateLimit(
    userId: string,
    endpoint: "pois",
    limit: number,
  ): Promise<RateLimitResult>;
  getCache(cacheKey: string): Promise<unknown | null>;
  getCacheAllowStale?(cacheKey: string): Promise<unknown | null>;
  setCache(
    cacheKey: string,
    endpoint: "pois_osm" | "pois_fuel_es",
    payload: unknown,
    ttlSeconds: number,
  ): Promise<void>;
  fetchImpl?: typeof fetch;
  overpassUrl?: string;
  ministryFuelUrl?: string;
  timeoutMs?: number;
  now?: () => Date;
  logger?: ReturnType<typeof createSafeLogger>;
}

function parseBooleanParam(raw: string | null): boolean | null {
  if (raw === null || raw.trim() === "") {
    return null;
  }
  if (raw === "true") {
    return true;
  }
  if (raw === "false") {
    return false;
  }
  return null;
}

function parseNumberParam(raw: string | null): number | null {
  if (raw === null || raw.trim() === "") {
    return null;
  }
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function parseCategoriesParam(raw: string | null): PoiCategory[] | null {
  if (raw === null || raw.trim() === "") {
    return DEFAULT_CATEGORIES;
  }
  const parts = raw
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (parts.length === 0) {
    return null;
  }
  const categories: PoiCategory[] = [];
  for (const part of parts) {
    const parsed = PoiCategorySchema.safeParse(part);
    if (!parsed.success) {
      return null;
    }
    if (!categories.includes(parsed.data)) {
      categories.push(parsed.data);
    }
  }
  return categories.sort();
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError");
}

function parseSpanishPrice(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return raw;
  }
  if (typeof raw !== "string") {
    return null;
  }
  const normalized = raw.trim().replace(",", ".");
  if (!normalized) {
    return null;
  }
  const value = Number(normalized);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function buildOverpassQuery(
  cellKey: string,
  categories: readonly PoiCategory[],
): string {
  const [latStr, lngStr] = cellKey.split("_");
  const south = Number(latStr);
  const west = Number(lngStr);
  const north = Number((south + 0.1).toFixed(4));
  const east = Number((west + 0.1).toFixed(4));
  const bbox = `${south},${west},${north},${east}`;

  const filters: string[] = [];
  for (const cat of categories) {
    switch (cat) {
      case "fuel":
        filters.push(`node["amenity"="fuel"](${bbox});`);
        filters.push(`way["amenity"="fuel"](${bbox});`);
        break;
      case "rest_area":
        filters.push(`node["highway"="rest_area"](${bbox});`);
        filters.push(`node["highway"="services"](${bbox});`);
        break;
      case "lodging":
        filters.push(`node["tourism"~"hotel|hostel|guest_house|motel"](${bbox});`);
        break;
      case "restaurant":
        filters.push(`node["amenity"~"restaurant|cafe"](${bbox});`);
        break;
      case "tourism":
        filters.push(`node["tourism"~"viewpoint|attraction"](${bbox});`);
        break;
    }
  }

  return `[out:json][timeout:10];(${filters.join("")})->.pois;.pois out center body 120;way(bn.pois)["oneway"~"^(yes|-1)$"];out geom;`;
}

interface OverpassElement {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  nodes?: number[];
  geometry?: Array<{ lat?: number; lon?: number }>;
  tags?: Record<string, string | undefined>;
}

function computeWayNodeHeadings(
  elements: readonly OverpassElement[],
): Map<number, number> {
  const headings = new Map<number, number>();
  for (const el of elements) {
    if (el.type !== "way") {
      continue;
    }
    const oneway = el.tags?.oneway;
    if (oneway !== "yes" && oneway !== "-1") {
      continue;
    }
    const geom = el.geometry;
    const nodes = el.nodes;
    if (!Array.isArray(geom) || !Array.isArray(nodes) || geom.length < 2) {
      continue;
    }
    const count = Math.min(geom.length, nodes.length);
    for (let i = 0; i < count; i++) {
      const nodeId = nodes[i];
      if (typeof nodeId !== "number" || headings.has(nodeId)) {
        continue;
      }
      const fromPt = i < count - 1 ? geom[i] : geom[i - 1];
      const toPt = i < count - 1 ? geom[i + 1] : geom[i];
      if (
        typeof fromPt?.lat !== "number" ||
        typeof fromPt?.lon !== "number" ||
        typeof toPt?.lat !== "number" ||
        typeof toPt?.lon !== "number"
      ) {
        continue;
      }
      const rawHeading = computeBearingDeg(
        { lat: fromPt.lat, lng: fromPt.lon },
        { lat: toPt.lat, lng: toPt.lon },
      );
      const heading = oneway === "-1" ? (rawHeading + 180) % 360 : rawHeading;
      headings.set(nodeId, heading);
    }
  }
  return headings;
}

function inferCategoryFromTags(tags: Record<string, string | undefined>): PoiCategory | null {
  if (tags.amenity === "fuel") {
    return "fuel";
  }
  if (tags.highway === "rest_area" || tags.highway === "services") {
    return "rest_area";
  }
  if (
    tags.tourism === "hotel" ||
    tags.tourism === "hostel" ||
    tags.tourism === "guest_house" ||
    tags.tourism === "motel"
  ) {
    return "lodging";
  }
  if (tags.amenity === "restaurant" || tags.amenity === "cafe") {
    return "restaurant";
  }
  if (tags.tourism === "viewpoint" || tags.tourism === "attraction") {
    return "tourism";
  }
  return null;
}

function mapOverpassResponse(
  raw: unknown,
  allowedCategories: readonly PoiCategory[],
): PoiDTO[] {
  const allowed = new Set<PoiCategory>(allowedCategories);
  const elements = (raw as { elements?: OverpassElement[] } | null)?.elements;
  if (!Array.isArray(elements)) {
    return [];
  }
  const wayNodeHeadings = computeWayNodeHeadings(elements);
  const pois: PoiDTO[] = [];
  for (const el of elements) {
    const tags = el.tags ?? {};
    const category = inferCategoryFromTags(tags);
    if (!category || !allowed.has(category)) {
      continue;
    }
    const lat = typeof el.lat === "number" ? el.lat : el.center?.lat;
    const lon = typeof el.lon === "number" ? el.lon : el.center?.lon;
    if (
      typeof el.id !== "number" ||
      typeof lat !== "number" ||
      typeof lon !== "number" ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lon)
    ) {
      continue;
    }
    const wayHeading =
      el.type === "node" ? (wayNodeHeadings.get(el.id) ?? null) : null;
    const onewayTag = tags.oneway ?? (wayHeading !== null ? "yes" : null);
    const name =
      (tags.name ?? tags.brand ?? "").trim() ||
      (category === "fuel" ? "Gasolinera" : "Punto de interés");
    pois.push({
      id: `osm:${el.type ?? "node"}:${el.id}`,
      category,
      name,
      lat,
      lng: lon,
      exit_s_m: null,
      detour_distance_m: null,
      detour_duration_sec: null,
      oneway_opposite: tags.oneway === "-1",
      oneway_tag: onewayTag,
      road_heading_deg: wayHeading,
      fuel_prices: null,
    });
  }
  return pois;
}

function parseMinistrySnapshot(
  raw: unknown,
  updatedAtIso: string,
): FuelPriceStationSnapshot[] {
  const rows = (raw as { ListaEESSPrecio?: Array<Record<string, unknown>> } | null)
    ?.ListaEESSPrecio;
  if (!Array.isArray(rows)) {
    return [];
  }
  const stations: FuelPriceStationSnapshot[] = [];
  for (const row of rows) {
    const lat = parseSpanishPrice(row.Latitud);
    const lngRaw = row["Longitud (WGS84)"];
    const lng =
      typeof lngRaw === "number"
        ? lngRaw
        : typeof lngRaw === "string"
        ? Number(lngRaw.trim().replace(",", "."))
        : Number.NaN;
    if (
      lat === null ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      continue;
    }
    const g95 = parseSpanishPrice(row["Precio Gasolina 95 E5"]);
    const g98 = parseSpanishPrice(row["Precio Gasolina 98 E5"]);
    const diesel = parseSpanishPrice(row["Precio Gasoleo A"]);
    if (g95 === null && g98 === null && diesel === null) {
      continue;
    }
    stations.push({
      lat,
      lng,
      name: typeof row["Rótulo"] === "string" ? row["Rótulo"].trim() : undefined,
      fuel_prices: {
        gasolina_95: g95,
        gasolina_98: g98,
        diesel,
        updated_at: updatedAtIso,
      },
    });
  }
  return stations;
}

function attachNearestFuelPrices(
  pois: PoiDTO[],
  snapshot: readonly FuelPriceStationSnapshot[],
): PoiDTO[] {
  if (snapshot.length === 0) {
    return pois;
  }
  const MAX_MATCH_DEG = 0.005; // ~500m
  return pois.map((poi) => {
    if (poi.category !== "fuel") {
      return poi;
    }
    let best: FuelPriceStationSnapshot | null = null;
    let bestDistSq = MAX_MATCH_DEG * MAX_MATCH_DEG;
    for (const station of snapshot) {
      const dLat = station.lat - poi.lat;
      const dLng = station.lng - poi.lng;
      const distSq = dLat * dLat + dLng * dLng;
      if (distSq <= bestDistSq) {
        bestDistSq = distSq;
        best = station;
      }
    }
    if (!best) {
      return poi;
    }
    return {
      ...poi,
      fuel_prices: best.fuel_prices,
    };
  });
}

function normalizeCachedSnapshot(
  raw: unknown,
): FuelPriceStationSnapshot[] | null {
  if (!Array.isArray(raw)) {
    return null;
  }
  return raw as FuelPriceStationSnapshot[];
}

export async function handlePoisProxy(
  req: Request,
  deps: PoisProxyDeps,
): Promise<Response> {
  const logger = deps.logger ?? createSafeLogger();
  const now = deps.now ?? (() => new Date());
  const timeoutMs = deps.timeoutMs ?? POIS_UPSTREAM_TIMEOUT_MS;
  const fetchImpl = deps.fetchImpl ?? fetch;

  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: CORS_HEADERS });
  }

  if (req.method !== "GET") {
    return errorJson("VALIDATION_ERROR", "Only GET is supported.");
  }

  const token = extractBearerToken(req);
  if (!token) {
    return errorJson("UNAUTHORIZED", "Missing Bearer token.");
  }

  const userId = await deps.verifyUserJwt(token);
  if (!userId) {
    return errorJson("UNAUTHORIZED", "Invalid or expired token.");
  }

  const url = new URL(req.url);
  const lat = parseNumberParam(url.searchParams.get("lat"));
  const lng = parseNumberParam(url.searchParams.get("lng"));
  if (
    lat === null ||
    lng === null ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return errorJson("VALIDATION_ERROR", "Invalid lat/lng query parameters.");
  }

  const categories = parseCategoriesParam(url.searchParams.get("categories"));
  if (!categories) {
    return errorJson("VALIDATION_ERROR", "Invalid categories query parameter.");
  }

  const pricesOnlyRaw = url.searchParams.get("prices_only");
  const pricesOnlyParsed = parseBooleanParam(pricesOnlyRaw);
  if (pricesOnlyRaw !== null && pricesOnlyRaw.trim() !== "" && pricesOnlyParsed === null) {
    return errorJson("VALIDATION_ERROR", "Invalid prices_only parameter.");
  }
  const pricesOnly = pricesOnlyParsed ?? false;

  const includePricesRaw = url.searchParams.get("include_prices");
  const includePricesParsed = parseBooleanParam(includePricesRaw);
  if (
    includePricesRaw !== null &&
    includePricesRaw.trim() !== "" &&
    includePricesParsed === null
  ) {
    return errorJson("VALIDATION_ERROR", "Invalid include_prices parameter.");
  }
  const includePrices = includePricesParsed ?? categories.includes("fuel");

  // Rate limit: 15 req/min per authenticated user
  const rateLimit = await deps.checkRateLimit(
    userId,
    "pois",
    POIS_RATE_LIMIT_PER_MIN,
  );
  if (!rateLimit.allowed) {
    return errorJson(
      "RATE_LIMITED",
      "POI rate limit exceeded. Please retry shortly.",
      {
        limit: rateLimit.limit,
        retry_after_sec: rateLimit.retry_after_sec,
      },
      { "Retry-After": String(rateLimit.retry_after_sec) },
    );
  }

  const cellKey = getOsmCellKey(lat, lng);
  const inSpain = isWithinSpainFuelCoverage(lat, lng);

  if (pricesOnly && !inSpain) {
    return errorJson(
      "GEO_OUT_OF_COVERAGE",
      "Official fuel prices are only available inside Spain.",
      { coverage: "ES" },
    );
  }

  const fetchedAt = now().toISOString();

  // Helper to fetch/resolve official Spain fuel snapshot (12 h TTL + stale fallback)
  async function resolveFuelSnapshot(): Promise<{
    snapshot: FuelPriceStationSnapshot[] | null;
    status: PoiProxyPricesStatus;
  }> {
    if (!includePrices && !pricesOnly) {
      return { snapshot: null, status: "not_requested" };
    }
    if (!inSpain) {
      return { snapshot: null, status: "out_of_coverage" };
    }

    const cached = normalizeCachedSnapshot(
      await deps.getCache(POIS_FUEL_ES_CACHE_KEY),
    );
    if (cached) {
      return { snapshot: cached, status: "ok" };
    }

    try {
      const ministryUrl = deps.ministryFuelUrl ?? DEFAULT_MINISTRY_FUEL_URL;
      const upstreamRes = await fetchWithTimeout(
        ministryUrl,
        {
          method: "GET",
          headers: {
            Accept: "application/json",
            "User-Agent": UPSTREAM_USER_AGENT,
          },
        },
        timeoutMs,
        fetchImpl,
      );
      if (!upstreamRes.ok) {
        throw new Error(`Ministry HTTP ${upstreamRes.status}`);
      }
      const rawJson: unknown = await upstreamRes.json();
      const snapshot = parseMinistrySnapshot(rawJson, fetchedAt);
      await deps.setCache(
        POIS_FUEL_ES_CACHE_KEY,
        "pois_fuel_es",
        snapshot,
        POIS_FUEL_ES_CACHE_TTL_SECONDS,
      );
      return { snapshot, status: "ok" };
    } catch (err) {
      logger.warn("pois_proxy_fuel_upstream_failed", {
        error: err instanceof Error ? err.name : "unknown",
      });
      if (deps.getCacheAllowStale) {
        const stale = normalizeCachedSnapshot(
          await deps.getCacheAllowStale(POIS_FUEL_ES_CACHE_KEY),
        );
        if (stale) {
          return { snapshot: stale, status: "stale_fallback" };
        }
      }
      return { snapshot: null, status: "stale_fallback" };
    }
  }

  // Fast path: prices_only inside Spain
  if (pricesOnly) {
    const fuel = await resolveFuelSnapshot();
    const pois: PoiDTO[] = (fuel.snapshot ?? [])
      .filter(
        (station) =>
          Math.abs(station.lat - lat) <= 0.1 &&
          Math.abs(station.lng - lng) <= 0.1,
      )
      .slice(0, 50)
      .map((station, idx) => ({
        id: `minetur:${cellKey}:${idx}`,
        category: "fuel" as const,
        name: station.name && station.name.length > 0 ? station.name : "Gasolinera",
        lat: station.lat,
        lng: station.lng,
        exit_s_m: null,
        detour_distance_m: null,
        detour_duration_sec: null,
        oneway_opposite: false,
        fuel_prices: station.fuel_prices,
      }));

    const payload = PoiProxyResponseDTOSchema.parse({
      pois,
      source_cache: "hit",
      prices_status: fuel.status,
      cell_key: cellKey,
      fetched_at: fetchedAt,
    });
    return jsonResponse(payload, 200);
  }

  // Standard path: fetch static OSM POIs for 0.1° × 0.1° cell (7 d cache)
  const osmCacheKey = await buildCacheKey("pois_osm", {
    cell_key: cellKey,
    categories,
  });

  let sourceCache: PoiProxySourceCache = "hit";
  let pois: PoiDTO[] | null = null;
  const cachedOsm = await deps.getCache(osmCacheKey);
  if (Array.isArray(cachedOsm)) {
    pois = cachedOsm as PoiDTO[];
    sourceCache = "hit";
  } else {
    sourceCache = "miss";
    try {
      const overpassUrls = deps.overpassUrl
        ? [deps.overpassUrl]
        : [DEFAULT_OVERPASS_URL, FALLBACK_OVERPASS_URL];
      const query = buildOverpassQuery(cellKey, categories);
      const deadlineMs = Date.now() + timeoutMs;
      let lastUpstreamErr: unknown = null;
      let lastUpstreamStatus: number | null = null;
      let rawJson: unknown = null;
      for (const overpassUrl of overpassUrls) {
        const remainingMs = deadlineMs - Date.now();
        if (remainingMs <= 0) {
          break;
        }
        const upstreamUrl = `${overpassUrl}${overpassUrl.includes("?") ? "&" : "?"}data=${encodeURIComponent(query)}`;
        const t0 = Date.now();
        try {
          const upstreamRes = await fetchWithTimeout(
            upstreamUrl,
            {
              method: "GET",
              headers: {
                Accept: "application/json",
                "User-Agent": UPSTREAM_USER_AGENT,
              },
            },
            remainingMs,
            fetchImpl,
          );
          if (!upstreamRes.ok) {
            lastUpstreamStatus = upstreamRes.status;
            logger.warn("pois_proxy_overpass_upstream_failed", {
              upstream_status: upstreamRes.status,
              cell_key: cellKey,
              url: overpassUrl,
              elapsed_ms: Date.now() - t0,
            });
            continue;
          }
          rawJson = await upstreamRes.json();
          lastUpstreamErr = null;
          lastUpstreamStatus = null;
          break;
        } catch (attemptErr) {
          lastUpstreamErr = attemptErr;
          logger.warn("pois_proxy_overpass_attempt_failed", {
            error: attemptErr instanceof Error ? attemptErr.name : "unknown",
            message: attemptErr instanceof Error ? attemptErr.message : String(attemptErr),
            cell_key: cellKey,
            url: overpassUrl,
            elapsed_ms: Date.now() - t0,
          });
        }
      }
      if (rawJson === null) {
        if (lastUpstreamErr !== null) {
          throw lastUpstreamErr;
        }
        return errorJson(
          "UPSTREAM_ROUTING_ERROR",
          "Failed to fetch POIs from upstream provider.",
          { upstream_status: lastUpstreamStatus ?? 502 },
        );
      }
      pois = mapOverpassResponse(rawJson, categories);
      await deps.setCache(
        osmCacheKey,
        "pois_osm",
        pois,
        POIS_OSM_CACHE_TTL_SECONDS,
      );
    } catch (err) {
      if (deps.getCacheAllowStale) {
        const staleOsm = await deps.getCacheAllowStale(osmCacheKey);
        if (Array.isArray(staleOsm)) {
          pois = staleOsm as PoiDTO[];
          sourceCache = "stale_fallback";
        }
      }
      if (!pois) {
        logger.warn("pois_proxy_overpass_exception", {
          error: err instanceof Error ? err.name : "unknown",
          message: err instanceof Error ? err.message : String(err),
          cell_key: cellKey,
        });
        if (isAbortError(err)) {
          return errorJson("UPSTREAM_TIMEOUT", "POI upstream provider timed out.");
        }
        return errorJson(
          "UPSTREAM_ROUTING_ERROR",
          "POI upstream provider is unavailable.",
        );
      }
    }
  }

  const fuel = await resolveFuelSnapshot();
  const enrichedPois =
    fuel.snapshot && fuel.snapshot.length > 0
      ? attachNearestFuelPrices(pois, fuel.snapshot)
      : pois;

  logger.info("pois_proxy_served", {
    cell_key: cellKey,
    source_cache: sourceCache,
    prices_status: fuel.status,
    count: enrichedPois.length,
  });

  const payload = PoiProxyResponseDTOSchema.parse({
    pois: enrichedPois,
    source_cache: sourceCache,
    prices_status: fuel.status,
    cell_key: cellKey,
    fetched_at: fetchedAt,
  });
  return jsonResponse(payload, 200);
}

// Deno Edge Function entrypoint
if (typeof Deno !== "undefined" && typeof Deno.serve === "function" && import.meta.main) {
  const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2.49.4");
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  Deno.serve((req: Request) =>
    handlePoisProxy(req, {
      async verifyUserJwt(bearerToken: string): Promise<string | null> {
        const { data, error } = await adminClient.auth.getUser(bearerToken);
        if (error || !data?.user?.id) {
          return null;
        }
        return data.user.id;
      },
      async checkRateLimit(userId, endpoint, limit) {
        const { data, error } = await adminClient.rpc(
          "check_and_increment_proxy_rate_limit",
          {
            p_user_id: userId,
            p_endpoint: endpoint,
            p_limit: limit,
          },
        );
        if (error || !data) {
          return {
            allowed: false,
            current_count: limit + 1,
            limit,
            retry_after_sec: 60,
          };
        }
        return data as RateLimitResult;
      },
      async getCache(cacheKey) {
        const { data, error } = await adminClient.rpc("get_proxy_cache", {
          p_cache_key: cacheKey,
        });
        if (error) {
          return null;
        }
        return data ?? null;
      },
      async getCacheAllowStale(cacheKey) {
        const { data, error } = await adminClient.rpc(
          "get_proxy_cache_allow_stale",
          { p_cache_key: cacheKey },
        );
        if (error) {
          return null;
        }
        return data ?? null;
      },
      async setCache(cacheKey, endpoint, payload, ttlSeconds) {
        await adminClient.rpc("set_proxy_cache", {
          p_cache_key: cacheKey,
          p_endpoint: endpoint,
          p_payload: payload,
          p_ttl_seconds: ttlSeconds,
        });
      },
    }),
  );
}
