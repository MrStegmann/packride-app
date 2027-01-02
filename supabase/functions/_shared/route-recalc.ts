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
  logger?: ReturnType<typeof createSafeLogger>;
}

export interface RouteRecalcOutcome {
  proposal: StopProposalDTO;
  recalc_status: "ok" | "failed";
  route_recalc_message?: string;
}

const DEFAULT_RECALC_TIMEOUT_MS = 4000;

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
  const shape = legs[0]?.shape;
  if (
    !Number.isFinite(lengthKm) ||
    !Number.isFinite(timeSec) ||
    typeof shape !== "string" ||
    shape.length === 0
  ) {
    return null;
  }

  return {
    polyline: shape,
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
    deps.valhallaBaseUrl ?? Deno.env.get("VALHALLA_BASE_URL") ?? ""
  ).replace(/\/+$/, "");
  const osrmUrl = (
    deps.osrmBaseUrl ?? Deno.env.get("OSRM_BASE_URL") ?? ""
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
        locations: stops.map((pt, idx) => ({
          lat: pt.lat,
          lon: pt.lng,
          type:
            idx === 0 || idx === stops.length - 1 ? "break" : "break",
        })),
        costing: "motorcycle",
        costing_options: {
          motorcycle: {
            use_tolls: avoidTolls ? 0 : 1,
            use_highways: avoidHighways ? 0 : 1,
          },
        },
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
 * Decoupled post-commit route recalculation helper.
 * Never throws: on any routing provider error, marks `recalc_status = 'failed'`,
 * leaves the previous polyline intact, and returns ROUTE_RECALC_FAILED_MESSAGE.
 */
export async function recalculateRouteAfterApproval(
  proposal: StopProposalDTO,
  deps: RouteRecalcDeps,
): Promise<RouteRecalcOutcome> {
  const logger = deps.logger;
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
    });
    return {
      proposal: updatedProposal,
      recalc_status: "ok",
    };
  } catch (err) {
    logger?.warn("stop_consensus.recalc_failed", {
      proposal_id: proposal.id,
      route_id: proposal.route_id,
      error: err instanceof Error ? err.message : "unknown",
    });
    const failedProposal = await deps.markRecalcFailed(proposal.id);
    return {
      proposal: failedProposal,
      recalc_status: "failed",
      route_recalc_message: ROUTE_RECALC_FAILED_MESSAGE,
    };
  }
}
