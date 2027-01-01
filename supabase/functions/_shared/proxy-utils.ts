import {
  createErrorResponse,
  getErrorHttpStatus,
  type ErrorCode,
} from "@packride/shared-types";

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

export function jsonResponse(
  body: unknown,
  status: number,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

export function errorJson(
  code: ErrorCode,
  message: string,
  details: Record<string, unknown> = {},
  extraHeaders: Record<string, string> = {},
): Response {
  return jsonResponse(
    createErrorResponse(code, message, details),
    getErrorHttpStatus(code),
    extraHeaders,
  );
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  return token.length > 0 ? token : null;
}

export function roundCoord(value: number, decimals = 5): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Generates a deterministic SHA-256 cache key scoped by endpoint.
 * Never embeds plain-text user search queries (`q`) in the key.
 */
export async function buildCacheKey(
  endpoint: "routing" | "geocoding" | "pois_osm" | "pois_fuel_es",
  normalizedPayload: unknown,
): Promise<string> {
  const digest = await sha256Hex(`${endpoint}:${JSON.stringify(normalizedPayload)}`);
  return `${endpoint}:${digest}`;
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

export interface RateLimitResult {
  allowed: boolean;
  current_count: number;
  limit: number;
  retry_after_sec: number;
}
