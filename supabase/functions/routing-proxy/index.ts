import {
  decodePolyline6,
  encodePolyline6,
  type LatLng,
} from "@packride/geo-core";
import {
  RoutingMatrixRequestSchema,
  RoutingMatrixResponseSchema,
  RoutingProxyRequestSchema,
  RoutingProxyResponseSchema,
  type ExclusionKey,
  type RouteOptions,
  type RoutePoint,
  type RoutingMatrixRequest,
  type RoutingMatrixResponse,
  type RoutingProxyRequest,
  type RoutingProxyResponse,
} from "@packride/shared-types";
import {
  buildCacheKey,
  CORS_HEADERS,
  errorJson,
  extractBearerToken,
  jsonResponse,
  roundCoord,
  type RateLimitResult,
} from "../_shared/proxy-utils.ts";
import { createSafeLogger } from "../_shared/safe-logger.ts";

export const ROUTING_RATE_LIMIT_PER_MIN = 10;
export const ROUTING_CACHE_TTL_SECONDS = 900;
export const UPSTREAM_TIMEOUT_MS = 4000;
export const DETOUR_UPSTREAM_TIMEOUT_MS = 1800;
export const DETOUR_HEDGE_DELAY_MS = 200;
export const ORIGIN_HEADING_TOLERANCE_DEG = 60;
const HEADING_CACHE_BUCKET_DEG = 15;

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
  detourTimeoutMs?: number;
  detourHedgeDelayMs?: number;
  runInBackground?: (task: Promise<unknown>) => void;
  logger?: ReturnType<typeof createSafeLogger>;
}

function normalizeOptions(options?: RouteOptions): Required<RouteOptions> {
  return {
    avoid_tolls: Boolean(options?.avoid_tolls),
    avoid_highways: Boolean(options?.avoid_highways),
  };
}

function normalizePointForCache(pt: RoutePoint) {
  return { lat: roundCoord(pt.lat), lng: roundCoord(pt.lng) };
}

function normalizeHeadingDeg(heading?: number): number | undefined {
  if (typeof heading !== "number" || !Number.isFinite(heading)) {
    return undefined;
  }
  return ((heading % 360) + 360) % 360;
}

function quantizeHeadingForCache(heading?: number): number | null {
  const normalized = normalizeHeadingDeg(heading);
  if (normalized === undefined) {
    return null;
  }
  return (
    (Math.round(normalized / HEADING_CACHE_BUCKET_DEG) *
      HEADING_CACHE_BUCKET_DEG) %
    360
  );
}

function buildRoutingCachePayload(req: RoutingProxyRequest) {
  const options = normalizeOptions(req.options);
  return {
    mode: req.mode,
    origin: normalizePointForCache(req.origin),
    origin_heading_deg: quantizeHeadingForCache(req.origin_heading_deg),
    destination: normalizePointForCache(req.destination),
    waypoints: (req.waypoints ?? []).map(normalizePointForCache),
    options: {
      avoid_highways: options.avoid_highways,
      avoid_tolls: options.avoid_tolls,
    },
  };
}

async function fetchWithTimeoutAndSignal(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  fetchImpl: typeof fetch,
  externalSignal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();

  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timeoutId);
      throw new Error("Request aborted");
    }
    externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }

  try {
    return await fetchImpl(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}

function scheduleBackgroundTask(
  task: Promise<unknown>,
  runInBackground: ((task: Promise<unknown>) => void) | undefined,
  logger: ReturnType<typeof createSafeLogger>,
  label: string,
): void {
  const safeTask = task.catch((err) => {
    logger.warn(label, {
      reason: err instanceof Error ? err.message : "unknown_error",
    });
  });

  if (runInBackground) {
    runInBackground(safeTask);
    return;
  }

  const edgeRuntime = (
    globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }
  ).EdgeRuntime;
  if (typeof edgeRuntime?.waitUntil === "function") {
    edgeRuntime.waitUntil(safeTask);
  }
}

