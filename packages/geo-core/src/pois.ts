import {
  angularDifferenceDeg,
  computeCumulativeDistances,
  haversineDistanceMeters,
  pointAtDistanceOnPolyline,
  projectPointOntoPolyline,
} from "./linear-referencing.ts";
import type { LatLng } from "./polyline.ts";

export type PoiCategory =
  | "fuel"
  | "rest_area"
  | "lodging"
  | "restaurant"
  | "tourism";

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
  /** Road-route distance in meters from the user's GPS position (respecting heading). */
  route_distance_m?: number | null;
  /** Road-route duration in seconds from the user's GPS position (respecting heading). */
  route_duration_sec?: number | null;
  fuel_prices: FuelPricesLike | null;
}

export interface NearestStopCandidateItem<
  T extends PoiCandidateInput = PoiCandidateInput,
> {
  poi: T;
  combined_categories: PoiCategory[];
  distance_to_exit_m: number;
  formatted_distance: string;
  exceeds_remaining_range: boolean;
}

export interface EvaluateNearestStopsOptions {
  /** Known remaining vehicle range in km (for amber warning on `next_fuel`). */
  remainingRangeKm?: number | null;
  /** Previous visibility state of `next_fuel` for hysteresis. */
  wasNextFuelVisible?: boolean;
}

export interface NearestStopsResult<
  T extends PoiCandidateInput = PoiCandidateInput,
> {
  fuel: NearestStopCandidateItem<T> | null;
  next_fuel: NearestStopCandidateItem<T> | null;
  restaurant: NearestStopCandidateItem<T> | null;
  rest_area: NearestStopCandidateItem<T> | null;
  should_prewarm_next_fuel: boolean;
  next_fuel_visible: boolean;
}

export const POI_ANTI_DETOUR_DEFAULTS = {
  maxDetourDistanceM: 1500,
  maxDetourDurationSec: 180,
  exitEvictionGraceM: 30,
  unificationRadiusM: 250,
  nextFuelShowDistanceM: 5000,
  nextFuelShowEtaSec: 240,
  nextFuelHideDistanceM: 5500,
  nextFuelHideEtaSec: 270,
  nextFuelPrewarmDistanceM: 6000,
  distanceKmThresholdM: 975,
  distanceStepM: 50,
  /** Approximate urban/access-road detour speed (40 km/h) in m/s. */
  defaultDetourSpeedMps: 40 / 3.6,
} as const;

const WIDGET_CATEGORIES = new Set<PoiCategory>([
  "fuel",
  "restaurant",
  "rest_area",
]);

const CATEGORY_PRIORITY: Record<PoiCategory, number> = {
  fuel: 0,
  restaurant: 1,
  rest_area: 2,
  lodging: 3,
  tourism: 4,
};

export type NearestStopRefreshBand =
  | "very_far"
  | "far"
  | "mid"
  | "near"
  | "unknown";

export interface NearestStopRefreshPolicy {
  band: NearestStopRefreshBand;
  /** Local GPS progress quantization step (0 network cost). */
  localStepM: number;
  /** Minimum distance moved before refreshing road-route matrix over the network. */
  networkDistanceM: number;
  /** Minimum elapsed ms before refreshing road-route matrix over the network. */
  networkMinIntervalMs: number;
}

/**
 * Optimal adaptive refresh policy keyed by distance to the nearest stop.
 * Separates free local countdown updates from rate-limited routing-proxy calls.
 */
export const NEAREST_STOP_REFRESH_POLICIES = {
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
} as const satisfies Record<NearestStopRefreshBand, NearestStopRefreshPolicy>;

export function getNearestStopRefreshPolicy(
  nearestDistanceM: number | null,
): NearestStopRefreshPolicy {
  if (
    nearestDistanceM === null ||
    !Number.isFinite(nearestDistanceM) ||
    nearestDistanceM < 0
  ) {
    return NEAREST_STOP_REFRESH_POLICIES.unknown;
  }
  if (nearestDistanceM > 15_000) {
    return NEAREST_STOP_REFRESH_POLICIES.very_far;
  }
  if (nearestDistanceM >= 3_000) {
    return NEAREST_STOP_REFRESH_POLICIES.far;
  }
  if (nearestDistanceM >= 1_000) {
    return NEAREST_STOP_REFRESH_POLICIES.mid;
  }
  return NEAREST_STOP_REFRESH_POLICIES.near;
}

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

export interface PoiCellTarget {
  cellKey: string;
  lat: number;
  lng: number;
}

/**
 * Returns deduplicated 0.1° × 0.1° cell targets ahead of `userProgressM` along
 * the active route polyline up to `lookaheadDistanceM` (default: 6 km), so
 * stations just across a cell boundary are pre-fetched before eviction.
 */
