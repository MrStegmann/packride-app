import {
  GeocodingProxyQuerySchema,
  GeocodingProxyResponseSchema,
  type GeocodingSuggestion,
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

export const GEOCODING_RATE_LIMIT_PER_MIN = 20;
export const GEOCODING_CACHE_TTL_SECONDS = 900;
export const GEOCODING_TIMEOUT_MS = 3000;

export interface GeocodingProxyDeps {
  verifyUserJwt(bearerToken: string): Promise<string | null>;
  checkRateLimit(
    userId: string,
    endpoint: "geocoding",
    limit: number,
  ): Promise<RateLimitResult>;
  getCache(cacheKey: string): Promise<unknown | null>;
  setCache(
    cacheKey: string,
    endpoint: "geocoding",
    payload: unknown,
    ttlSeconds: number,
  ): Promise<void>;
  fetchImpl?: typeof fetch;
  photonBaseUrl?: string;
  timeoutMs?: number;
  logger?: ReturnType<typeof createSafeLogger>;
}

interface PhotonFeature {
  geometry?: {
    coordinates?: [number, number];
  };
  properties?: {
    osm_type?: string;
    osm_id?: number;
    name?: string;
    street?: string;
    city?: string;
    state?: string;
    country?: string;
  };
}

function parseOptionalNumber(raw: string | null): number | undefined {
  if (raw === null || raw.trim() === "") {
    return undefined;
  }
  const num = Number(raw);
  return Number.isFinite(num) ? num : Number.NaN;
}

function mapPhotonFeature(feature: PhotonFeature, index: number): GeocodingSuggestion | null {
  const coords = feature.geometry?.coordinates;
  if (!coords || coords.length < 2) {
    return null;
  }
  const [lng, lat] = coords;
  if (
    typeof lat !== "number" ||
    typeof lng !== "number" ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng)
  ) {
    return null;
  }

  const p = feature.properties ?? {};
  const labelParts = [p.name ?? p.street, p.city, p.state, p.country].filter(
    (part): part is string => typeof part === "string" && part.trim().length > 0,
  );
  const label =
    labelParts.length > 0
      ? Array.from(new Set(labelParts)).join(", ")
      : `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

  const id =
    p.osm_type && p.osm_id !== undefined
      ? `photon:${p.osm_type}:${p.osm_id}`
      : `photon:idx:${index}`;

  return {
    id,
    label,
    lat,
    lng,
    ...(p.city ? { city: p.city } : {}),
    ...(p.state ? { region: p.state } : {}),
    ...(p.country ? { country: p.country } : {}),
  };
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError");
}

export async function handleGeocodingProxy(
  req: Request,
  deps: GeocodingProxyDeps,
): Promise<Response> {
  const logger = deps.logger ?? createSafeLogger();

  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: CORS_HEADERS });
  }

  if (req.method !== "GET") {
    return errorJson("VALIDATION_ERROR", "Only GET is supported.");
  }

  const token = extractBearerToken(req);
  if (!token) {
    logger.warn("geocoding_proxy_missing_auth");
    return errorJson("UNAUTHORIZED", "Missing or invalid Authorization header.");
  }

  const userId = await deps.verifyUserJwt(token);
  if (!userId) {
    logger.warn("geocoding_proxy_invalid_jwt");
    return errorJson("UNAUTHORIZED", "Invalid or expired JWT.");
  }

  const url = new URL(req.url);
  const rawLimit = parseOptionalNumber(url.searchParams.get("limit"));
  const rawQuery = {
    q: url.searchParams.get("q") ?? "",
    lat: parseOptionalNumber(url.searchParams.get("lat")),
    lng: parseOptionalNumber(url.searchParams.get("lng")),
    limit: rawLimit === undefined ? 5 : rawLimit,
  };

  const parsed = GeocodingProxyQuerySchema.safeParse(rawQuery);
  if (!parsed.success) {
    logger.warn("geocoding_proxy_validation_error", {
      issue_count: parsed.error.issues.length,
    });
    return errorJson("VALIDATION_ERROR", "Invalid geocoding query parameters.", {
      issues: parsed.error.issues.map((i) => ({
        path: i.path.join("."),
        message: i.message,
      })),
    });
  }

  const rateLimit = await deps.checkRateLimit(
    userId,
    "geocoding",
    GEOCODING_RATE_LIMIT_PER_MIN,
  );
  if (!rateLimit.allowed) {
    logger.warn("geocoding_proxy_rate_limited", {
      current_count: rateLimit.current_count,
      limit: rateLimit.limit,
    });
    return errorJson(
      "RATE_LIMITED",
      "Se ha superado el límite de búsquedas de lugares por minuto.",
      { retry_after_sec: rateLimit.retry_after_sec },
      { "Retry-After": String(rateLimit.retry_after_sec) },
    );
  }

  const cachePayload = {
    q_norm: parsed.data.q.toLowerCase().trim(),
    lat: parsed.data.lat !== undefined ? roundCoord(parsed.data.lat) : null,
    lng: parsed.data.lng !== undefined ? roundCoord(parsed.data.lng) : null,
    limit: parsed.data.limit,
  };
  const cacheKey = await buildCacheKey("geocoding", cachePayload);
  const cached = await deps.getCache(cacheKey);
  if (cached) {
    const cachedParsed = GeocodingProxyResponseSchema.safeParse({
      ...(cached as Record<string, unknown>),
      cache_hit: true,
    });
    if (cachedParsed.success) {
      logger.info("geocoding_proxy_cache_hit", {
        result_count: cachedParsed.data.results.length,
      });
      return jsonResponse(cachedParsed.data, 200, { "X-Cache": "HIT" });
    }
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const photonBaseUrl = deps.photonBaseUrl ?? "https://photon.komoot.io/api/";
  const timeoutMs = deps.timeoutMs ?? GEOCODING_TIMEOUT_MS;

  const photonUrl = new URL(photonBaseUrl);
  photonUrl.searchParams.set("q", parsed.data.q);
  photonUrl.searchParams.set("limit", String(parsed.data.limit));
  if (parsed.data.lat !== undefined && parsed.data.lng !== undefined) {
    photonUrl.searchParams.set("lat", String(parsed.data.lat));
    photonUrl.searchParams.set("lon", String(parsed.data.lng));
  }

  let upstreamRes: Response;
  try {
    upstreamRes = await fetchWithTimeout(
      photonUrl.toString(),
      {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": "PackRide/1.0 (https://packride.app)",
        },
      },
      timeoutMs,
      fetchImpl,
    );
  } catch (err) {
    if (isAbortError(err)) {
      logger.warn("geocoding_proxy_upstream_timeout", { timeout_ms: timeoutMs });
      return errorJson(
        "UPSTREAM_TIMEOUT",
        "La búsqueda de lugares superó el tiempo máximo de espera.",
      );
    }
    logger.error("geocoding_proxy_upstream_error", { status: "network_error" });
    return errorJson(
      "UPSTREAM_ROUTING_ERROR",
      "El servicio de geocodificación no está disponible temporalmente.",
    );
  }

  if (!upstreamRes.ok) {
    logger.error("geocoding_proxy_upstream_http_error", { status: upstreamRes.status });
    return errorJson(
      "UPSTREAM_ROUTING_ERROR",
      "El servicio de geocodificación devolvió un error inesperado.",
    );
  }

  const body = (await upstreamRes.json()) as { features?: PhotonFeature[] };
  const results = (body.features ?? [])
    .map(mapPhotonFeature)
    .filter((item): item is GeocodingSuggestion => item !== null)
    .slice(0, parsed.data.limit);

  const responsePayload = GeocodingProxyResponseSchema.parse({
    results,
    cache_hit: false,
  });

  await deps.setCache(cacheKey, "geocoding", responsePayload, GEOCODING_CACHE_TTL_SECONDS);

  logger.info("geocoding_proxy_completed", {
    result_count: responsePayload.results.length,
  });

  return jsonResponse(responsePayload, 200, { "X-Cache": "MISS" });
}

if (import.meta.main && typeof Deno !== "undefined" && typeof Deno.serve === "function") {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const supabaseServiceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const photonBaseUrl = Deno.env.get("PHOTON_URL") ?? "https://photon.komoot.io/api/";

  Deno.serve(async (req: Request) => {
    const { createClient } = await import("npm:@supabase/supabase-js@^2.49.0");
    const adminClient = createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const deps: GeocodingProxyDeps = {
      photonBaseUrl,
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

    return handleGeocodingProxy(req, deps);
  });
}
