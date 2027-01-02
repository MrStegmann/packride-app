import * as Location from "expo-location";
import {
  computeAdaptiveGpsIntervalMs,
  computeCumulativeDistances,
  createInitialDrivingHysteresisState,
  evaluateOffRoute,
  getSpeedLimitFallbackKmh,
  haversineDistanceMeters,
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

export interface LocationFrameMeta {
  accuracyM?: number | null;
}

export interface LocationServiceCallbacks {
  onFrame: (frame: TelemetryFrameDTO) => void;
  onLocalFrame?: (frame: TelemetryFrameDTO, meta?: LocationFrameMeta) => void;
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
const LOCAL_SAMPLING_INTERVAL_MS = 1_000;
const LAST_KNOWN_MAX_AGE_MS = 10_000;
const LAST_KNOWN_REQUIRED_ACCURACY_M = 100;
const INITIAL_FIX_SPEED_MAX_AGE_MS = 2_000;
const FALLBACK_MIN_DISPLACEMENT_M = 1.5;
const STATIONARY_RADIUS_M = 3.0;
const STATIONARY_HOLD_MS = 2_000;
const STALE_SPEED_CHECK_INTERVAL_MS = 1_000;
const STALE_SPEED_TIMEOUT_MS = 3_500;
const ZERO_SPEED_DEADBAND_KMH = 1.5;
const MAX_PLAUSIBLE_SPEED_KMH = 350;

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
  private staleSpeedTimer: ReturnType<typeof setInterval> | null = null;
  private isUsingBackgroundUpdates = false;
  private isRunning = false;
  private attachGeneration = 0;
  private currentIntervalMs: AdaptiveSamplingIntervalMs = TELEMETRY_DEFAULTS.cityIntervalMs;
  private hysteresisState: DrivingHysteresisState = createInitialDrivingHysteresisState();
  private smoothedGnss: SmoothedGnssState | null = null;
  private lastSampleCoords: LatLng | null = null;
  private lastSampleTimestampMs: number | null = null;
  private lastSampleReceivedAtMs: number | null = null;
  private stationaryAnchorCoords: LatLng | null = null;
  private stationaryAnchorTimestampMs: number | null = null;
  private lastBroadcastAtMs = 0;
  private lastBroadcastDriving = false;
  private lastBroadcastOffRoute = false;
  private lastProgressSM = 0;
  private seq = 0;

  private memberId: string | null = null;
  private routePolyline: readonly LatLng[] = [];
  private cumulativeDistances: number[] = [];
  private lastSegmentIndex: number | undefined;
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
    this.lastSegmentIndex = undefined;
    this.estimatedRangeKm = options.estimatedRangeKm ?? null;
    this.roadMeta = options.roadMeta;
    this.callbacks = options.callbacks;
    this.hysteresisState = createInitialDrivingHysteresisState();
    this.smoothedGnss = null;
    this.lastSampleCoords = null;
    this.lastSampleTimestampMs = null;
    this.lastSampleReceivedAtMs = null;
    this.stationaryAnchorCoords = null;
    this.stationaryAnchorTimestampMs = null;
    this.lastBroadcastAtMs = 0;
    this.lastBroadcastDriving = false;
    this.lastBroadcastOffRoute = false;
    this.lastProgressSM = 0;
    this.seq = 0;
    // Keep local GNSS sampling at high accuracy (`1 s`, BestForNavigation) while
    // `currentIntervalMs` adapts (`2 s / 5 s / 30 s`) for outbound network broadcasts.
    this.currentIntervalMs = TELEMETRY_DEFAULTS.cityIntervalMs;

    const permission = await this.checkAndRequestPermission();
    options.callbacks.onPermissionChange(permission);
    if (permission !== "granted") {
      return false;
    }

    this.isRunning = true;
    this.startStaleSpeedWatchdog();
    await this.emitLastKnownFix();
    this.requestInitialCurrentPosition();
    await this.attachWatcher();
    return true;
  }

  private async emitLastKnownFix(): Promise<void> {
    if (!this.isRunning || this.seq > 0) {
      return;
    }

    try {
      const lastKnown = await Location.getLastKnownPositionAsync({
        maxAge: LAST_KNOWN_MAX_AGE_MS,
        requiredAccuracy: LAST_KNOWN_REQUIRED_ACCURACY_M,
      });
      if (lastKnown && this.isRunning && this.seq === 0) {
        this.handleLocationSample(lastKnown);
      }
    } catch {
      // Ignore last-known lookup errors and fall back to active fix/watcher.
    }
  }

  private requestInitialCurrentPosition(): void {
    if (!this.isRunning || this.seq > 0) {
      return;
    }

    const generation = this.attachGeneration;
    void Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.High,
    })
      .then((current) => {
        if (
          current &&
          this.isRunning &&
          generation === this.attachGeneration &&
          this.seq === 0
        ) {
          this.handleLocationSample(current);
        }
      })
      .catch(() => {
        // Watcher will emit once a GNSS fix is available.
      });
  }

  public setEstimatedRangeKm(rangeKm: number | null): void {
    this.estimatedRangeKm =
      typeof rangeKm === "number" && Number.isFinite(rangeKm) && rangeKm >= 0
        ? rangeKm
        : null;
  }

  public updateRoute(
    points: readonly LatLng[],
    roadMeta?: LocationSampleMeta,
    cumulativeDistances?: readonly number[],
  ) {
    this.routePolyline = points;
    this.cumulativeDistances =
      cumulativeDistances && cumulativeDistances.length === points.length
        ? [...cumulativeDistances]
        : computeCumulativeDistances(points);
    this.lastSegmentIndex = undefined;
    if (roadMeta) {
      this.updateRoadMeta(roadMeta);
    }
  }

  public updateRoadMeta(roadMeta: LocationSampleMeta | undefined) {
    this.roadMeta = roadMeta;
    if (!this.isRunning || !this.callbacks) {
      return;
    }
    const speedLimitKmh = this.resolveSpeedLimitKmh();
    const currentSpeed = this.smoothedGnss?.speedKmh ?? 0;
    const speeding = isSpeeding(
      currentSpeed,
      speedLimitKmh,
      TELEMETRY_DEFAULTS.speedWarningDeltaKmh,
    );
    this.callbacks.onHudUpdate({
      isDriving: this.hysteresisState.isDriving,
      samplingIntervalMs: this.currentIntervalMs,
      currentSpeedKmh: Math.round(currentSpeed),
      speedLimitKmh,
      isSpeeding: speeding,
      ownProgressSM: this.lastProgressSM,
      ownSeq: this.seq,
    });
  }

  public stop() {
    this.isRunning = false;
    this.attachGeneration += 1;
    this.stopStaleSpeedWatchdog();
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

  private async attachWatcher() {
    if (!this.isRunning) {
      return;
    }

    const generation = ++this.attachGeneration;

    if (this.subscription) {
      try {
        this.subscription.remove();
      } catch {
        // Safe cleanup.
      }
      this.subscription = null;
    }

    const accuracy = Location.Accuracy.BestForNavigation;

    const canRunInBackground = await this.hasBackgroundPermission();
    if (!this.isRunning || generation !== this.attachGeneration) {
      return;
    }

    if (canRunInBackground) {
      try {
        activeBackgroundHandlers.add(this.backgroundHandler);
        await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK_NAME, {
          accuracy,
          timeInterval: LOCAL_SAMPLING_INTERVAL_MS,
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
        if (!this.isRunning || generation !== this.attachGeneration) {
          activeBackgroundHandlers.delete(this.backgroundHandler);
          void Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK_NAME).catch(() => undefined);
          return;
        }
        this.isUsingBackgroundUpdates = true;
        safeLogger.info("gps_foreground_service_attached", {
          interval_ms: LOCAL_SAMPLING_INTERVAL_MS,
        });
        return;
      } catch {
        activeBackgroundHandlers.delete(this.backgroundHandler);
        this.isUsingBackgroundUpdates = false;
        safeLogger.warn("gps_foreground_service_fallback_watch", {
          interval_ms: LOCAL_SAMPLING_INTERVAL_MS,
        });
      }
    }

    if (!this.isRunning || generation !== this.attachGeneration) {
      return;
    }

    try {
      const subscription = await Location.watchPositionAsync(
        {
          accuracy,
          timeInterval: LOCAL_SAMPLING_INTERVAL_MS,
          distanceInterval: 0,
        },
        (location) => {
          this.handleLocationSample(location);
        },
      );
      if (!this.isRunning || generation !== this.attachGeneration) {
        subscription.remove();
        return;
      }
      this.subscription = subscription;
      safeLogger.info("gps_watcher_attached", { interval_ms: LOCAL_SAMPLING_INTERVAL_MS });
    } catch {
      safeLogger.warn("gps_watcher_failed", { interval_ms: LOCAL_SAMPLING_INTERVAL_MS });
      this.callbacks?.onPermissionChange("denied");
      this.isRunning = false;
    }
  }

  private startStaleSpeedWatchdog() {
    this.stopStaleSpeedWatchdog();
    this.staleSpeedTimer = setInterval(() => {
      this.checkStaleSpeed();
    }, STALE_SPEED_CHECK_INTERVAL_MS);
  }

  private stopStaleSpeedWatchdog() {
    if (this.staleSpeedTimer) {
      clearInterval(this.staleSpeedTimer);
      this.staleSpeedTimer = null;
    }
  }

  private checkStaleSpeed(nowMs = Date.now()) {
    if (!this.isRunning || !this.memberId || !this.callbacks) {
      return;
    }
    if (
      this.lastSampleReceivedAtMs === null ||
      nowMs - this.lastSampleReceivedAtMs < STALE_SPEED_TIMEOUT_MS
    ) {
      return;
    }
    if ((this.smoothedGnss?.speedKmh ?? 0) <= 0) {
      return;
    }

    // No fresh GNSS fix within STALE_SPEED_TIMEOUT_MS: clear stale speed so the HUD
    // never stays stuck at a previous non-zero value when the user/pointer is stopped.
    if (this.smoothedGnss) {
      this.smoothedGnss = {
        ...this.smoothedGnss,
        speedKmh: 0,
      };
    }

    // Pass `null` to hysteresis to retain `isDriving` safely during brief signal drops.
    this.hysteresisState = updateDrivingHysteresis(this.hysteresisState, {
      speedKmh: null,
      nowMs,
    });

    this.currentIntervalMs = computeAdaptiveGpsIntervalMs({
      speedKmh: 0,
      isDriving: this.hysteresisState.isDriving,
    });

    this.callbacks.onHudUpdate({
      isDriving: this.hysteresisState.isDriving,
      samplingIntervalMs: this.currentIntervalMs,
      currentSpeedKmh: 0,
      speedLimitKmh: this.resolveSpeedLimitKmh(),
      isSpeeding: false,
      ownProgressSM: this.lastProgressSM,
      ownSeq: this.seq,
    });

    if (this.lastSampleCoords) {
      this.seq += 1;
      const frame: TelemetryFrameDTO = {
        member_id: this.memberId,
        seq: this.seq,
        lat: this.lastSampleCoords.lat,
        lng: this.lastSampleCoords.lng,
        heading_deg: this.smoothedGnss?.headingDeg ?? 0,
        speed_kmh: 0,
        progress_s_m: this.lastProgressSM,
        is_driving: this.hysteresisState.isDriving,
        is_off_route: this.lastBroadcastOffRoute,
        is_estimated_dead_reckoning: false,
        estimated_range_km: this.estimatedRangeKm,
        ts: new Date(nowMs).toISOString(),
      };
      this.callbacks.onLocalFrame?.(frame);
      this.lastBroadcastAtMs = nowMs;
      this.lastBroadcastDriving = this.hysteresisState.isDriving;
      this.callbacks.onFrame(frame);
    }
  }

  private handleLocationSample(location: Location.LocationObject | null) {
    if (!this.isRunning || !this.memberId || !this.callbacks) {
      return;
    }

    const nowMs = Date.now();
    const sampleTsMs =
      location && typeof location.timestamp === "number" && Number.isFinite(location.timestamp)
        ? location.timestamp
        : nowMs;

    if (
      location?.coords &&
      this.lastSampleTimestampMs !== null &&
      sampleTsMs <= this.lastSampleTimestampMs
    ) {
      return;
    }

    const dtMs =
      this.lastSampleTimestampMs !== null && sampleTsMs > this.lastSampleTimestampMs
        ? sampleTsMs - this.lastSampleTimestampMs
        : undefined;
    const sampleAgeMs = Math.max(0, nowMs - sampleTsMs);

    const rawSpeedMs = location?.coords?.speed;
    let rawSpeedKmh: number | null;
    if (this.seq === 0 && sampleAgeMs > INITIAL_FIX_SPEED_MAX_AGE_MS) {
      // Never seed the speedometer with a stale cached fix's speed.
      rawSpeedKmh = 0;
    } else if (
      typeof rawSpeedMs === "number" &&
      Number.isFinite(rawSpeedMs) &&
      rawSpeedMs >= 0
    ) {
      const converted = Math.min(MAX_PLAUSIBLE_SPEED_KMH, rawSpeedMs * 3.6);
      rawSpeedKmh = converted < ZERO_SPEED_DEADBAND_KMH ? 0 : converted;
    } else {
      rawSpeedKmh = null;
    }

    let distanceM: number | null = null;
    let isStationary = false;
    if (location?.coords) {
      const currentCoords: LatLng = {
        lat: location.coords.latitude,
        lng: location.coords.longitude,
      };
      distanceM = this.lastSampleCoords
        ? haversineDistanceMeters(this.lastSampleCoords, currentCoords)
        : null;

      if (this.stationaryAnchorCoords === null || this.stationaryAnchorTimestampMs === null) {
        this.stationaryAnchorCoords = currentCoords;
        this.stationaryAnchorTimestampMs = sampleTsMs;
      } else {
        const distFromAnchorM = haversineDistanceMeters(
          this.stationaryAnchorCoords,
          currentCoords,
        );
        if (distFromAnchorM >= STATIONARY_RADIUS_M) {
          this.stationaryAnchorCoords = currentCoords;
          this.stationaryAnchorTimestampMs = sampleTsMs;
        } else if (sampleTsMs - this.stationaryAnchorTimestampMs >= STATIONARY_HOLD_MS) {
          isStationary = true;
        }
      }

      if (rawSpeedKmh === null && distanceM !== null && dtMs && dtMs > 0) {
        if (distanceM < FALLBACK_MIN_DISPLACEMENT_M) {
          rawSpeedKmh = 0;
        } else {
          const derivedKmh = (distanceM / (dtMs / 1000)) * 3.6;
          if (Number.isFinite(derivedKmh) && derivedKmh <= MAX_PLAUSIBLE_SPEED_KMH) {
            rawSpeedKmh = derivedKmh < ZERO_SPEED_DEADBAND_KMH ? 0 : derivedKmh;
          }
        }
      }

      // Override stale non-zero OS speed when the pointer has not physically moved.
      if (
        isStationary ||
        (distanceM !== null &&
          dtMs !== undefined &&
          dtMs >= 1_500 &&
          distanceM < FALLBACK_MIN_DISPLACEMENT_M)
      ) {
        rawSpeedKmh = 0;
      }
    }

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

    if (!this.smoothedGnss) {
      this.smoothedGnss = smoothGnssSample(null, {
        speedKmh: rawSpeedKmh ?? 0,
        headingDeg: rawHeadingDeg,
        dtMs,
      });
    } else if (rawSpeedKmh === 0) {
      // Snap immediately to 0 when stopped instead of decaying slowly via EMA.
      this.smoothedGnss = {
        ...this.smoothedGnss,
        speedKmh: 0,
      };
    } else if (rawSpeedKmh !== null) {
      this.smoothedGnss = smoothGnssSample(this.smoothedGnss, {
        speedKmh: rawSpeedKmh,
        headingDeg: rawHeadingDeg,
        dtMs,
      });
    }

    this.lastSampleCoords = {
      lat: location.coords.latitude,
      lng: location.coords.longitude,
    };
    this.lastSampleTimestampMs = sampleTsMs;
    this.lastSampleReceivedAtMs = nowMs;

    const projection = projectPointOntoPolyline(
      this.lastSampleCoords,
      this.routePolyline,
      this.cumulativeDistances,
      this.lastSegmentIndex,
    );
    this.lastSegmentIndex = projection.segmentIndex;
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
    this.currentIntervalMs = nextInterval;

    const rawAccuracyM = location?.coords?.accuracy;
    const accuracyM =
      typeof rawAccuracyM === "number" && Number.isFinite(rawAccuracyM) && rawAccuracyM > 0
        ? rawAccuracyM
        : null;

    const offRouteEval = evaluateOffRoute({
      lateralDistanceM: projection.lateralDistanceM,
      routeHeadingDeg: projection.headingDeg,
      headingDeg: this.smoothedGnss.headingDeg,
      speedKmh: this.smoothedGnss.speedKmh,
      accuracyM,
      baseThresholdM: TELEMETRY_DEFAULTS.offRouteThresholdM,
    });
    const isOffRoute = offRouteEval.isOffRoute;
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
      is_off_route: isOffRoute,
      is_estimated_dead_reckoning: false,
      estimated_range_km: this.estimatedRangeKm,
      ts: new Date(nowMs).toISOString(),
    };

    this.callbacks.onLocalFrame?.(frame, { accuracyM });

    const stateChanged =
      this.lastBroadcastDriving !== this.hysteresisState.isDriving ||
      this.lastBroadcastOffRoute !== isOffRoute;
    const shouldBroadcast =
      !this.callbacks.onLocalFrame ||
      this.lastBroadcastAtMs === 0 ||
      stateChanged ||
      nowMs - this.lastBroadcastAtMs >= this.currentIntervalMs;

    if (shouldBroadcast) {
      this.lastBroadcastAtMs = nowMs;
      this.lastBroadcastDriving = this.hysteresisState.isDriving;
      this.lastBroadcastOffRoute = isOffRoute;
      this.callbacks.onFrame(frame);
    }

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
