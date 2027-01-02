import {
  decodePolyline6,
  encodePolyline6,
  type LatLng,
} from "@packride/geo-core";
import {
  ROUTE_RECALC_FAILED_MESSAGE,
  type ExclusionKey,
  type RouteOptions,
  type RoutePoint,
  type RouteWaypointDTO,
  type RoutingProvider,
  type StopProposalDTO,
} from "@packride/shared-types";
import { fetchWithTimeout } from "./proxy-utils.ts";
import { createSafeLogger } from "./safe-logger.ts";

export interface GroupRouteRecalcSnapshot {
  id: string;
  origin: RoutePoint;
  destination: RoutePoint;
  waypoints: RouteWaypointDTO[];
  options?: RouteOptions;
}

export interface ComputedRouteResult {
  polyline: string;
  distance_m: number;
  eta_sec: number;
  provider: RoutingProvider;
  degraded: boolean;
  unapplied_exclusions: ExclusionKey[];
}

export interface RouteRecalcDeps {
  getRouteById(routeId: string): Promise<GroupRouteRecalcSnapshot | null>;
  applyRecalculatedRoute(
    proposalId: string,
    result: ComputedRouteResult,
  ): Promise<StopProposalDTO>;
  markRecalcFailed(proposalId: string): Promise<StopProposalDTO>;
  computeRoute?(route: GroupRouteRecalcSnapshot): Promise<ComputedRouteResult>;
  fetchImpl?: typeof fetch;
  valhallaBaseUrl?: string;
  osrmBaseUrl?: string;
  timeoutMs?: number;
  maxAttempts?: number;
  retryDelayMs?: number;
  logger?: ReturnType<typeof createSafeLogger>;
}

export interface RouteRecalcOutcome {
  proposal: StopProposalDTO;
  recalc_status: "ok" | "failed";
  route_recalc_message?: string;
}

