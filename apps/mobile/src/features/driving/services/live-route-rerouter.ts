import {
  computeCumulativeDistances,
  evaluateOffRoute,
  OFF_ROUTE_DEFAULTS,
  projectPointOntoPolyline,
  type LatLng,
} from "@packride/geo-core";
import { TELEMETRY_DEFAULTS, type RoutePoint } from "@packride/shared-types";

export const DEFAULT_REROUTE_COOLDOWN_MS = 10_000;
export const DEFAULT_MIN_CONSECUTIVE_OFF_ROUTE = 2;

export interface GpsLocationMeta {
  headingDeg?: number | null;
  speedKmh?: number | null;
  accuracyM?: number | null;
}

export interface LiveRouteRerouterOptions {
  offRouteThresholdM?: number;
  cooldownMs?: number;
  minConsecutiveOffRoute?: number;
  now?: () => number;
  onReroute: (origin: RoutePoint, meta?: GpsLocationMeta) => Promise<boolean>;
  onReroutingChange?: (isRerouting: boolean) => void;
}

/**
 * Coordinates automatic GPS-based route recalculation while driving.
 *
 * Invariant: the destination is fixed and immutable; every reroute uses the
 * driver's live GPS coordinates as the new origin and never alters the destination.
 */
export class LiveRouteRerouter {
  private readonly offRouteThresholdM: number;
  private readonly cooldownMs: number;
  private readonly minConsecutiveOffRoute: number;
  private readonly now: () => number;
  private readonly onReroute: (
    origin: RoutePoint,
    meta?: GpsLocationMeta,
  ) => Promise<boolean>;
  private readonly onReroutingChange?: (isRerouting: boolean) => void;

  private destinationKey: string | null = null;
  private hasDestination = false;
  private routePolyline: readonly LatLng[] = [];
  private cumulativeDistances: number[] = [];
  private lastSegmentIndex: number | undefined;
  private inFlight = false;
  private lastAttemptAtMs = 0;
  private consecutiveOffRouteCount = 0;
  private version = 0;

  constructor(options: LiveRouteRerouterOptions) {
    this.offRouteThresholdM =
      options.offRouteThresholdM ?? TELEMETRY_DEFAULTS.offRouteThresholdM;
    this.cooldownMs = options.cooldownMs ?? DEFAULT_REROUTE_COOLDOWN_MS;
    this.minConsecutiveOffRoute = Math.max(
      1,
      options.minConsecutiveOffRoute ?? DEFAULT_MIN_CONSECUTIVE_OFF_ROUTE,
    );
    this.now = options.now ?? (() => Date.now());
    this.onReroute = options.onReroute;
    this.onReroutingChange = options.onReroutingChange;
  }

  public updateRoute(input: {
    destination: Pick<RoutePoint, "lat" | "lng"> | null;
    polyline: readonly LatLng[];
    cumulativeDistances?: readonly number[];
    waypointsKey?: string;
  }): void {
    const nextKey = input.destination
      ? `${input.destination.lat.toFixed(6)},${input.destination.lng.toFixed(6)}|${input.waypointsKey ?? ""}`
      : null;

    if (nextKey !== this.destinationKey) {
      this.destinationKey = nextKey;
      this.hasDestination = input.destination !== null;
      this.version += 1;
      this.lastAttemptAtMs = 0;
      this.consecutiveOffRouteCount = 0;
    }

    if (input.polyline !== this.routePolyline) {
      this.routePolyline = input.polyline;
      this.cumulativeDistances =
        input.cumulativeDistances &&
        input.cumulativeDistances.length === input.polyline.length
          ? [...input.cumulativeDistances]
          : computeCumulativeDistances(input.polyline);
      this.lastSegmentIndex = undefined;
      this.consecutiveOffRouteCount = 0;
    }
  }

