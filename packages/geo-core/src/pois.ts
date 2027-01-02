import {
  angularDifferenceDeg,
  computeCumulativeDistances,
  projectPointOntoPolyline,
} from "./linear-referencing.ts";
import type { LatLng } from "./polyline.ts";

export type PoiCategory =
  | "fuel"
  | "rest_area"
  | "lodging"
  | "restaurant"
  | "tourism";

export type Top3Layout = "separated" | "unified";

export interface FuelPricesLike {
  gasolina_95: number | null;
  gasolina_98: number | null;
  diesel: number | null;
  updated_at: string;
}

export interface PoiCandidateInput {
  id: string;
  category: PoiCategory;
  name: string;
  lat: number;
  lng: number;
  exit_s_m: number | null;
  detour_distance_m: number | null;
  detour_duration_sec: number | null;
  oneway_opposite: boolean;
  oneway_tag?: string | null;
  road_heading_deg?: number | null;
  route_distance_m?: number | null;
  route_duration_sec?: number | null;
  fuel_prices: FuelPricesLike | null;
}

export interface Top3CandidateItem<T extends PoiCandidateInput = PoiCandidateInput> {
  poi: T;
  distance_to_exit_m: number;
  formatted_distance: string;
}

export const POI_ANTI_DETOUR_DEFAULTS = {
  maxDetourDistanceM: 1500,
  maxDetourDurationSec: 180,
  exitEvictionGraceM: 30,
  maxItemsPerSection: 3,
  distanceKmThresholdM: 975,
  distanceStepM: 50,
  /** Approximate urban/access-road detour speed (40 km/h) in m/s. */
  defaultDetourSpeedMps: 40 / 3.6,
} as const;

export type Top3RefreshBand = "very_far" | "far" | "mid" | "near" | "unknown";

export interface Top3RefreshPolicy {
  band: Top3RefreshBand;
  /** Local GPS progress quantization step (0 network cost). */
  localStepM: number;
  /** Minimum distance moved before refreshing road-route matrix over the network. */
  networkDistanceM: number;
  /** Minimum elapsed ms before refreshing road-route matrix over the network. */
  networkMinIntervalMs: number;
}

/**
 * Optimal adaptive refresh policy keyed by distance to the nearest Top 3 stop.
 * Separates free local countdown updates from rate-limited routing-proxy calls
 * (`ROUTING_RATE_LIMIT_PER_MIN = 10`).
 */
export const TOP3_REFRESH_POLICIES = {
  very_far: {
    band: "very_far",
    localStepM: 250,
    networkDistanceM: 5_000,
    networkMinIntervalMs: 60_000,
  },
  far: {
    band: "far",
    localStepM: 250,
    networkDistanceM: 1_500,
    networkMinIntervalMs: 45_000,
  },
  mid: {
    band: "mid",
    localStepM: 100,
    networkDistanceM: 500,
    networkMinIntervalMs: 20_000,
  },
  near: {
    band: "near",
    localStepM: 50,
    networkDistanceM: 150,
    networkMinIntervalMs: 12_000,
  },
  unknown: {
    band: "unknown",
    localStepM: 25,
    networkDistanceM: 500,
    networkMinIntervalMs: 30_000,
  },
} as const satisfies Record<Top3RefreshBand, Top3RefreshPolicy>;

export function getTop3RefreshPolicy(
  nearestDistanceM: number | null,
): Top3RefreshPolicy {
  if (
    nearestDistanceM === null ||
    !Number.isFinite(nearestDistanceM) ||
    nearestDistanceM < 0
  ) {
    return TOP3_REFRESH_POLICIES.unknown;
  }
  if (nearestDistanceM > 15_000) {
    return TOP3_REFRESH_POLICIES.very_far;
  }
  if (nearestDistanceM >= 3_000) {
    return TOP3_REFRESH_POLICIES.far;
  }
  if (nearestDistanceM >= 1_000) {
    return TOP3_REFRESH_POLICIES.mid;
  }
  return TOP3_REFRESH_POLICIES.near;
}

export type Top3Result<T extends PoiCandidateInput = PoiCandidateInput> =
  | {
      layout: "separated";
      fuel: Top3CandidateItem<T>[];
      other: Top3CandidateItem<T>[];
    }
  | {
      layout: "unified";
      items: Top3CandidateItem<T>[];
    };