const DEFAULT_RECALC_TIMEOUT_MS = 4000;
const DEFAULT_RECALC_MAX_ATTEMPTS = 3;
const DEFAULT_RECALC_RETRY_DELAY_MS = 400;
const DEFAULT_VALHALLA_URL = "https://valhalla1.openstreetmap.de";
const DEFAULT_OSRM_URL = "https://router.project-osrm.org";

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractValhallaRoute(data: unknown): ComputedRouteResult | null {
  if (!data || typeof data !== "object") return null;
  const trip = (data as Record<string, unknown>).trip as
    | Record<string, unknown>
    | undefined;
  if (!trip) return null;
  const summary = trip.summary as Record<string, unknown> | undefined;
  const legs = trip.legs as Array<Record<string, unknown>> | undefined;
  if (!summary || !Array.isArray(legs) || legs.length === 0) return null;

  const lengthKm = Number(summary.length);
  const timeSec = Number(summary.time);
  if (!Number.isFinite(lengthKm) || !Number.isFinite(timeSec)) {
    return null;
  }

  let polyline: string;
  if (legs.length === 1) {
    const singleShape = legs[0]?.shape;
    if (typeof singleShape !== "string" || singleShape.length === 0) {
      return null;
    }
    polyline = singleShape;
  } else {
    const merged: LatLng[] = [];
    for (const leg of legs) {
      const shape = leg?.shape;
      if (typeof shape !== "string" || shape.length === 0) {
        return null;
      }
      const legPoints = decodePolyline6(shape);
      if (legPoints.length === 0) {
        return null;
      }
      if (merged.length > 0) {
        const last = merged[merged.length - 1];
        const first = legPoints[0];
        if (
          last &&
          first &&
          Math.abs(last.lat - first.lat) < 1e-6 &&
          Math.abs(last.lng - first.lng) < 1e-6
        ) {
          merged.push(...legPoints.slice(1));
        } else {
          merged.push(...legPoints);
        }
      } else {
        merged.push(...legPoints);
      }
    }
    if (merged.length === 0) {
      return null;
    }
    polyline = encodePolyline6(merged);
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

function extractOsrmRoute(
  data: unknown,
  unapplied: ExclusionKey[],
): ComputedRouteResult | null {
  if (!data || typeof data !== "object") return null;
  const routes = (data as Record<string, unknown>).routes as
    | Array<Record<string, unknown>>
    | undefined;
  if (!Array.isArray(routes) || routes.length === 0) return null;
  const first = routes[0];
  const geometry = first?.geometry;
  const distance = Number(first?.distance);
  const duration = Number(first?.duration);
  if (
    typeof geometry !== "string" ||
    geometry.length === 0 ||
    !Number.isFinite(distance) ||
    !Number.isFinite(duration)
  ) {
    return null;
  }

  return {
    polyline: geometry,
    distance_m: Math.max(0, Math.round(distance)),
    eta_sec: Math.max(0, Math.round(duration)),
    provider: "osrm",
    degraded: true,
    unapplied_exclusions: unapplied,
  };
}

async function defaultComputeRoute(
  route: GroupRouteRecalcSnapshot,
  deps: Pick<
    RouteRecalcDeps,
    "fetchImpl" | "valhallaBaseUrl" | "osrmBaseUrl" | "timeoutMs"
  >,
): Promise<ComputedRouteResult> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_RECALC_TIMEOUT_MS;
  const valhallaUrl = (
    deps.valhallaBaseUrl ??
    Deno.env.get("VALHALLA_URL") ??
    Deno.env.get("VALHALLA_BASE_URL") ??
    DEFAULT_VALHALLA_URL
  ).replace(/\/+$/, "");
  const osrmUrl = (
    deps.osrmBaseUrl ??
    Deno.env.get("OSRM_URL") ??
    Deno.env.get("OSRM_BASE_URL") ??
    DEFAULT_OSRM_URL
  ).replace(/\/+$/, "");

  const orderedWaypoints = [...route.waypoints].sort(
    (a, b) => a.order - b.order,
  );
  const stops: Array<{ lat: number; lng: number }> = [
    { lat: route.origin.lat, lng: route.origin.lng },
    ...orderedWaypoints.map((wp) => ({ lat: wp.lat, lng: wp.lng })),
    { lat: route.destination.lat, lng: route.destination.lng },
  ];

  const avoidTolls = Boolean(route.options?.avoid_tolls);
  const avoidHighways = Boolean(route.options?.avoid_highways);
  const unapplied: ExclusionKey[] = [];
  if (avoidTolls) unapplied.push("avoid_tolls");
  if (avoidHighways) unapplied.push("avoid_highways");

  if (valhallaUrl) {
    try {
      const payload = {
        locations: stops.map((pt) => ({
          lat: pt.lat,
          lon: pt.lng,
          type: "break",
        })),
        costing: "motorcycle",
        costing_options: {
          motorcycle: {
            use_tolls: avoidTolls ? 0 : 1,
            use_highways: avoidHighways ? 0 : 1,
          },
        },
        shape_format: "polyline6",
        units: "kilometers",
      };
      const res = await fetchWithTimeout(
        `${valhallaUrl}/route`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
        timeoutMs,
        fetchImpl,
      );
      if (res.ok) {
        const parsed = extractValhallaRoute(await res.json());
        if (parsed) return parsed;
      }
    } catch {
      // Fall through to OSRM fallback
    }
  }

  if (osrmUrl) {
    const coords = stops.map((pt) => `${pt.lng},${pt.lat}`).join(";");
    const res = await fetchWithTimeout(
      `${osrmUrl}/route/v1/driving/${coords}?overview=full&geometries=polyline6`,
      { method: "GET" },
      timeoutMs,
      fetchImpl,
    );
    if (res.ok) {
      const parsed = extractOsrmRoute(await res.json(), unapplied);
      if (parsed) return parsed;
    }
  }

  throw new Error("UPSTREAM_ROUTING_ERROR");
}

/**
 * Decoupled post-commit route recalculation helper with automatic retries.
 * Never throws: retries up to `maxAttempts` (default 3) automatically; if all
 * attempts fail, marks `recalc_status = 'failed'` (which rolls back the
 * inserted waypoint in the DB), leaves the previous polyline intact, and
 * returns ROUTE_RECALC_FAILED_MESSAGE.
 */
export async function recalculateRouteAfterApproval(
  proposal: StopProposalDTO,
  deps: RouteRecalcDeps,
): Promise<RouteRecalcOutcome> {
  const logger = deps.logger;
  const maxAttempts = Math.max(1, deps.maxAttempts ?? DEFAULT_RECALC_MAX_ATTEMPTS);
  const retryDelayMs = Math.max(
    0,
    deps.retryDelayMs ?? DEFAULT_RECALC_RETRY_DELAY_MS,
  );
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const route = await deps.getRouteById(proposal.route_id);
      if (!route) {
        throw new Error("ROUTE_NOT_FOUND");
      }

      const computed = deps.computeRoute
        ? await deps.computeRoute(route)
        : await defaultComputeRoute(route, deps);

      const updatedProposal = await deps.applyRecalculatedRoute(
        proposal.id,
        computed,
      );
      logger?.info("stop_consensus.recalc_succeeded", {
        proposal_id: proposal.id,
        route_id: proposal.route_id,
        provider: computed.provider,
        degraded: computed.degraded,
        attempt,
      });
      return {
        proposal: updatedProposal,
        recalc_status: "ok",
      };
    } catch (err) {
      lastError = err;
      logger?.warn("stop_consensus.recalc_attempt_failed", {
        proposal_id: proposal.id,
        route_id: proposal.route_id,
        attempt,
        max_attempts: maxAttempts,
        error: err instanceof Error ? err.message : "unknown",
      });
      if (attempt < maxAttempts) {
        await sleep(retryDelayMs * attempt);
      }
    }
  }

  logger?.warn("stop_consensus.recalc_failed", {
    proposal_id: proposal.id,
    route_id: proposal.route_id,
    attempts: maxAttempts,
    error: lastError instanceof Error ? lastError.message : "unknown",
  });
  const failedProposal = await deps.markRecalcFailed(proposal.id);
  return {
    proposal: failedProposal,
    recalc_status: "failed",
    route_recalc_message: ROUTE_RECALC_FAILED_MESSAGE,
  };
}