async function callValhalla(
  req: RoutingProxyRequest,
  baseUrl: string,
  timeoutMs: number,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<Omit<RoutingProxyResponse, "cache_hit">> {
  const options = normalizeOptions(req.options);
  const originHeading = normalizeHeadingDeg(req.origin_heading_deg);
  const locations = [
    req.origin,
    ...(req.waypoints ?? []),
    req.destination,
  ].map((pt, idx) => {
    const loc: {
      lat: number;
      lon: number;
      heading?: number;
      heading_tolerance?: number;
    } = { lat: pt.lat, lon: pt.lng };
    if (idx === 0 && originHeading !== undefined) {
      loc.heading = originHeading;
      loc.heading_tolerance = ORIGIN_HEADING_TOLERANCE_DEG;
    }
    return loc;
  });

  const motorcycleOptions: Record<string, number> = {};
  if (options.avoid_tolls) {
    motorcycleOptions.use_tolls = 0;
  }
  if (options.avoid_highways) {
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

  const res = await fetchWithTimeoutAndSignal(
    `${baseUrl.replace(/\/$/, "")}/route`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    timeoutMs,
    fetchImpl,
    signal,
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
  signal?: AbortSignal,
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
  const originHeading = normalizeHeadingDeg(req.origin_heading_deg);
  if (originHeading !== undefined) {
    const roundedHeading = Math.round(originHeading) % 360;
    const totalPoints = 2 + (req.waypoints?.length ?? 0);
    const bearings = [
      `${roundedHeading},${ORIGIN_HEADING_TOLERANCE_DEG}`,
      ...Array.from({ length: totalPoints - 1 }, () => ""),
    ].join(";");
    params.set("bearings", bearings);
    params.set("continue_straight", "true");
  }

  const url = `${baseUrl.replace(/\/$/, "")}/route/v1/driving/${coords}?${params.toString()}`;
  const res = await fetchWithTimeoutAndSignal(
    url,
    { method: "GET" },
    timeoutMs,
    fetchImpl,
    signal,
  );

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

async function resolveHedgedDetourRoute(
  req: RoutingProxyRequest,
  valhallaBaseUrl: string,
  osrmBaseUrl: string,
  timeoutMs: number,
  hedgeDelayMs: number,
  fetchImpl: typeof fetch,
  logger: ReturnType<typeof createSafeLogger>,
): Promise<Omit<RoutingProxyResponse, "cache_hit"> | null> {
  const valhallaController = new AbortController();
  const osrmController = new AbortController();

  return await new Promise<Omit<RoutingProxyResponse, "cache_hit"> | null>((resolve) => {
    let settled = false;
    let hedgeTimer: ReturnType<typeof setTimeout> | null = null;
    let osrmStarted = false;
    let valhallaFailed = false;
    let osrmFailed = false;

    const clearHedgeTimer = () => {
      if (hedgeTimer !== null) {
        clearTimeout(hedgeTimer);
        hedgeTimer = null;
      }
    };

    const finishSuccess = (
      result: Omit<RoutingProxyResponse, "cache_hit">,
      winner: "valhalla" | "osrm",
    ) => {
      if (settled) {
        return;
      }
      settled = true;
      clearHedgeTimer();
      if (winner === "valhalla") {
        osrmController.abort();
      } else {
        valhallaController.abort();
      }
      resolve(result);
    };

    const finishIfBothFailed = () => {
      if (settled) {
        return;
      }
      if (valhallaFailed && osrmFailed) {
        settled = true;
        clearHedgeTimer();
        resolve(null);
      }
    };

    const startOsrm = () => {
      if (settled || osrmStarted) {
        return;
      }
      osrmStarted = true;
      clearHedgeTimer();
      callOsrm(req, osrmBaseUrl, timeoutMs, fetchImpl, osrmController.signal)
        .then((res) => finishSuccess(res, "osrm"))
        .catch((err) => {
          osrmFailed = true;
          if (!settled) {
            logger.warn("routing_proxy_osrm_hedge_failed", {
              mode: req.mode,
              reason: err instanceof Error ? err.message : "unknown_error",
            });
            finishIfBothFailed();
          }
        });
    };

    // Start Valhalla immediately; hedge with OSRM after `hedgeDelayMs` or immediately on failure.
    if (hedgeDelayMs <= 0) {
      startOsrm();
    } else {
      hedgeTimer = setTimeout(() => {
        startOsrm();
      }, hedgeDelayMs);
    }

    callValhalla(req, valhallaBaseUrl, timeoutMs, fetchImpl, valhallaController.signal)
      .then((res) => finishSuccess(res, "valhalla"))
      .catch((err) => {
        valhallaFailed = true;
        if (!settled) {
          logger.warn("routing_proxy_valhalla_failed_falling_back", {
            mode: req.mode,
            reason: err instanceof Error ? err.message : "unknown_error",
          });
          startOsrm();
          finishIfBothFailed();
        }
      });
  });
}

function buildRoutingMatrixCachePayload(req: RoutingMatrixRequest) {
  const options = normalizeOptions(req.options);
  const targets = [...req.targets]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((t) => ({ id: t.id, lat: roundCoord(t.lat), lng: roundCoord(t.lng) }));
  return {
    kind: "matrix",
    origin: normalizePointForCache({ ...req.origin, label: req.origin.label ?? "origin" }),
    origin_heading_deg: quantizeHeadingForCache(req.origin_heading_deg),
    targets,
    options: {
      avoid_highways: options.avoid_highways,
      avoid_tolls: options.avoid_tolls,
    },
  };
}

async function callValhallaMatrix(
  req: RoutingMatrixRequest,
  baseUrl: string,
  timeoutMs: number,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<Omit<RoutingMatrixResponse, "cache_hit">> {
  const options = normalizeOptions(req.options);
  const originHeading = normalizeHeadingDeg(req.origin_heading_deg);
  const source: {
    lat: number;
    lon: number;
    heading?: number;
    heading_tolerance?: number;
  } = { lat: req.origin.lat, lon: req.origin.lng };
  if (originHeading !== undefined) {
    source.heading = originHeading;
    source.heading_tolerance = ORIGIN_HEADING_TOLERANCE_DEG;
  }

  const motorcycleOptions: Record<string, number> = {};
  if (options.avoid_tolls) {
    motorcycleOptions.use_tolls = 0;
  }
  if (options.avoid_highways) {
    motorcycleOptions.use_highways = 0;
  }

  const body = {
    sources: [source],
    targets: req.targets.map((t) => ({ lat: t.lat, lon: t.lng })),
    costing: "motorcycle",
    costing_options: {
      motorcycle: motorcycleOptions,
    },
    units: "kilometers",
  };

  const res = await fetchWithTimeoutAndSignal(
    `${baseUrl.replace(/\/$/, "")}/sources_to_targets`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    timeoutMs,
    fetchImpl,
    signal,
  );

  if (!res.ok) {
    throw new Error(`Valhalla matrix HTTP ${res.status}`);
  }

  const data = (await res.json()) as {
    sources_to_targets?: Array<Array<{ distance?: number | null; time?: number | null }>>;
  };

  const row = data.sources_to_targets?.[0];
  if (!Array.isArray(row) || row.length !== req.targets.length) {
    throw new Error("Invalid Valhalla matrix response structure");
  }

  return {
    results: req.targets.map((target, idx) => {
      const cell = row[idx];
      const distKm = cell?.distance;
      const timeSec = cell?.time;
      return {
        id: target.id,
        distance_m:
          typeof distKm === "number" && Number.isFinite(distKm) && distKm >= 0
            ? Math.max(0, Math.round(distKm * 1000))
            : null,
        duration_sec:
          typeof timeSec === "number" && Number.isFinite(timeSec) && timeSec >= 0
            ? Math.max(0, Math.round(timeSec))
            : null,
      };
    }),
    provider: "valhalla",
    degraded: false,
  };
}

async function callOsrmMatrix(
  req: RoutingMatrixRequest,
  baseUrl: string,
  timeoutMs: number,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<Omit<RoutingMatrixResponse, "cache_hit">> {
  const coords = [req.origin, ...req.targets]
    .map((pt) => `${pt.lng},${pt.lat}`)
    .join(";");
  const destinations = req.targets.map((_, i) => String(i + 1)).join(";");

  const params = new URLSearchParams({
    sources: "0",
    destinations,
    annotations: "distance,duration",
  });
  const originHeading = normalizeHeadingDeg(req.origin_heading_deg);
  if (originHeading !== undefined) {
    const roundedHeading = Math.round(originHeading) % 360;
    const bearings = [
      `${roundedHeading},${ORIGIN_HEADING_TOLERANCE_DEG}`,
      ...Array.from({ length: req.targets.length }, () => ""),
    ].join(";");
    params.set("bearings", bearings);
  }

  const url = `${baseUrl.replace(/\/$/, "")}/table/v1/driving/${coords}?${params.toString()}`;
  const res = await fetchWithTimeoutAndSignal(
    url,
    { method: "GET" },
    timeoutMs,
    fetchImpl,
    signal,
  );

  if (!res.ok) {
    throw new Error(`OSRM matrix HTTP ${res.status}`);
  }

  const data = (await res.json()) as {
    code?: string;
    distances?: Array<Array<number | null>>;
    durations?: Array<Array<number | null>>;
  };

  const distRow = data.distances?.[0];
  const durRow = data.durations?.[0];
  if (
    data.code !== "Ok" ||
    !Array.isArray(distRow) ||
    !Array.isArray(durRow) ||
    distRow.length !== req.targets.length ||
    durRow.length !== req.targets.length
  ) {
    throw new Error("Invalid OSRM matrix response structure");
  }

  return {
    results: req.targets.map((target, idx) => {
      const distM = distRow[idx];
      const durSec = durRow[idx];
      return {
        id: target.id,
        distance_m:
          typeof distM === "number" && Number.isFinite(distM) && distM >= 0
            ? Math.max(0, Math.round(distM))
            : null,
        duration_sec:
          typeof durSec === "number" && Number.isFinite(durSec) && durSec >= 0
            ? Math.max(0, Math.round(durSec))
            : null,
      };
    }),
    provider: "osrm",
    degraded: true,
  };
}

async function handleMatrixRequest(
  req: RoutingMatrixRequest,
  userId: string,
  deps: RoutingProxyDeps,
  logger: ReturnType<typeof createSafeLogger>,
): Promise<Response> {
  const cacheKey = await buildCacheKey(
    "routing",
    buildRoutingMatrixCachePayload(req),
  );

  const [rateLimit, cached] = await Promise.all([
    deps.checkRateLimit(userId, "routing", ROUTING_RATE_LIMIT_PER_MIN),
    deps.getCache(cacheKey),
  ]);

  if (!rateLimit.allowed) {
    logger.warn("routing_proxy_rate_limited", {
      current_count: rateLimit.current_count,
      limit: rateLimit.limit,
      kind: "matrix",
    });
    return errorJson(
      "RATE_LIMITED",
      "Se ha superado el límite de cálculo de rutas por minuto.",
      { retry_after_sec: rateLimit.retry_after_sec },
      { "Retry-After": String(rateLimit.retry_after_sec) },
    );
  }

  if (cached) {
    const cachedParsed = RoutingMatrixResponseSchema.safeParse({
      ...(cached as Record<string, unknown>),
      cache_hit: true,
    });
    if (cachedParsed.success) {
      logger.info("routing_proxy_matrix_cache_hit", {
        provider: cachedParsed.data.provider,
        targets: req.targets.length,
      });
      return jsonResponse(cachedParsed.data, 200, { "X-Cache": "HIT" });
    }
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const valhallaBaseUrl = deps.valhallaBaseUrl ?? "https://valhalla1.openstreetmap.de";
  const osrmBaseUrl = deps.osrmBaseUrl ?? "https://router.project-osrm.org";
  const timeoutMs = deps.timeoutMs ?? UPSTREAM_TIMEOUT_MS;

  let result: Omit<RoutingMatrixResponse, "cache_hit"> | null = null;
  try {
    result = await callValhallaMatrix(req, valhallaBaseUrl, timeoutMs, fetchImpl);
  } catch (err) {
    logger.warn("routing_proxy_matrix_valhalla_failed_falling_back", {
      reason: err instanceof Error ? err.message : "unknown_error",
    });
  }

  if (!result) {
    try {
      result = await callOsrmMatrix(req, osrmBaseUrl, timeoutMs, fetchImpl);
    } catch (err) {
      logger.error("routing_proxy_matrix_all_upstreams_failed", {
        reason: err instanceof Error ? err.message : "unknown_error",
      });
    }
  }

  if (!result) {
    return errorJson(
      "UPSTREAM_ROUTING_ERROR",
      "Los proveedores de rutas no están disponibles temporalmente.",
    );
  }

  const responsePayload = RoutingMatrixResponseSchema.parse({
    ...result,
    cache_hit: false,
  });

  scheduleBackgroundTask(
    deps.setCache(cacheKey, "routing", responsePayload, ROUTING_CACHE_TTL_SECONDS),
    deps.runInBackground,
    logger,
    "routing_proxy_matrix_cache_write_failed",
  );

  logger.info("routing_proxy_matrix_completed", {
    provider: responsePayload.provider,
    degraded: responsePayload.degraded,
    targets: req.targets.length,
  });

  return jsonResponse(responsePayload, 200, { "X-Cache": "MISS" });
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

  // Parse body in parallel with JWT verification to avoid a serial roundtrip.
  const [userId, bodyResult] = await Promise.all([
    deps.verifyUserJwt(token),
    req
      .json()
      .then((value) => ({ ok: true as const, value }))
      .catch(() => ({ ok: false as const })),
  ]);

  if (!userId) {
    logger.warn("routing_proxy_invalid_jwt");
    return errorJson("UNAUTHORIZED", "Invalid or expired JWT.");
  }

  if (!bodyResult.ok) {
    return errorJson("VALIDATION_ERROR", "Invalid JSON body.");
  }

  if (
    bodyResult.value !== null &&
    typeof bodyResult.value === "object" &&
    "targets" in bodyResult.value
  ) {
    const matrixParsed = RoutingMatrixRequestSchema.safeParse(bodyResult.value);
    if (!matrixParsed.success) {
      return errorJson("VALIDATION_ERROR", "Invalid routing matrix payload.", {
        issues: matrixParsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      });
    }
    return handleMatrixRequest(matrixParsed.data, userId, deps, logger);
  }

  const parsed = RoutingProxyRequestSchema.safeParse(bodyResult.value);
  if (!parsed.success) {
    return errorJson("VALIDATION_ERROR", "Invalid routing request payload.", {
      issues: parsed.error.issues.map((i) => ({
        path: i.path.join("."),
        message: i.message,
      })),
    });
  }

  const cacheKey = await buildCacheKey(
    "routing",
    buildRoutingCachePayload(parsed.data),
  );

  // Run rate-limit check and cache lookup concurrently to save a full DB roundtrip.
  const [rateLimit, cached] = await Promise.all([
    deps.checkRateLimit(userId, "routing", ROUTING_RATE_LIMIT_PER_MIN),
    deps.getCache(cacheKey),
  ]);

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
  const timeoutMs =
    parsed.data.mode === "detour_check"
      ? (deps.detourTimeoutMs ?? DETOUR_UPSTREAM_TIMEOUT_MS)
      : (deps.timeoutMs ?? UPSTREAM_TIMEOUT_MS);

  let result: Omit<RoutingProxyResponse, "cache_hit"> | null = null;

  if (parsed.data.mode === "detour_check") {
    const hedgeDelayMs = deps.detourHedgeDelayMs ?? DETOUR_HEDGE_DELAY_MS;
    result = await resolveHedgedDetourRoute(
      parsed.data,
      valhallaBaseUrl,
      osrmBaseUrl,
      timeoutMs,
      hedgeDelayMs,
      fetchImpl,
      logger,
    );
  } else {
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
      }
    }
  }

  if (!result) {
    logger.error("routing_proxy_all_upstreams_failed", {
      mode: parsed.data.mode,
      reason: "no_upstream_succeeded",
    });
    return errorJson(
      "UPSTREAM_ROUTING_ERROR",
      "Los proveedores de rutas no están disponibles temporalmente.",
    );
  }

  const responsePayload = RoutingProxyResponseSchema.parse({
    ...result,
    cache_hit: false,
  });

  // Do not block the HTTP response on cache persistence.
  scheduleBackgroundTask(
    deps.setCache(cacheKey, "routing", responsePayload, ROUTING_CACHE_TTL_SECONDS),
    deps.runInBackground,
    logger,
    "routing_proxy_cache_write_failed",
  );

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

  // Hoist Supabase client initialization to module scope so warm isolates reuse connections.
  const { createClient } = await import("npm:@supabase/supabase-js@^2.49.0");
  const adminClient = createClient(supabaseUrl, supabaseServiceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const authClient = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const sharedDeps: RoutingProxyDeps = {
    valhallaBaseUrl,
    osrmBaseUrl,
    async verifyUserJwt(bearerToken: string): Promise<string | null> {
      const { data, error } = await authClient.auth.getUser(bearerToken);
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

  Deno.serve((req: Request) => handleRoutingProxy(req, sharedDeps));
}