/**
 * Checks whether coordinates fall within Spain's official fuel-price coverage
 * (Iberian Spain excluding Portugal, Balearic Islands, Canary Islands, Ceuta/Melilla).
 */
export function isWithinSpainFuelCoverage(lat: number, lng: number): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return false;
  }

  // Canary Islands
  if (lat >= 27.6 && lat <= 29.45 && lng >= -18.25 && lng <= -13.3) {
    return true;
  }

  // Balearic Islands
  if (lat >= 38.6 && lat <= 40.15 && lng >= 1.15 && lng <= 4.4) {
    return true;
  }

  // Ceuta & Melilla
  if (lat >= 35.25 && lat <= 35.95 && lng >= -5.4 && lng <= -2.9) {
    return true;
  }

  // Peninsular Spain bbox (approximate)
  if (lat < 35.95 || lat > 43.85 || lng < -9.35 || lng > 3.4) {
    return false;
  }

  // Exclude mainland Portugal using simplified western border segments
  // South & central Portugal (below Minho/Galicia latitude ~41.85)
  if (lat >= 36.95 && lat < 41.85) {
    if (lat >= 40.2 && lng < -6.8) {
      return false;
    }
    if (lat >= 38.8 && lat < 40.2 && lng < -7.0) {
      return false;
    }
    if (lat >= 37.9 && lat < 38.8 && lng < -7.2) {
      return false;
    }
    if (lat < 37.9 && lng < -7.45) {
      return false;
    }
  }

  // Exclude western Galicia-border overlap only below Minho mouth (lat < 41.87)
  if (lat >= 41.85 && lat < 41.87 && lng < -8.85) {
    return false;
  }

  // Exclude northern/eastern micro-regions outside Spain (Andorra bbox)
  if (lat >= 42.43 && lat <= 42.66 && lng >= 1.41 && lng <= 1.79) {
    return false;
  }

  return true;
}

/**
 * Deterministic 0.1° × 0.1° cell key for 7-day static OSM POI caching.
 */
export function getOsmCellKey(lat: number, lng: number): string {
  const cellLat = Math.floor(lat * 10) / 10;
  const cellLng = Math.floor(lng * 10) / 10;
  const normLat = Object.is(cellLat, -0) ? 0 : cellLat;
  const normLng = Object.is(cellLng, -0) ? 0 : cellLng;
  return `${normLat.toFixed(1)}_${normLng.toFixed(1)}`;
}

/**
 * Formats distance for the Top 3 widget:
 * - `< 975 m`: rounded to nearest `50 m` (e.g. `"650 m"`)
 * - `>= 975 m`: formatted in km with 1 decimal (e.g. `"1.0 km"`, `"4.2 km"`)
 */
export function formatPoiDistance(distanceM: number): string {
  const safe = Number.isFinite(distanceM) ? Math.max(0, distanceM) : 0;
  if (safe < POI_ANTI_DETOUR_DEFAULTS.distanceKmThresholdM) {
    const rounded =
      Math.round(safe / POI_ANTI_DETOUR_DEFAULTS.distanceStepM) *
      POI_ANTI_DETOUR_DEFAULTS.distanceStepM;
    return `${rounded} m`;
  }
  return `${(safe / 1000).toFixed(1)} km`;
}

function isValidAntiDetourCandidate(
  poi: PoiCandidateInput,
  userProgressM: number,
  activeSet: Set<PoiCategory>,
): boolean {
  if (!activeSet.has(poi.category)) {
    return false;
  }
  if (poi.oneway_opposite) {
    return false;
  }
  if (poi.exit_s_m === null || !Number.isFinite(poi.exit_s_m)) {
    return false;
  }
  if (
    poi.detour_distance_m === null ||
    !Number.isFinite(poi.detour_distance_m) ||
    poi.detour_distance_m > POI_ANTI_DETOUR_DEFAULTS.maxDetourDistanceM
  ) {
    return false;
  }
  if (
    poi.detour_duration_sec === null ||
    !Number.isFinite(poi.detour_duration_sec) ||
    poi.detour_duration_sec > POI_ANTI_DETOUR_DEFAULTS.maxDetourDurationSec
  ) {
    return false;
  }
  // Evict immediately once user has passed the exit by more than 30 m
  if (userProgressM > poi.exit_s_m + POI_ANTI_DETOUR_DEFAULTS.exitEvictionGraceM) {
    return false;
  }
  return true;
}