export function getLookaheadPoiCellTargets(
  routePolyline: readonly LatLng[],
  userProgressM: number,
  options?: {
    cumulativeDistances?: readonly number[];
    lookaheadDistanceM?: number;
    stepM?: number;
  },
): PoiCellTarget[] {
  if (routePolyline.length < 2) {
    return [];
  }
  const cumulative =
    options?.cumulativeDistances &&
    options.cumulativeDistances.length === routePolyline.length
      ? options.cumulativeDistances
      : computeCumulativeDistances(routePolyline);
  const totalLengthM = cumulative[cumulative.length - 1] ?? 0;
  if (totalLengthM <= 0) {
    return [];
  }
  const lookaheadM = Math.max(
    0,
    options?.lookaheadDistanceM ??
      POI_ANTI_DETOUR_DEFAULTS.nextFuelPrewarmDistanceM,
  );
  const stepM = Math.max(500, options?.stepM ?? 2000);
  const startM = Math.min(Math.max(0, userProgressM), totalLengthM);
  const endM = Math.min(startM + lookaheadM, totalLengthM);

  const seen = new Set<string>();
  const targets: PoiCellTarget[] = [];
  const addPoint = (distanceM: number) => {
    const pt = pointAtDistanceOnPolyline(distanceM, routePolyline, cumulative);
    const cellKey = getOsmCellKey(pt.point.lat, pt.point.lng);
    if (!seen.has(cellKey)) {
      seen.add(cellKey);
      targets.push({ cellKey, lat: pt.point.lat, lng: pt.point.lng });
    }
  };

  for (let d = startM; d < endM; d += stepM) {
    addPoint(d);
  }
  addPoint(endM);

  return targets;
}

/**
 * Formats distance for the Nearest Stops widget:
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

function isValidWidgetCandidate(
  poi: PoiCandidateInput,
  userProgressM: number,
  activeSet: Set<PoiCategory>,
): boolean {
  if (!WIDGET_CATEGORIES.has(poi.category)) {
    return false;
  }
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

function getDistanceToExitM(
  poi: PoiCandidateInput,
  userProgressM: number,
): number {
  const hasRouteDistance =
    typeof poi.route_distance_m === "number" &&
    Number.isFinite(poi.route_distance_m) &&
    poi.route_distance_m >= 0;
  if (hasRouteDistance) {
    return poi.route_distance_m!;
  }
  const exitSM = poi.exit_s_m ?? 0;
  return Math.max(0, exitSM - userProgressM);
}

function getEtaSec(poi: PoiCandidateInput): number | null {
  if (
    typeof poi.route_duration_sec === "number" &&
    Number.isFinite(poi.route_duration_sec) &&
    poi.route_duration_sec >= 0
  ) {
    return poi.route_duration_sec;
  }
  return null;
}

function arePoisUnified(a: PoiCandidateInput, b: PoiCandidateInput): boolean {
  if (a.id === b.id) {
    return true;
  }
  if (a.exit_s_m !== null && b.exit_s_m !== null && a.exit_s_m === b.exit_s_m) {
    return true;
  }
  return (
    haversineDistanceMeters(
      { lat: a.lat, lng: a.lng },
      { lat: b.lat, lng: b.lng },
    ) <= POI_ANTI_DETOUR_DEFAULTS.unificationRadiusM
  );
}

function sortByExitThenDetour(a: PoiCandidateInput, b: PoiCandidateInput): number {
  const exitDiff = (a.exit_s_m ?? Infinity) - (b.exit_s_m ?? Infinity);
  if (exitDiff !== 0) {
    return exitDiff;
  }
  const detourDiff =
    (a.detour_distance_m ?? Infinity) - (b.detour_distance_m ?? Infinity);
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

function collectCombinedCategories(
  primary: PoiCandidateInput,
  validPois: readonly PoiCandidateInput[],
): PoiCategory[] {
  const categories = new Set<PoiCategory>([primary.category]);
  for (const other of validPois) {
    if (other.id !== primary.id && arePoisUnified(primary, other)) {
      categories.add(other.category);
    }
  }
  return Array.from(categories).sort(
    (a, b) => CATEGORY_PRIORITY[a] - CATEGORY_PRIORITY[b],
  );
}

function toNearestStopCandidate<T extends PoiCandidateInput>(
  poi: T,
  userProgressM: number,
  combinedCategories: PoiCategory[],
  remainingRangeKm: number | null | undefined,
): NearestStopCandidateItem<T> {
  const distanceToExitM = getDistanceToExitM(poi, userProgressM);
  const exceedsRemainingRange =
    typeof remainingRangeKm === "number" &&
    Number.isFinite(remainingRangeKm) &&
    remainingRangeKm >= 0 &&
    distanceToExitM > remainingRangeKm * 1000;

  return {
    poi,
    combined_categories: combinedCategories,
    distance_to_exit_m: distanceToExitM,
    formatted_distance: formatPoiDistance(distanceToExitM),
    exceeds_remaining_range: exceedsRemainingRange,
  };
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
    const isOppositeOneway = hasHeadingCheck
      ? angularDifferenceDeg(poi.road_heading_deg!, proj.headingDeg) > 90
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

/**
 * Evaluates the **Próxima Parada Más Cercana** model with anti-detour filtering,
 * `<= 250 m` / shared-exit unification (priority: `fuel` > `restaurant` > `rest_area`),
 * map-only exclusion (`lodging`/`tourism`), pure `rest_area` activation, and
 * `next_fuel` visibility threshold (`<= 5.0 km` / `<= 4 min`) with hysteresis
 * (`> 5.5 km` and `ETA > 4.5 min`) and pre-warm signal (`<= 6.0 km`).
 */
