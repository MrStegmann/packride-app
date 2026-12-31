import * as Location from "expo-location";
import {
  computeAdaptiveGpsIntervalMs,
  computeCumulativeDistances,
  createInitialDrivingHysteresisState,
  getSpeedLimitFallbackKmh,
  isSpeeding,
  projectPointOntoPolyline,
  smoothGnssSample,
  updateDrivingHysteresis,
  type DrivingHysteresisState,
  type LatLng,
  type RoadClass,
  type SmoothedGnssState,
} from "@packride/geo-core";
import {
  TELEMETRY_DEFAULTS,
  type TelemetryFrameDTO,
} from "@packride/shared-types";
import { safeLogger } from "../../../shared/safe-logger.ts";
import type {
  AdaptiveSamplingIntervalMs,
  GpsPermissionStatus,
} from "../store/use-driving-store.ts";

export interface LocationSampleMeta {
  maxspeedKmh?: number | null;
  roadClass?: RoadClass | null;
}

export interface LocationServiceCallbacks {
  onFrame: (frame: TelemetryFrameDTO) => void;
  onHudUpdate: (hud: {
    isDriving: boolean;
    samplingIntervalMs: AdaptiveSamplingIntervalMs;
    currentSpeedKmh: number;
    speedLimitKmh: number;
    isSpeeding: boolean;
    ownProgressSM: number;
    ownSeq: number;
  }) => void;
  onPermissionChange: (status: GpsPermissionStatus) => void;
}

export interface LocationServiceStartOptions {
  memberId: string;
  routePolyline: readonly LatLng[];
  estimatedRangeKm?: number | null;
  roadMeta?: LocationSampleMeta;
  callbacks: LocationServiceCallbacks;
}

export const BACKGROUND_LOCATION_TASK_NAME = "PACKRIDE_BACKGROUND_LOCATION_TASK";

const activeBackgroundHandlers = new Set<(location: Location.LocationObject | null) => void>();

/**
 * Dispatches location updates received from an OS background task (`TaskManager.defineTask`)
 * to active `LocationService` instances.
 */
export function dispatchBackgroundLocations(locations: readonly Location.LocationObject[]) {
  const latest = locations[locations.length - 1] ?? null;
  for (const handler of activeBackgroundHandlers) {
    handler(latest);
  }
}

/**
 * Adaptive foreground/background GNSS service (`expo-location`) with driving hysteresis
 * (`FR-001`–`FR-003`), dynamic interval switching (`2 s / 5 s / 30 s`), polyline projection `s`,
 * safe retention on GPS loss, Android Foreground Service (`startLocationUpdatesAsync`),
 * and defensive permission handling (`FR-016`).
 */
export class LocationService {
  private subscription: Location.LocationSubscription | null = null;
  private isUsingBackgroundUpdates = false;
  private isRunning = false;
  private currentIntervalMs: AdaptiveSamplingIntervalMs = TELEMETRY_DEFAULTS.stoppedIntervalMs;
  private hysteresisState: DrivingHysteresisState = createInitialDrivingHysteresisState();
  private smoothedGnss: SmoothedGnssState | null = null;
  private lastProgressSM = 0;
  private seq = 0;

  private memberId: string | null = null;
  private routePolyline: readonly LatLng[] = [];
  private cumulativeDistances: number[] = [];
  private estimatedRangeKm: number | null = null;
  private roadMeta: LocationSampleMeta | undefined;
  private callbacks: LocationServiceCallbacks | null = null;

  private readonly backgroundHandler = (location: Location.LocationObject | null) => {
    this.handleLocationSample(location);
  };

  public async checkAndRequestPermission(): Promise<GpsPermissionStatus> {
    try {
      const current = await Location.getForegroundPermissionsAsync();
      if (current.granted) {
        return "granted";
      }
      if (!current.canAskAgain) {
        return "denied";
      }
      const requested = await Location.requestForegroundPermissionsAsync();
      return requested.granted ? "granted" : "denied";
    } catch {
      safeLogger.warn("gps_permission_check_failed");
      return "denied";
    }
  }

  private async hasBackgroundPermission(): Promise<boolean> {
    try {
      const current = await Location.getBackgroundPermissionsAsync();
      if (current.granted) {
        return true;
      }
      if (!current.canAskAgain) {
        return false;
      }
      const requested = await Location.requestBackgroundPermissionsAsync();
      return requested.granted;
    } catch {
      safeLogger.warn("gps_background_permission_check_failed");
      return false;
    }
  }

