import { haversineDistanceMeters, type LatLng } from "@packride/geo-core";
import type {
  CreateStopProposalRequest,
  PoiCategory,
  PoiDTO,
  RoutePoint,
} from "@packride/shared-types";

/**
 * Generates an RFC 4122 UUID v4 suitable for `Idempotency-Key` headers across
 * React Native / Hermes / Node environments.
 */
export function generateIdempotencyKey(): string {
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return globalThis.crypto.randomUUID();
  }

  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (char) => {
    const rand = Math.floor(Math.random() * 16);
    const value = char === "x" ? rand : (rand & 0x3) | 0x8;
    return value.toString(16);
  });
}

/**
 * Estimates a stop's along-route exit distance (`exit_s_m`) in meters by finding
 * the nearest vertex on the active route polyline. Falls back to `fallbackSM`
 * when no polyline is available.
 */
export function estimateExitSM(
  lat: number,
  lng: number,
  polyline: readonly LatLng[],
  cumulativeDistances: readonly number[],
  fallbackSM = 0,
): number {
  if (
    polyline.length === 0 ||
    cumulativeDistances.length !== polyline.length
  ) {
    return Math.max(0, Number.isFinite(fallbackSM) ? fallbackSM : 0);
  }

  let bestIdx = 0;
  let bestDistM = Number.POSITIVE_INFINITY;
  for (let i = 0; i < polyline.length; i += 1) {
    const pt = polyline[i];
    if (!pt) continue;
    const d = haversineDistanceMeters({ lat, lng }, pt);
    if (d < bestDistM) {
      bestDistM = d;
      bestIdx = i;
    }
  }

  const sM = cumulativeDistances[bestIdx] ?? fallbackSM;
  return Math.max(0, Number.isFinite(sM) ? sM : 0);
}

export interface BuildPoiProposalParams {
  groupId: string;
  routeId: string;
  poi: PoiDTO;
  polyline?: readonly LatLng[];
  cumulativeDistances?: readonly number[];
  fallbackExitSM?: number;
}

export function buildStopProposalFromPoi(
  params: BuildPoiProposalParams,
): CreateStopProposalRequest {
  const {
    groupId,
    routeId,
    poi,
    polyline = [],
    cumulativeDistances = [],
    fallbackExitSM = 0,
  } = params;

  const exitSM =
    poi.exit_s_m !== null && Number.isFinite(poi.exit_s_m) && poi.exit_s_m >= 0
      ? poi.exit_s_m
      : estimateExitSM(
          poi.lat,
          poi.lng,
          polyline,
          cumulativeDistances,
          fallbackExitSM,
        );

  const detourDistanceM = Math.max(
    0,
    Math.round(poi.detour_distance_m ?? poi.route_distance_m ?? 0),
  );
  const detourDurationSec = Math.max(
    0,
    Math.round(poi.detour_duration_sec ?? poi.route_duration_sec ?? 0),
  );

  const safeLabel = poi.name.trim().slice(0, 160) || "Parada";

  return {
    group_id: groupId,
    route_id: routeId,
    category: poi.category,
    poi_id: poi.id.trim().slice(0, 160),
    lat: poi.lat,
    lng: poi.lng,
    label: safeLabel,
    exit_s_m: exitSM,
    detour_distance_m: detourDistanceM,
    detour_duration_sec: detourDurationSec,
  };
}

export interface BuildRoutePointProposalParams {
  groupId: string;
  routeId: string;
  point: RoutePoint;
  category?: PoiCategory;
  polyline?: readonly LatLng[];
  cumulativeDistances?: readonly number[];
  fallbackExitSM?: number;
}

/**
 * Builds a consensus proposal for a stop added manually (e.g. map tap or search
 * by the Leader in group mode). Defaults to `rest_area` so an unanswered stop
 * proposal follows the safe-expiry policy unless the group votes it down.
 */
export function buildStopProposalFromRoutePoint(
  params: BuildRoutePointProposalParams,
): CreateStopProposalRequest {
  const {
    groupId,
    routeId,
    point,
    category = "rest_area",
    polyline = [],
    cumulativeDistances = [],
    fallbackExitSM = 0,
  } = params;

  const exitSM = estimateExitSM(
    point.lat,
    point.lng,
    polyline,
    cumulativeDistances,
    fallbackExitSM,
  );

  const manualPoiId = `manual:${point.lat.toFixed(5)},${point.lng.toFixed(5)}`;
  const safeLabel = point.label.trim().slice(0, 160) || "Parada";

  return {
    group_id: groupId,
    route_id: routeId,
    category,
    poi_id: manualPoiId,
    lat: point.lat,
    lng: point.lng,
    label: safeLabel,
    exit_s_m: exitSM,
    detour_distance_m: 0,
    detour_duration_sec: 0,
  };
}

export function formatProposalErrorMessage(
  code: string,
  fallback: string,
): string {
  switch (code) {
    case "RATE_LIMITED":
      return "Has alcanzado el límite de 3 propuestas por minuto. Espera un momento.";
    case "INVALID_ROUTE_TRANSITION":
      return "Ya hay una votación en curso o esta parada se propuso hace menos de 60 segundos.";
    case "FORBIDDEN_COPILOT_VOTE":
      return "Los copilotos no pueden votar en las propuestas de parada.";
    case "PROPOSAL_ALREADY_CLOSED":
      return "Esta votación ya está cerrada.";
    case "UNAUTHORIZED":
      return "Tu sesión ha expirado. Vuelve a iniciar sesión.";
    default:
      return fallback || "No se pudo completar la operación de consenso.";
  }
}
