import {
  decodePolyline6,
  encodePolyline6,
  type LatLng,
} from "@packride/geo-core";
import {
  RoutingProxyRequestSchema,
  RoutingProxyResponseSchema,
  type ExclusionKey,
  type RouteOptions,
  type RoutePoint,
  type RoutingProxyRequest,
  type RoutingProxyResponse,
} from "@packride/shared-types";
import {
  buildCacheKey,
  CORS_HEADERS,
  errorJson,
  extractBearerToken,
  fetchWithTimeout,
  jsonResponse,
  roundCoord,
  type RateLimitResult,
} from "../_shared/proxy-utils.ts";
import { createSafeLogger } from "../_shared/safe-logger.ts";

export const ROUTING_RATE_LIMIT_PER_MIN = 10;
export const ROUTING_CACHE_TTL_SECONDS = 900;
export const UPSTREAM_TIMEOUT_MS = 4000;

export interface RoutingProxyDeps {
  verifyUserJwt(bearerToken: string): Promise<string | null>;
  checkRateLimit(
    userId: string,
    endpoint: "routing",
    limit: number,
  ): Promise<RateLimitResult>;
  getCache(cacheKey: string): Promise<unknown | null>;
  setCache(
    cacheKey: string,
    endpoint: "routing",
    payload: unknown,
    ttlSeconds: number,
  ): Promise<void>;
  fetchImpl?: typeof fetch;
  valhallaBaseUrl?: string;
  osrmBaseUrl?: string;
  timeoutMs?: number;
  logger?: ReturnType<typeof createSafeLogger>;
}

function normalizeOptions(options?: RouteOptions): Required<RouteOptions> {
  return {
    avoid_tolls: Boolean(options?.avoid_tolls),
    avoid_highways: Boolean(options?.avoid_highways),
    avoid_expressways: Boolean(options?.avoid_expressways),
  };
}

function normalizePointForCache(pt: RoutePoint) {
  return { lat: roundCoord(pt.lat), lng: roundCoord(pt.lng) };
}

function buildRoutingCachePayload(req: RoutingProxyRequest) {
  const options = normalizeOptions(req.options);
  return {
    mode: req.mode,
    origin: normalizePointForCache(req.origin),
    destination: normalizePointForCache(req.destination),
    waypoints: (req.waypoints ?? []).map(normalizePointForCache),
    options: {
      avoid_expressways: options.avoid_expressways,
      avoid_highways: options.avoid_highways,
      avoid_tolls: options.avoid_tolls,
    },
  };
}

async function callValhalla(
  req: RoutingProxyRequest,
  baseUrl: string,
  timeoutMs: number,
  fetchImpl: typeof fetch,
): Promise<Omit<RoutingProxyResponse, "cache_hit">> {
  const options = normalizeOptions(req.options);
  const locations = [
    req.origin,
    ...(req.waypoints ?? []),
    req.destination,
  ].map((pt) => ({ lat: pt.lat, lon: pt.lng }));

  const motorcycleOptions: Record<string, number> = {};
  if (options.avoid_tolls) {
    motorcycleOptions.use_tolls = 0;
  }
  if (options.avoid_highways || options.avoid_expressways) {
    motorcycleOptions.use_highways = 0;
  }

  const body = {
    locations,
    costing: "motorcycle",
    costing_options: {
      motorcycle: motorcycleOptions,
    },
    directions_options: {
      units: "kilometers",
    },
    shape_format: "polyline6",
  };

  const res = await fetchWithTimeout(
    `${baseUrl.replace(/\/$/, "")}/route`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    timeoutMs,
    fetchImpl,
  );

  if (!res.ok) {
    throw new Error(`Valhalla HTTP ${res.status}`);
  }

  const data = (await res.json()) as {
    trip?: {
      summary?: { length?: number; time?: number };
      legs?: Array<{ shape?: string }>;
    };
  };

  const legs = data.trip?.legs;
  const lengthKm = data.trip?.summary?.length;
  const timeSec = data.trip?.summary?.time;

  if (
    !Array.isArray(legs) ||
    legs.length === 0 ||
    typeof lengthKm !== "number" ||
    typeof timeSec !== "number"
  ) {
    throw new Error("Invalid Valhalla response structure");
  }

  let polyline: string;
  if (legs.length === 1) {
    const singleShape = legs[0]?.shape;
    if (typeof singleShape !== "string" || singleShape.length === 0) {
      throw new Error("Invalid Valhalla response structure");
    }
    polyline = singleShape;
  } else {
    const stitchedPoints: LatLng[] = [];
    for (const leg of legs) {
      if (typeof leg?.shape !== "string" || leg.shape.length === 0) {
        throw new Error("Invalid Valhalla response structure");
      }
      const legPoints = decodePolyline6(leg.shape);
      if (legPoints.length === 0) {
        throw new Error("Invalid Valhalla response structure");
      }
      if (stitchedPoints.length === 0) {
        stitchedPoints.push(...legPoints);
      } else {
        const last = stitchedPoints[stitchedPoints.length - 1];
        const first = legPoints[0];
        const isDuplicateVertex =
          Math.round(last.lat * 1e6) === Math.round(first.lat * 1e6) &&
          Math.round(last.lng * 1e6) === Math.round(first.lng * 1e6);
        stitchedPoints.push(...(isDuplicateVertex ? legPoints.slice(1) : legPoints));
      }
    }
    polyline = encodePolyline6(stitchedPoints);
  }

  return {
    polyline,
    distance_m: Math.max(0, Math.round(lengthKm * 1000)),
    eta_sec: Math.max(0, Math.round(timeSec)),
    provider: "valhalla",
    degraded: false,
    unapplied_exclusions: [],
  };
}

