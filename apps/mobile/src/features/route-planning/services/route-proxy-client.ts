import {
  ErrorResponseSchema,
  GeocodingProxyResponseSchema,
  RoutingMatrixRequestSchema,
  RoutingMatrixResponseSchema,
  RoutingProxyRequestSchema,
  RoutingProxyResponseSchema,
  type ErrorCode,
  type GeocodingProxyResponse,
  type RoutingMatrixRequest,
  type RoutingMatrixResponse,
  type RoutingProxyRequest,
  type RoutingProxyResponse,
} from "@packride/shared-types";
import { getSupabaseClient } from "../../auth/services/supabase-client.ts";

export class RouteProxyError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: Record<string, unknown>;

  constructor(
    code: ErrorCode,
    message: string,
    status: number,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "RouteProxyError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface RouteProxyClientDeps {
  getFunctionsBaseUrl(): string;
  getAccessToken(): Promise<string | null>;
  fetchImpl?: typeof fetch;
}

export interface GeocodingRequestParams {
  q: string;
  lat?: number;
  lng?: number;
  limit?: number;
}

export interface RouteProxyClient {
  calculateRoute(
    payload: RoutingProxyRequest,
    signal?: AbortSignal,
  ): Promise<RoutingProxyResponse>;
  calculateRouteDistances(
    payload: RoutingMatrixRequest,
    signal?: AbortSignal,
  ): Promise<RoutingMatrixResponse>;
  searchPlaces(
    params: GeocodingRequestParams,
    signal?: AbortSignal,
  ): Promise<GeocodingProxyResponse>;
}

async function parseErrorResponse(res: Response): Promise<RouteProxyError> {
  try {
    const json = await res.json();
    const parsed = ErrorResponseSchema.safeParse(json);
    if (parsed.success) {
      return new RouteProxyError(
        parsed.data.error.code,
        parsed.data.error.message,
        res.status,
        parsed.data.error.details,
      );
    }
  } catch {
    // Fallback below
  }

  return new RouteProxyError(
    "UPSTREAM_ROUTING_ERROR",
    `Error HTTP ${res.status} al comunicarse con el proxy.`,
    res.status,
  );
}

/**
 * Typed client for Supabase Edge proxies (`routing-proxy` and `geocoding-proxy`).
 * Contains zero direct external provider URLs (`CONST-CTR-005`).
 */
export function createRouteProxyClient(deps: RouteProxyClientDeps): RouteProxyClient {
  const fetchImpl = deps.fetchImpl ?? fetch;

  async function requireAuthHeaders(): Promise<Record<string, string>> {
    const token = await deps.getAccessToken();
    if (!token) {
      throw new RouteProxyError(
        "UNAUTHORIZED",
        "Sesión no disponible para consultar rutas.",
        401,
      );
    }
    return {
      Authorization: `Bearer ${token}`,
    };
  }

  return {
    async calculateRoute(payload, signal) {
      const validatedReq = RoutingProxyRequestSchema.parse(payload);
      const authHeaders = await requireAuthHeaders();
      const url = `${deps.getFunctionsBaseUrl().replace(/\/$/, "")}/routing-proxy`;

      const res = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders,
        },
        body: JSON.stringify(validatedReq),
        signal,
      });

      if (!res.ok) {
        throw await parseErrorResponse(res);
      }

      const json = await res.json();
      return RoutingProxyResponseSchema.parse(json);
    },

    async calculateRouteDistances(payload, signal) {
      const validatedReq = RoutingMatrixRequestSchema.parse(payload);
      const authHeaders = await requireAuthHeaders();
      const url = `${deps.getFunctionsBaseUrl().replace(/\/$/, "")}/routing-proxy`;

      const res = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders,
        },
        body: JSON.stringify(validatedReq),
        signal,
      });

      if (!res.ok) {
        throw await parseErrorResponse(res);
      }

      const json = await res.json();
      return RoutingMatrixResponseSchema.parse(json);
    },

    async searchPlaces(params, signal) {
      const authHeaders = await requireAuthHeaders();
      const base = `${deps.getFunctionsBaseUrl().replace(/\/$/, "")}/geocoding-proxy`;
      const query = new URLSearchParams({ q: params.q });
      if (params.lat !== undefined && params.lng !== undefined) {
        query.set("lat", String(params.lat));
        query.set("lng", String(params.lng));
      }
      if (params.limit !== undefined) {
        query.set("limit", String(params.limit));
      }

      const res = await fetchImpl(`${base}?${query.toString()}`, {
        method: "GET",
        headers: authHeaders,
        signal,
      });

      if (!res.ok) {
        throw await parseErrorResponse(res);
      }

      const json = await res.json();
      return GeocodingProxyResponseSchema.parse(json);
    },
  };
}

export function createSupabaseRouteProxyClient(): RouteProxyClient {
  return createRouteProxyClient({
    getFunctionsBaseUrl() {
      const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
      return `${supabaseUrl.replace(/\/$/, "")}/functions/v1`;
    },
    async getAccessToken() {
      const client = getSupabaseClient();
      const { data } = await client.auth.getSession();
      return data.session?.access_token ?? null;
    },
  });
}
