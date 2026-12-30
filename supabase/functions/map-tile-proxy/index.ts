import {
  CORS_HEADERS,
  errorJson,
  extractBearerToken,
  fetchWithTimeout,
} from "../_shared/proxy-utils.ts";
import { createSafeLogger } from "../_shared/safe-logger.ts";

export const MAP_TILE_UPSTREAM_TIMEOUT_MS = 5000;
const ALLOWED_MAPTILER_HOST = "api.maptiler.com";
const ALLOWED_RESOURCE_PREFIXES = ["/fonts/", "/maps/", "/resources/"];

export interface MapTileProxyDeps {
  verifyUserJwt(bearerToken: string): Promise<string | null>;
  getMapTilerApiKey(): string | null;
  getProxyPublicBaseUrl(req: Request): string;
  fetchImpl?: typeof fetch;
  logger?: ReturnType<typeof createSafeLogger>;
}

function rewriteStyleUrls(
  rawStyle: unknown,
  proxyBaseUrl: string,
  apiKey: string,
): unknown {
  const escapedKey = apiKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const keyParamRegex = new RegExp(`([?&])key=${escapedKey}(&?)`, "g");

  const transformString = (value: string): string => {
    const cleaned = value
      .replace(keyParamRegex, (_match, prefix: string, trailing: string) => {
        if (prefix === "?" && trailing === "&") return "?";
        if (trailing === "&") return prefix;
        return "";
      })
      .replace(/[?&]$/, "");

    if (!cleaned.startsWith(`https://${ALLOWED_MAPTILER_HOST}/`)) {
      return cleaned;
    }

    const parsed = new URL(cleaned);
    const decodedPathname = decodeURIComponent(parsed.pathname);
    const tileMatch = /^\/tiles\/[^/]+\/(\{z\}|\d+)\/(\{x\}|\d+)\/(\{y\}|\d+)\.pbf$/i.exec(
      decodedPathname,
    );
    if (tileMatch) {
      return `${proxyBaseUrl}/tiles/${tileMatch[1]}/${tileMatch[2]}/${tileMatch[3]}.pbf`;
    }

    return `${proxyBaseUrl}/resource?path=${encodeURIComponent(`${parsed.pathname}${parsed.search}`)}`;
  };

  const walk = (node: unknown): unknown => {
    if (typeof node === "string") {
      return transformString(node);
    }
    if (Array.isArray(node)) {
      return node.map(walk);
    }
    if (node && typeof node === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        out[k] = walk(v);
      }
      return out;
    }
    return node;
  };

  return walk(rawStyle);
}

function isAllowedResourcePath(pathValue: string): boolean {
  if (!pathValue.startsWith("/") || pathValue.includes("..")) {
    return false;
  }
  return ALLOWED_RESOURCE_PREFIXES.some((prefix) => pathValue.startsWith(prefix));
}