function computeOsrmExclusions(options: Required<RouteOptions>): {
  excludeParam: string | null;
  unapplied: ExclusionKey[];
} {
  const excludes: string[] = [];
  const unapplied: ExclusionKey[] = [];

  if (options.avoid_tolls) {
    excludes.push("toll");
  }
  if (options.avoid_highways) {
    excludes.push("motorway");
  }
  if (options.avoid_expressways) {
    // Public OSRM profiles cannot distinguish expressways from general highways granularly.
    unapplied.push("avoid_expressways");
  }

  return {
    excludeParam: excludes.length > 0 ? excludes.join(",") : null,
    unapplied,
  };
}

async function callOsrm(
  req: RoutingProxyRequest,
  baseUrl: string,
  timeoutMs: number,
  fetchImpl: typeof fetch,
): Promise<Omit<RoutingProxyResponse, "cache_hit">> {
  const options = normalizeOptions(req.options);
  const coords = [req.origin, ...(req.waypoints ?? []), req.destination]
    .map((pt) => `${pt.lng},${pt.lat}`)
    .join(";");

  const { excludeParam, unapplied } = computeOsrmExclusions(options);
  const params = new URLSearchParams({
    geometries: "polyline6",
    overview: "full",
  });
  if (excludeParam) {
    params.set("exclude", excludeParam);
  }

  const url = `${baseUrl.replace(/\/$/, "")}/route/v1/driving/${coords}?${params.toString()}`;
  const res = await fetchWithTimeout(url, { method: "GET" }, timeoutMs, fetchImpl);

  if (!res.ok) {
    throw new Error(`OSRM HTTP ${res.status}`);
  }

  const data = (await res.json()) as {
    code?: string;
    routes?: Array<{ geometry?: string; distance?: number; duration?: number }>;
  };

  const first = data.routes?.[0];
  if (
    data.code !== "Ok" ||
    !first ||
    typeof first.geometry !== "string" ||
    first.geometry.length === 0 ||
    typeof first.distance !== "number" ||
    typeof first.duration !== "number"
  ) {
    throw new Error("Invalid OSRM response structure");
  }

  return {
    polyline: first.geometry,
    distance_m: Math.max(0, Math.round(first.distance)),
    eta_sec: Math.max(0, Math.round(first.duration)),
    provider: "osrm",
    degraded: true,
    unapplied_exclusions: unapplied,
  };
}