  public async start(options: LocationServiceStartOptions): Promise<boolean> {
    this.stop();

    this.memberId = options.memberId;
    this.routePolyline = options.routePolyline;
    this.cumulativeDistances = computeCumulativeDistances(options.routePolyline);
    this.estimatedRangeKm = options.estimatedRangeKm ?? null;
    this.roadMeta = options.roadMeta;
    this.callbacks = options.callbacks;
    this.hysteresisState = createInitialDrivingHysteresisState();
    this.smoothedGnss = null;
    this.lastProgressSM = 0;
    this.seq = 0;
    // Start in high-accuracy city sampling so initial movement/fix is detected immediately
    // rather than stalling up to 30 s on a Balanced watcher; hysteresis will adapt afterwards.
    this.currentIntervalMs = TELEMETRY_DEFAULTS.cityIntervalMs;

    const permission = await this.checkAndRequestPermission();
    options.callbacks.onPermissionChange(permission);
    if (permission !== "granted") {
      return false;
    }

    this.isRunning = true;
    await this.emitInitialFix();
    await this.attachWatcher(this.currentIntervalMs);
    return true;
  }

  private async emitInitialFix(): Promise<void> {
    if (!this.isRunning || this.seq > 0) {
      return;
    }

    try {
      const lastKnown = await Location.getLastKnownPositionAsync();
      if (lastKnown && this.isRunning && this.seq === 0) {
        this.handleLocationSample(lastKnown);
      }
    } catch {
      // Ignore last-known lookup errors and fall back to active fix/watcher.
    }

    if (!this.isRunning || this.seq > 0) {
      return;
    }

    try {
      const current = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      if (current && this.isRunning && this.seq === 0) {
        this.handleLocationSample(current);
      }
    } catch {
      // Watcher will emit once a GNSS fix is available.
    }
  }

  public updateRoute(points: readonly LatLng[], roadMeta?: LocationSampleMeta) {
    this.routePolyline = points;
    this.cumulativeDistances = computeCumulativeDistances(points);
    if (roadMeta) {
      this.roadMeta = roadMeta;
    }
  }