export async function handleMapTileProxy(
  req: Request,
  deps: MapTileProxyDeps,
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
    logger.warn("map_tile_proxy_missing_auth");
    return errorJson("UNAUTHORIZED", "Missing or invalid Authorization header.");
  }

  const userId = await deps.verifyUserJwt(token);
  if (!userId) {
    logger.warn("map_tile_proxy_invalid_jwt");
    return errorJson("UNAUTHORIZED", "Invalid or expired JWT.");
  }

  const apiKey = deps.getMapTilerApiKey();
  if (!apiKey) {
    logger.error("map_tile_proxy_missing_secret");
    return errorJson(
      "UPSTREAM_ROUTING_ERROR",
      "El respaldo de mapas no está configurado.",
    );
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const reqUrl = new URL(req.url);
  const subPath = reqUrl.pathname.replace(/^.*\/map-tile-proxy/, "") || "/";
  const proxyBaseUrl = deps.getProxyPublicBaseUrl(req).replace(/\/$/, "");

  try {
    if (subPath === "/style") {
      const upstreamUrl = `https://${ALLOWED_MAPTILER_HOST}/maps/streets-v2/style.json?key=${encodeURIComponent(apiKey)}`;
      const res = await fetchWithTimeout(
        upstreamUrl,
        { method: "GET" },
        MAP_TILE_UPSTREAM_TIMEOUT_MS,
        fetchImpl,
      );
      if (!res.ok) {
        return errorJson("UPSTREAM_ROUTING_ERROR", "No se pudo obtener el estilo de respaldo.");
      }
      const rawStyle = await res.json();
      const rewritten = rewriteStyleUrls(rawStyle, proxyBaseUrl, apiKey);
      return new Response(JSON.stringify(rewritten), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "public, max-age=3600",
          ...CORS_HEADERS,
        },
      });
    }

    const tileMatch = /^\/tiles\/(\d+)\/(\d+)\/(\d+)\.pbf$/i.exec(subPath);
    if (tileMatch) {
      const [, z, x, y] = tileMatch;
      const upstreamUrl = `https://${ALLOWED_MAPTILER_HOST}/tiles/v3/${z}/${x}/${y}.pbf?key=${encodeURIComponent(apiKey)}`;
      const res = await fetchWithTimeout(
        upstreamUrl,
        { method: "GET" },
        MAP_TILE_UPSTREAM_TIMEOUT_MS,
        fetchImpl,
      );
      if (!res.ok) {
        return errorJson("UPSTREAM_ROUTING_ERROR", "No se pudo obtener la tesela de respaldo.");
      }
      const buf = await res.arrayBuffer();
      return new Response(buf, {
        status: 200,
        headers: {
          "Content-Type": res.headers.get("Content-Type") ?? "application/x-protobuf",
          "Cache-Control": "public, max-age=86400",
          ...CORS_HEADERS,
        },
      });
    }

    if (subPath === "/resource") {
      const rawPath = reqUrl.searchParams.get("path") ?? "";
      if (!isAllowedResourcePath(rawPath)) {
        return errorJson("VALIDATION_ERROR", "Ruta de recurso no permitida.");
      }
      const upstreamUrl = new URL(rawPath, `https://${ALLOWED_MAPTILER_HOST}`);
      if (upstreamUrl.hostname !== ALLOWED_MAPTILER_HOST) {
        return errorJson("VALIDATION_ERROR", "Host de recurso no permitido.");
      }
      upstreamUrl.searchParams.set("key", apiKey);

      const res = await fetchWithTimeout(
        upstreamUrl.toString(),
        { method: "GET" },
        MAP_TILE_UPSTREAM_TIMEOUT_MS,
        fetchImpl,
      );
      if (!res.ok) {
        return errorJson("UPSTREAM_ROUTING_ERROR", "No se pudo obtener el recurso de respaldo.");
      }
      const buf = await res.arrayBuffer();
      return new Response(buf, {
        status: 200,
        headers: {
          "Content-Type": res.headers.get("Content-Type") ?? "application/octet-stream",
          "Cache-Control": "public, max-age=86400",
          ...CORS_HEADERS,
        },
      });
    }

    return errorJson("VALIDATION_ERROR", "Subruta no soportada en map-tile-proxy.");
  } catch {
    logger.error("map_tile_proxy_upstream_error", { sub_path: subPath });
    return errorJson(
      "UPSTREAM_ROUTING_ERROR",
      "El respaldo de mapas no está disponible temporalmente.",
    );
  }
}

if (import.meta.main && typeof Deno !== "undefined" && typeof Deno.serve === "function") {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

  Deno.serve(async (req: Request) => {
    const { createClient } = await import("npm:@supabase/supabase-js@^2.49.0");

    const deps: MapTileProxyDeps = {
      async verifyUserJwt(bearerToken: string): Promise<string | null> {
        const client = createClient(supabaseUrl, supabaseAnonKey, {
          auth: { autoRefreshToken: false, persistSession: false },
        });
        const { data, error } = await client.auth.getUser(bearerToken);
        return error || !data.user ? null : data.user.id;
      },
      getMapTilerApiKey() {
        return Deno.env.get("MAPTILER_API_KEY") ?? null;
      },
      getProxyPublicBaseUrl() {
        return `${supabaseUrl.replace(/\/$/, "")}/functions/v1/map-tile-proxy`;
      },
    };

    return handleMapTileProxy(req, deps);
  });
}