  public reset(): void {
    this.destinationKey = null;
    this.hasDestination = false;
    this.routePolyline = [];
    this.cumulativeDistances = [];
    this.lastSegmentIndex = undefined;
    this.lastAttemptAtMs = 0;
    this.consecutiveOffRouteCount = 0;
    this.version += 1;
    if (this.inFlight) {
      this.inFlight = false;
      this.onReroutingChange?.(false);
    }
  }

  public isRerouting(): boolean {
    return this.inFlight;
  }

  /**
   * Evaluates a live GPS fix against the active polyline.
   * Triggers a recalculation from `point` to the fixed destination whenever:
   * - there is a destination and no active polyline yet, OR
   * - the driver is hard off-route (far lateral deviation), OR
   * - the driver stays off-route (distance or heading divergence) for
   *   `minConsecutiveOffRoute` consecutive fixes.
   *
   * Respects an in-flight guard and a cooldown window so GPS ticks never spam the proxy.
   */
  public async handleGpsLocation(
    point: LatLng,
    timestampMs?: number,
    meta?: GpsLocationMeta,
  ): Promise<boolean> {
    if (!this.hasDestination || this.inFlight) {
      return false;
    }
    if (
      !Number.isFinite(point.lat) ||
      !Number.isFinite(point.lng) ||
      point.lat < -90 ||
      point.lat > 90 ||
      point.lng < -180 ||
      point.lng > 180
    ) {
      return false;
    }

    const nowMs = timestampMs ?? this.now();
    if (this.lastAttemptAtMs > 0 && nowMs - this.lastAttemptAtMs < this.cooldownMs) {
      return false;
    }

    let shouldReroute = false;
    if (this.routePolyline.length < 2) {
      shouldReroute = true;
    } else {
      const projection = projectPointOntoPolyline(
        point,
        this.routePolyline,
        this.cumulativeDistances,
        this.lastSegmentIndex,
      );
      this.lastSegmentIndex = projection.segmentIndex;
      const evaluation = evaluateOffRoute({
        lateralDistanceM: projection.lateralDistanceM,
        routeHeadingDeg: projection.headingDeg,
        headingDeg: meta?.headingDeg,
        speedKmh: meta?.speedKmh,
        accuracyM: meta?.accuracyM,
        baseThresholdM: this.offRouteThresholdM,
      });

      if (!evaluation.isOffRoute) {
        this.consecutiveOffRouteCount = 0;
        return false;
      }

      this.consecutiveOffRouteCount += 1;
      shouldReroute =
        evaluation.isHardOffRoute ||
        this.consecutiveOffRouteCount >= this.minConsecutiveOffRoute;
    }

    if (!shouldReroute) {
      return false;
    }

    const requestVersion = this.version;
    this.inFlight = true;
    this.lastAttemptAtMs = nowMs;
    this.consecutiveOffRouteCount = 0;
    this.onReroutingChange?.(true);

    const hasReliableHeading =
      typeof meta?.headingDeg === "number" &&
      Number.isFinite(meta.headingDeg) &&
      meta.headingDeg >= 0 &&
      (typeof meta.speedKmh !== "number" ||
        !Number.isFinite(meta.speedKmh) ||
        meta.speedKmh >= OFF_ROUTE_DEFAULTS.minSpeedForHeadingKmh);
    const originMeta: GpsLocationMeta | undefined = hasReliableHeading
      ? {
          headingDeg: ((meta!.headingDeg! % 360) + 360) % 360,
          speedKmh: meta?.speedKmh,
          accuracyM: meta?.accuracyM,
        }
      : undefined;

    try {
      const originPoint: RoutePoint = {
        lat: point.lat,
        lng: point.lng,
        label: "Mi ubicación actual",
      };
      const ok = originMeta
        ? await this.onReroute(originPoint, originMeta)
        : await this.onReroute(originPoint);
      if (requestVersion !== this.version) {
        return false;
      }
      return ok;
    } finally {
      if (requestVersion === this.version) {
        this.inFlight = false;
        this.onReroutingChange?.(false);
      }
    }
  }
}