  public stop() {
    this.isRunning = false;
    activeBackgroundHandlers.delete(this.backgroundHandler);
    if (this.subscription) {
      try {
        this.subscription.remove();
      } catch {
        // Ignore teardown errors if OS revoked location permissions.
      }
      this.subscription = null;
    }
    if (this.isUsingBackgroundUpdates) {
      this.isUsingBackgroundUpdates = false;
      void Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK_NAME).catch(() => {
        // Ignore teardown errors if task is not active or permissions were revoked.
      });
    }
  }

  private async attachWatcher(intervalMs: AdaptiveSamplingIntervalMs) {
    if (!this.isRunning) {
      return;
    }

    if (this.subscription) {
      try {
        this.subscription.remove();
      } catch {
        // Safe cleanup.
      }
      this.subscription = null;
    }

    const accuracy =
      intervalMs === TELEMETRY_DEFAULTS.stoppedIntervalMs
        ? Location.Accuracy.Balanced
        : Location.Accuracy.BestForNavigation;

    const canRunInBackground = await this.hasBackgroundPermission();
    if (!this.isRunning) {
      return;
    }

    if (canRunInBackground) {
      try {
        activeBackgroundHandlers.add(this.backgroundHandler);
        await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK_NAME, {
          accuracy,
          timeInterval: intervalMs,
          distanceInterval: 0,
          showsBackgroundLocationIndicator: true,
          pausesUpdatesAutomatically: false,
          foregroundService: {
            notificationTitle: "PackRide en ruta",
            notificationBody:
              "Manteniendo la telemetría del grupo activa mientras el viaje está en curso.",
            notificationColor: "#2563EB",
          },
        });
        this.isUsingBackgroundUpdates = true;
        safeLogger.info("gps_foreground_service_attached", { interval_ms: intervalMs });
        return;
      } catch {
        activeBackgroundHandlers.delete(this.backgroundHandler);
        this.isUsingBackgroundUpdates = false;
        safeLogger.warn("gps_foreground_service_fallback_watch", {
          interval_ms: intervalMs,
        });
      }
    }

    try {
      this.subscription = await Location.watchPositionAsync(
        {
          accuracy,
          timeInterval: intervalMs,
          distanceInterval: 0,
        },
        (location) => {
          this.handleLocationSample(location);
        },
      );
      safeLogger.info("gps_watcher_attached", { interval_ms: intervalMs });
    } catch {
      safeLogger.warn("gps_watcher_failed", { interval_ms: intervalMs });
      this.callbacks?.onPermissionChange("denied");
      this.isRunning = false;
    }
  }

  private handleLocationSample(location: Location.LocationObject | null) {
    if (!this.isRunning || !this.memberId || !this.callbacks) {
      return;
    }

    const nowMs = Date.now();
    const rawSpeedMs = location?.coords?.speed;
    const rawSpeedKmh =
      typeof rawSpeedMs === "number" && Number.isFinite(rawSpeedMs) && rawSpeedMs >= 0
        ? rawSpeedMs * 3.6
        : null;

    // Update hysteresis with safe retention when rawSpeedKmh is null (tunnel).
    this.hysteresisState = updateDrivingHysteresis(this.hysteresisState, {
      speedKmh: rawSpeedKmh,
      nowMs,
    });

    if (!location?.coords) {
      this.callbacks.onHudUpdate({
        isDriving: this.hysteresisState.isDriving,
        samplingIntervalMs: this.currentIntervalMs,
        currentSpeedKmh: Math.round(this.smoothedGnss?.speedKmh ?? 0),
        speedLimitKmh: this.resolveSpeedLimitKmh(),
        isSpeeding: false,
        ownProgressSM: this.lastProgressSM,
        ownSeq: this.seq,
      });
      return;
    }

    const rawHeadingDeg =
      typeof location.coords.heading === "number" &&
      Number.isFinite(location.coords.heading) &&
      location.coords.heading >= 0
        ? location.coords.heading
        : (this.smoothedGnss?.headingDeg ?? 0);

    this.smoothedGnss = smoothGnssSample(this.smoothedGnss, {
      speedKmh: rawSpeedKmh ?? (this.smoothedGnss?.speedKmh ?? 0),
      headingDeg: rawHeadingDeg,
    });

    const projection = projectPointOntoPolyline(
      { lat: location.coords.latitude, lng: location.coords.longitude },
      this.routePolyline,
      this.cumulativeDistances,
    );
    this.lastProgressSM = projection.sMeters;

    const speedLimitKmh = this.resolveSpeedLimitKmh();
    const speeding = isSpeeding(
      this.smoothedGnss.speedKmh,
      speedLimitKmh,
      TELEMETRY_DEFAULTS.speedWarningDeltaKmh,
    );

    const nextInterval = computeAdaptiveGpsIntervalMs({
      speedKmh: this.smoothedGnss.speedKmh,
      isDriving: this.hysteresisState.isDriving,
    });

    if (nextInterval !== this.currentIntervalMs) {
      this.currentIntervalMs = nextInterval;
      void this.attachWatcher(nextInterval);
    }

    this.seq += 1;
    const frame: TelemetryFrameDTO = {
      member_id: this.memberId,
      seq: this.seq,
      lat: location.coords.latitude,
      lng: location.coords.longitude,
      heading_deg: this.smoothedGnss.headingDeg,
      speed_kmh: this.smoothedGnss.speedKmh,
      progress_s_m: projection.sMeters,
      is_driving: this.hysteresisState.isDriving,
      is_off_route: projection.lateralDistanceM > TELEMETRY_DEFAULTS.offRouteThresholdM,
      is_estimated_dead_reckoning: false,
      estimated_range_km: this.estimatedRangeKm,
      ts: new Date(nowMs).toISOString(),
    };

    this.callbacks.onFrame(frame);
    this.callbacks.onHudUpdate({
      isDriving: this.hysteresisState.isDriving,
      samplingIntervalMs: this.currentIntervalMs,
      currentSpeedKmh: Math.round(this.smoothedGnss.speedKmh),
      speedLimitKmh,
      isSpeeding: speeding,
      ownProgressSM: projection.sMeters,
      ownSeq: this.seq,
    });
  }

  private resolveSpeedLimitKmh(): number {
    if (
      this.roadMeta?.maxspeedKmh &&
      Number.isFinite(this.roadMeta.maxspeedKmh) &&
      this.roadMeta.maxspeedKmh > 0
    ) {
      return this.roadMeta.maxspeedKmh;
    }
    return getSpeedLimitFallbackKmh(this.roadMeta?.roadClass ?? "unknown");
  }
}