export function evaluateNearestStops<T extends PoiCandidateInput>(
  candidates: readonly T[],
  userProgressM: number,
  activeCategories: readonly PoiCategory[],
  options?: EvaluateNearestStopsOptions,
): NearestStopsResult<T> {
  const activeSet = new Set<PoiCategory>(activeCategories);
  const valid = candidates
    .filter((poi) => isValidWidgetCandidate(poi, userProgressM, activeSet))
    .sort(sortByExitThenDetour);

  const fuels = valid.filter((poi) => poi.category === "fuel");
  const fuel0 = fuels[0] ?? null;
  const fuel1 = fuels[1] ?? null;
  const restaurant0 = valid.find((poi) => poi.category === "restaurant") ?? null;
  const restArea0 = valid.find((poi) => poi.category === "rest_area") ?? null;

  const remainingRangeKm = options?.remainingRangeKm;
  const wasNextFuelVisible = Boolean(options?.wasNextFuelVisible);

  const fuelCandidate = fuel0
    ? toNearestStopCandidate(
        fuel0,
        userProgressM,
        collectCombinedCategories(fuel0, valid),
        remainingRangeKm,
      )
    : null;

  const shouldPrewarmNextFuel =
    fuelCandidate !== null &&
    fuelCandidate.distance_to_exit_m <=
      POI_ANTI_DETOUR_DEFAULTS.nextFuelPrewarmDistanceM;

  let nextFuelVisible = false;
  let nextFuelCandidate: NearestStopCandidateItem<T> | null = null;

  if (fuel0 && fuel1 && fuelCandidate) {
    const fuel0Dist = fuelCandidate.distance_to_exit_m;
    const fuel0EtaSec = getEtaSec(fuel0);
    const showTrigger =
      fuel0Dist <= POI_ANTI_DETOUR_DEFAULTS.nextFuelShowDistanceM ||
      (fuel0EtaSec !== null &&
        fuel0EtaSec <= POI_ANTI_DETOUR_DEFAULTS.nextFuelShowEtaSec);
    const hideTrigger =
      fuel0Dist > POI_ANTI_DETOUR_DEFAULTS.nextFuelHideDistanceM &&
      (fuel0EtaSec === null ||
        fuel0EtaSec > POI_ANTI_DETOUR_DEFAULTS.nextFuelHideEtaSec);

    nextFuelVisible = wasNextFuelVisible ? !hideTrigger : showTrigger;

    if (nextFuelVisible) {
      nextFuelCandidate = toNearestStopCandidate(
        fuel1,
        userProgressM,
        collectCombinedCategories(fuel1, valid),
        remainingRangeKm,
      );
    }
  }

  const restaurantUnifiedWithFuel =
    restaurant0 !== null &&
    ((fuel0 !== null && arePoisUnified(fuel0, restaurant0)) ||
      (nextFuelCandidate !== null &&
        arePoisUnified(nextFuelCandidate.poi, restaurant0)));

  const restaurantCandidate =
    restaurant0 && !restaurantUnifiedWithFuel
      ? toNearestStopCandidate(
          restaurant0,
          userProgressM,
          collectCombinedCategories(restaurant0, valid),
          remainingRangeKm,
        )
      : null;

  const restAreaUnifiedWithHigher =
    restArea0 !== null &&
    ((fuel0 !== null && arePoisUnified(fuel0, restArea0)) ||
      (nextFuelCandidate !== null &&
        arePoisUnified(nextFuelCandidate.poi, restArea0)) ||
      (restaurantCandidate !== null &&
        arePoisUnified(restaurantCandidate.poi, restArea0)));

  const restAreaCandidate =
    restArea0 && !restAreaUnifiedWithHigher
      ? toNearestStopCandidate(
          restArea0,
          userProgressM,
          ["rest_area"],
          remainingRangeKm,
        )
      : null;

  return {
    fuel: fuelCandidate,
    next_fuel: nextFuelCandidate,
    restaurant: restaurantCandidate,
    rest_area: restAreaCandidate,
    should_prewarm_next_fuel: shouldPrewarmNextFuel,
    next_fuel_visible: nextFuelVisible,
  };
}