export async function handleRoutingProxy(
  req: Request,
  deps: RoutingProxyDeps,
): Promise<Response> {
  const logger = deps.logger ?? createSafeLogger();

  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: CORS_HEADERS });
  }

  if (req.method !== "POST") {
    return errorJson("VALIDATION_ERROR", "Only POST is supported.");
  }

  const token = extractBearerToken(req);
  if (!token) {
    logger.warn("routing_proxy_missing_auth");
    return errorJson("UNAUTHORIZED", "Missing or invalid Authorization header.");
  }

  const userId = await deps.verifyUserJwt(token);
  if (!userId) {
    logger.warn("routing_proxy_invalid_jwt");
    return errorJson("UNAUTHORIZED", "Invalid or expired JWT.");
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return errorJson("VALIDATION_ERROR", "Invalid JSON body.");
  }

  const parsed = RoutingProxyRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return errorJson("VALIDATION_ERROR", "Invalid routing request payload.", {
      issues: parsed.error.issues.map((i) => ({
        path: i.path.join("."),
        message: i.message,
      })),
    });
  }

  const rateLimit = await deps.checkRateLimit(
    userId,
    "routing",
    ROUTING_RATE_LIMIT_PER_MIN,
  );
  if (!rateLimit.allowed) {
    logger.warn("routing_proxy_rate_limited", {
      current_count: rateLimit.current_count,
      limit: rateLimit.limit,
    });
    return errorJson(
      "RATE_LIMITED",
      "Se ha superado el límite de cálculo de rutas por minuto.",
      { retry_after_sec: rateLimit.retry_after_sec },
      { "Retry-After": String(rateLimit.retry_after_sec) },
    );
  }

  const cacheKey = await buildCacheKey(
    "routing",
    buildRoutingCachePayload(parsed.data),
  );
  const cached = await deps.getCache(cacheKey);
  if (cached) {
    const cachedParsed = RoutingProxyResponseSchema.safeParse({
      ...(cached as Record<string, unknown>),
      cache_hit: true,
    });
    if (cachedParsed.success) {
      logger.info("routing_proxy_cache_hit", {
        provider: cachedParsed.data.provider,
        mode: parsed.data.mode,
      });
      return jsonResponse(cachedParsed.data, 200, { "X-Cache": "HIT" });
    }
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const valhallaBaseUrl = deps.valhallaBaseUrl ?? "https://valhalla1.openstreetmap.de";
  const osrmBaseUrl = deps.osrmBaseUrl ?? "https://router.project-osrm.org";
  const timeoutMs = deps.timeoutMs ?? UPSTREAM_TIMEOUT_MS;

  let result: Omit<RoutingProxyResponse, "cache_hit"> | null = null;

  try {
    result = await callValhalla(parsed.data, valhallaBaseUrl, timeoutMs, fetchImpl);
  } catch (err) {
    logger.warn("routing_proxy_valhalla_failed_falling_back", {
      mode: parsed.data.mode,
      reason: err instanceof Error ? err.message : "unknown_error",
    });
  }

  if (!result) {
    try {
      result = await callOsrm(parsed.data, osrmBaseUrl, timeoutMs, fetchImpl);
    } catch (err) {
      logger.error("routing_proxy_all_upstreams_failed", {
        mode: parsed.data.mode,
        reason: err instanceof Error ? err.message : "unknown_error",
      });
      return errorJson(
        "UPSTREAM_ROUTING_ERROR",
        "Los proveedores de rutas no están disponibles temporalmente.",
      );
    }
  }

  const responsePayload = RoutingProxyResponseSchema.parse({
    ...result,
    cache_hit: false,
  });

  await deps.setCache(cacheKey, "routing", responsePayload, ROUTING_CACHE_TTL_SECONDS);

  logger.info("routing_proxy_completed", {
    provider: responsePayload.provider,
    degraded: responsePayload.degraded,
    mode: parsed.data.mode,
  });

  return jsonResponse(responsePayload, 200, { "X-Cache": "MISS" });
}

if (import.meta.main && typeof Deno !== "undefined" && typeof Deno.serve === "function") {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const supabaseServiceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const valhallaBaseUrl = Deno.env.get("VALHALLA_URL") ?? "https://valhalla1.openstreetmap.de";
  const osrmBaseUrl = Deno.env.get("OSRM_URL") ?? "https://router.project-osrm.org";

  Deno.serve(async (req: Request) => {
    const { createClient } = await import("npm:@supabase/supabase-js@^2.49.0");
    const adminClient = createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const deps: RoutingProxyDeps = {
      valhallaBaseUrl,
      osrmBaseUrl,
      async verifyUserJwt(bearerToken: string): Promise<string | null> {
        const client = createClient(supabaseUrl, supabaseAnonKey, {
          auth: { autoRefreshToken: false, persistSession: false },
        });
        const { data, error } = await client.auth.getUser(bearerToken);
        return error || !data.user ? null : data.user.id;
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
          throw new Error("Rate limit RPC failed");
        }
        return data as RateLimitResult;
      },
      async getCache(cacheKey) {
        const { data, error } = await adminClient.rpc("get_proxy_cache", {
          p_cache_key: cacheKey,
        });
        return error ? null : (data ?? null);
      },
      async setCache(cacheKey, endpoint, payload, ttlSeconds) {
        await adminClient.rpc("set_proxy_cache", {
          p_cache_key: cacheKey,
          p_endpoint: endpoint,
          p_payload: payload,
          p_ttl_seconds: ttlSeconds,
        });
      },
    };

    return handleRoutingProxy(req, deps);
  });
}
