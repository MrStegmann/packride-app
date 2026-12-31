import { create } from "zustand";
import { TELEMETRY_DEFAULTS } from "@packride/shared-types";

export type DrivingCameraMode = "follow" | "free";
export type GpsPermissionStatus = "unknown" | "granted" | "denied";
export type AdaptiveSamplingIntervalMs = 2000 | 5000 | 30000;

export interface LaggingAlert {
  memberId: string;
  displayName: string;
  reason: "distance" | "stopped" | "both";
  distanceBehindLeaderM: number;
  stoppedDurationSec: number;
}

export interface DrivingState {
  activeGroupId: string | null;
  activeRouteId: string | null;
  isTripActive: boolean;
  isDriving: boolean;
  samplingIntervalMs: AdaptiveSamplingIntervalMs;
  cameraMode: DrivingCameraMode;
  currentSpeedKmh: number;
  speedLimitKmh: number;
  isSpeeding: boolean;
  ownProgressSM: number;
  laggingAlert: LaggingAlert | null;
  gpsPermissionStatus: GpsPermissionStatus;
  isChannelConnected: boolean;
  autoRotateEnabled: boolean;
  tripTotalDistanceM: number | null;
  ownSeq: number;
}

export interface DrivingActions {
  startTrip: (input: {
    groupId: string;
    routeId: string | null;
    totalDistanceM?: number | null;
  }) => void;
  endTrip: () => void;
  setIsDriving: (isDriving: boolean) => void;
  setSamplingIntervalMs: (intervalMs: AdaptiveSamplingIntervalMs) => void;
  setCameraMode: (mode: DrivingCameraMode) => void;
  setHudTelemetry: (input: {
    currentSpeedKmh: number;
    speedLimitKmh: number;
    isSpeeding: boolean;
    ownProgressSM: number;
  }) => void;
  setLaggingAlert: (alert: LaggingAlert | null) => void;
  setGpsPermissionStatus: (status: GpsPermissionStatus) => void;
  setChannelConnected: (connected: boolean) => void;
  setAutoRotateEnabled: (enabled: boolean) => void;
  setTripTotalDistanceM: (distanceM: number | null) => void;
  setOwnSeq: (seq: number) => void;
  reset: () => void;
}

export type DrivingStore = DrivingState & DrivingActions;

export const INITIAL_DRIVING_STATE: DrivingState = {
  activeGroupId: null,
  activeRouteId: null,
  isTripActive: false,
  isDriving: false,
  samplingIntervalMs: TELEMETRY_DEFAULTS.stoppedIntervalMs,
  cameraMode: "follow",
  currentSpeedKmh: 0,
  speedLimitKmh: 90,
  isSpeeding: false,
  ownProgressSM: 0,
  laggingAlert: null,
  gpsPermissionStatus: "unknown",
  isChannelConnected: false,
  autoRotateEnabled: false,
  tripTotalDistanceM: null,
  ownSeq: 0,
};

function normalizeDistanceM(distanceM: number | null | undefined): number | null {
  if (typeof distanceM !== "number" || !Number.isFinite(distanceM) || distanceM <= 0) {
    return null;
  }
  return distanceM;
}

function isSameLaggingAlert(a: LaggingAlert | null, b: LaggingAlert | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.memberId === b.memberId &&
    a.displayName === b.displayName &&
    a.reason === b.reason &&
    Math.round(a.distanceBehindLeaderM) === Math.round(b.distanceBehindLeaderM) &&
    Math.round(a.stoppedDurationSec) === Math.round(b.stoppedDurationSec)
  );
}

export function createDrivingStore() {
  return create<DrivingStore>((set) => ({
    ...INITIAL_DRIVING_STATE,

    startTrip: ({ groupId, routeId, totalDistanceM }) =>
      set({
        activeGroupId: groupId,
        activeRouteId: routeId,
        isTripActive: true,
        cameraMode: "follow",
        tripTotalDistanceM: normalizeDistanceM(totalDistanceM),
      }),

    endTrip: () =>
      set((state) => ({
        ...INITIAL_DRIVING_STATE,
        autoRotateEnabled: state.autoRotateEnabled,
      })),

    setIsDriving: (isDriving) =>
      set((state) => (state.isDriving === isDriving ? state : { isDriving })),

    setSamplingIntervalMs: (samplingIntervalMs) =>
      set((state) =>
        state.samplingIntervalMs === samplingIntervalMs
          ? state
          : { samplingIntervalMs },
      ),

    setCameraMode: (cameraMode) =>
      set((state) => (state.cameraMode === cameraMode ? state : { cameraMode })),

    setHudTelemetry: ({ currentSpeedKmh, speedLimitKmh, isSpeeding, ownProgressSM }) =>
      set((state) => {
        const roundedSpeed = Math.max(0, Math.round(currentSpeedKmh));
        const roundedProgress = Math.max(0, Math.round(ownProgressSM));
        if (
          state.currentSpeedKmh === roundedSpeed &&
          state.speedLimitKmh === speedLimitKmh &&
          state.isSpeeding === isSpeeding &&
          state.ownProgressSM === roundedProgress
        ) {
          return state;
        }
        return {
          currentSpeedKmh: roundedSpeed,
          speedLimitKmh,
          isSpeeding,
          ownProgressSM: roundedProgress,
        };
      }),

    setLaggingAlert: (laggingAlert) =>
      set((state) =>
        isSameLaggingAlert(state.laggingAlert, laggingAlert)
          ? state
          : { laggingAlert },
      ),

    setGpsPermissionStatus: (gpsPermissionStatus) =>
      set((state) =>
        state.gpsPermissionStatus === gpsPermissionStatus
          ? state
          : { gpsPermissionStatus },
      ),

    setChannelConnected: (isChannelConnected) =>
      set((state) =>
        state.isChannelConnected === isChannelConnected
          ? state
          : { isChannelConnected },
      ),

    setAutoRotateEnabled: (autoRotateEnabled) =>
      set((state) =>
        state.autoRotateEnabled === autoRotateEnabled
          ? state
          : { autoRotateEnabled },
      ),

    setTripTotalDistanceM: (distanceM) =>
      set((state) => {
        const normalized = normalizeDistanceM(distanceM);
        return state.tripTotalDistanceM === normalized
          ? state
          : { tripTotalDistanceM: normalized };
      }),

    setOwnSeq: (ownSeq) =>
      set((state) => (state.ownSeq === ownSeq ? state : { ownSeq })),

    reset: () => set({ ...INITIAL_DRIVING_STATE }),
  }));
}

export const useDrivingStore = createDrivingStore();