function toTop3Candidate<T extends PoiCandidateInput>(
  poi: T,
  userProgressM: number,
): Top3CandidateItem<T> {
  const hasRouteDistance =
    typeof poi.route_distance_m === "number" &&
    Number.isFinite(poi.route_distance_m) &&
    poi.route_distance_m >= 0;
  const exitSM = poi.exit_s_m ?? 0;
  const distanceToExitM = hasRouteDistance
    ? poi.route_distance_m!
    : Math.max(0, exitSM - userProgressM);
  return {
    poi,
    distance_to_exit_m: distanceToExitM,
    formatted_distance: formatPoiDistance(distanceToExitM),
  };
}

function sortByExitThenDetour(a: PoiCandidateInput, b: PoiCandidateInput): number {
  const exitDiff = (a.exit_s_m ?? Infinity) - (b.exit_s_m ?? Infinity);
  if (exitDiff !== 0) {
    return exitDiff;
  }
  const detourDiff = (a.detour_distance_m ?? Infinity) - (b.detour_distance_m ?? Infinity);
  if (detourDiff !== 0) {
    return detourDiff;
  }
  const aHasRoute =
    typeof a.route_distance_m === "number" &&
    Number.isFinite(a.route_distance_m) &&
    a.route_distance_m >= 0;
  const bHasRoute =
    typeof b.route_distance_m === "number" &&
    Number.isFinite(b.route_distance_m) &&
    b.route_distance_m >= 0;
  if (aHasRoute && bHasRoute && a.route_distance_m !== b.route_distance_m) {
    return a.route_distance_m! - b.route_distance_m!;
  }
  return 0;
}

/**
 * Projects POIs with missing route-projection metrics (`exit_s_m`,
 * `detour_distance_m`, `detour_duration_sec`) onto the active route polyline.
 * - Uses `2 × lateralDistanceM` as an approximate round-trip detour distance.
 * - Estimates detour duration using `defaultDetourSpeedMps` (40 km/h).
 * - Preserves POIs that already carry explicit routing metrics.
 */
export function projectPoisOntoRoute<T extends PoiCandidateInput>(
  pois: readonly T[],
  routePolyline: readonly LatLng[],
  detourSpeedMps: number = POI_ANTI_DETOUR_DEFAULTS.defaultDetourSpeedMps,
  cumulativeDistances?: readonly number[],
  options?: { forceReproject?: boolean },
): T[] {
  if (routePolyline.length < 2) {
    return [...pois];
  }
  const forceReproject = Boolean(options?.forceReproject);
  const safeSpeedMps =
    Number.isFinite(detourSpeedMps) && detourSpeedMps > 0
      ? detourSpeedMps
      : POI_ANTI_DETOUR_DEFAULTS.defaultDetourSpeedMps;
  const cumulative =
    cumulativeDistances && cumulativeDistances.length === routePolyline.length
      ? cumulativeDistances
      : computeCumulativeDistances(routePolyline);

  return pois.map((poi) => {
    const needsProjection =
      forceReproject ||
      poi.exit_s_m === null ||
      poi.detour_distance_m === null ||
      poi.detour_duration_sec === null;
    const hasHeadingCheck =
      poi.oneway_tag === "yes" &&
      typeof poi.road_heading_deg === "number" &&
      Number.isFinite(poi.road_heading_deg);
    const needsDirectionCheck =
      hasHeadingCheck && (forceReproject || !poi.oneway_opposite);

    if (!needsProjection && !needsDirectionCheck) {
      return poi;
    }
    const proj = projectPointOntoPolyline(
      { lat: poi.lat, lng: poi.lng },
      routePolyline,
      cumulative,
    );
    const exitSM =
      forceReproject || poi.exit_s_m === null
        ? Math.max(0, Math.round(proj.sMeters))
        : poi.exit_s_m;
    const detourDistanceM =
      forceReproject || poi.detour_distance_m === null
        ? Math.max(0, Math.round(proj.lateralDistanceM * 2))
        : poi.detour_distance_m;
    const detourDurationSec =
      forceReproject || poi.detour_duration_sec === null
        ? Math.max(0, Math.round(detourDistanceM / safeSpeedMps))
        : poi.detour_duration_sec;
    const isOppositeOneway =
      hasHeadingCheck
        ? poi.oneway_tag === "-1" ||
          angularDifferenceDeg(poi.road_heading_deg!, proj.headingDeg) > 90
        : poi.oneway_opposite;
    return {
      ...poi,
      exit_s_m: exitSM,
      detour_distance_m: detourDistanceM,
      detour_duration_sec: detourDurationSec,
      oneway_opposite: isOppositeOneway,
    };
  });
}

