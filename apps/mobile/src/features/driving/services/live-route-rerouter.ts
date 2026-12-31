import {
  computeCumulativeDistances,
  projectPointOntoPolyline,
  type LatLng,
} from "@packride/geo-core";
import { TELEMETRY_DEFAULTS, type RoutePoint } from "@packride/shared-types";

export const DEFAULT_REROUTE_COOLDOWN_MS = 10_000;

export interface LiveRouteRerouterOptions {
  offRouteThresholdM?: number;
  cooldownMs?: number;
  now?: () => number;
  onReroute: (origin: RoutePoint) => Promise<boolean>;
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
  private readonly now: () => number;
  private readonly onReroute: (origin: RoutePoint) => Promise<boolean>;
  private readonly onReroutingChange?: (isRerouting: boolean) => void;

  private destinationKey: string | null = null;
  private hasDestination = false;
  private routePolyline: readonly LatLng[] = [];
  private cumulativeDistances: number[] = [];
  private inFlight = false;
  private lastAttemptAtMs = 0;
  private version = 0;

  constructor(options: LiveRouteRerouterOptions) {
    this.offRouteThresholdM =
      options.offRouteThresholdM ?? TELEMETRY_DEFAULTS.offRouteThresholdM;
    this.cooldownMs = options.cooldownMs ?? DEFAULT_REROUTE_COOLDOWN_MS;
    this.now = options.now ?? (() => Date.now());
    this.onReroute = options.onReroute;
    this.onReroutingChange = options.onReroutingChange;
  }

  public updateRoute(input: {
    destination: Pick<RoutePoint, "lat" | "lng"> | null;
    polyline: readonly LatLng[];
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
    }

    if (input.polyline !== this.routePolyline) {
      this.routePolyline = input.polyline;
      this.cumulativeDistances = computeCumulativeDistances(input.polyline);
    }
  }

  public reset(): void {
    this.destinationKey = null;
    this.hasDestination = false;
    this.routePolyline = [];
    this.cumulativeDistances = [];
    this.lastAttemptAtMs = 0;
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
   * - the lateral distance from the active polyline exceeds `offRouteThresholdM`.
   *
   * Respects an in-flight guard and a cooldown window so GPS ticks never spam the proxy.
   */
  public async handleGpsLocation(point: LatLng, timestampMs?: number): Promise<boolean> {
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

    const lateralDistanceM =
      this.routePolyline.length >= 2
        ? projectPointOntoPolyline(
            point,
            this.routePolyline,
            this.cumulativeDistances,
          ).lateralDistanceM
        : Number.POSITIVE_INFINITY;

    if (lateralDistanceM <= this.offRouteThresholdM) {
      return false;
    }

    const requestVersion = this.version;
    this.inFlight = true;
    this.lastAttemptAtMs = nowMs;
    this.onReroutingChange?.(true);

    try {
      const ok = await this.onReroute({
        lat: point.lat,
        lng: point.lng,
        label: "Mi ubicación actual",
      });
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