function hasComputableDistance(poi: PoiCandidateInput): boolean {
  const hasRouteDistance =
    typeof poi.route_distance_m === "number" &&
    Number.isFinite(poi.route_distance_m) &&
    poi.route_distance_m >= 0;
  const hasExit = poi.exit_s_m !== null && Number.isFinite(poi.exit_s_m);
  return hasRouteDistance || hasExit;
}

function effectiveDistanceM(
  poi: PoiCandidateInput,
  userProgressM: number,
): number {
  if (
    typeof poi.route_distance_m === "number" &&
    Number.isFinite(poi.route_distance_m) &&
    poi.route_distance_m >= 0
  ) {
    return poi.route_distance_m;
  }
  if (poi.exit_s_m !== null && Number.isFinite(poi.exit_s_m)) {
    return Math.max(0, poi.exit_s_m - userProgressM);
  }
  return Infinity;
}

function selectTopFuelCandidates<T extends PoiCandidateInput>(
  candidates: readonly T[],
  userProgressM: number,
  maxItems: number,
): T[] {
  const activeFuelSet = new Set<PoiCategory>(["fuel"]);
  const strictFuel = candidates
    .filter(
      (poi) =>
        poi.category === "fuel" &&
        isValidAntiDetourCandidate(poi, userProgressM, activeFuelSet),
    )
    .sort(sortByExitThenDetour);

  if (strictFuel.length >= maxItems) {
    return strictFuel.slice(0, maxItems);
  }

  const pickedIds = new Set(strictFuel.map((poi) => poi.id));
  const relaxedFuel = candidates
    .filter((poi) => {
      if (poi.category !== "fuel" || pickedIds.has(poi.id)) {
        return false;
      }
      if (poi.oneway_opposite) {
        return false;
      }
      if (
        poi.exit_s_m !== null &&
        Number.isFinite(poi.exit_s_m) &&
        userProgressM > poi.exit_s_m + POI_ANTI_DETOUR_DEFAULTS.exitEvictionGraceM
      ) {
        return false;
      }
      return hasComputableDistance(poi);
    })
    .sort((a, b) => {
      const distDiff =
        effectiveDistanceM(a, userProgressM) - effectiveDistanceM(b, userProgressM);
      if (distDiff !== 0) {
        return distDiff;
      }
      return sortByExitThenDetour(a, b);
    });

  return [...strictFuel, ...relaxedFuel].slice(0, maxItems);
}

/**
 * Evaluates valid forward-direction POI candidates for the Top 3 widget.
 * In `separated` layout, always fills the fuel section with up to 3 forward
 * fuel stations (prioritizing strict anti-detour candidates and relaxing detour
 * thresholds or category visibility only when fewer than 3 strict candidates exist).
 */
export function evaluateTop3Candidates<T extends PoiCandidateInput>(
  candidates: readonly T[],
  userProgressM: number,
  activeCategories: readonly PoiCategory[],
  layout: Top3Layout,
): Top3Result<T> {
  const activeSet = new Set<PoiCategory>(activeCategories);
  const valid = candidates
    .filter((poi) => isValidAntiDetourCandidate(poi, userProgressM, activeSet))
    .sort(sortByExitThenDetour);

  if (layout === "unified") {
    const items =
      valid.length > 0
        ? valid.slice(0, POI_ANTI_DETOUR_DEFAULTS.maxItemsPerSection)
        : selectTopFuelCandidates(
            candidates,
            userProgressM,
            POI_ANTI_DETOUR_DEFAULTS.maxItemsPerSection,
          );
    return {
      layout: "unified",
      items: items.map((poi) => toTop3Candidate(poi, userProgressM)),
    };
  }

  const fuel = selectTopFuelCandidates(
    candidates,
    userProgressM,
    POI_ANTI_DETOUR_DEFAULTS.maxItemsPerSection,
  ).map((poi) => toTop3Candidate(poi, userProgressM));

  const other = valid
    .filter((poi) => poi.category !== "fuel")
    .slice(0, POI_ANTI_DETOUR_DEFAULTS.maxItemsPerSection)
    .map((poi) => toTop3Candidate(poi, userProgressM));

  return {
    layout: "separated",
    fuel,
    other,
  };
}
