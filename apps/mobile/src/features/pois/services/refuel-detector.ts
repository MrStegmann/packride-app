import { haversineDistanceMeters } from "@packride/geo-core";
import type { PoiDTO } from "@packride/shared-types";

export const REFUEL_DWELL_DEFAULTS = {
  radiusM: 25,
  maxSpeedKmh: 10,
  minDwellMs: 15_000,
} as const;

export interface DwellDetectorState {
  stopStartedAtMs: number | null;
  refuelStartedAtMs: number | null;
  activeStation: PoiDTO | null;
  stopCompletedEmitted: boolean;
  refuelPromptEmitted: boolean;
}

export function createInitialDwellDetectorState(): DwellDetectorState {
  return {
    stopStartedAtMs: null,
    refuelStartedAtMs: null,
    activeStation: null,
    stopCompletedEmitted: false,
    refuelPromptEmitted: false,
  };
}

export interface DwellSampleInput {
  lat: number;
  lng: number;
  speedKmh: number;
  nowMs: number;
  acceptedStopPoi: PoiDTO | null;
  knownPois: readonly PoiDTO[];
  isCopilot: boolean;
}

export interface DwellDetectionResult {
  state: DwellDetectorState;
  emitStopCompleted: boolean;
  emitRefuelPrompt: boolean;
  station: PoiDTO | null;
}

/**
 * Monitors dwell (`<= 25 m`, `< 10 km/h`, `>= 15 s` continuous) after an accepted stop:
 * - Emits `stop_completed` for any accepted stop POI (resets reminder snoozes).
 * - Emits `refuel_prompt` ONLY when the accepted stop itself is a `fuel` POI (disabled for copilots).
 */
export function evaluateDwellSample(
  state: DwellDetectorState,
  input: DwellSampleInput,
): DwellDetectionResult {
  const isSlowEnough = input.speedKmh < REFUEL_DWELL_DEFAULTS.maxSpeedKmh;
  if (!input.acceptedStopPoi || !isSlowEnough) {
    return {
      state: createInitialDwellDetectorState(),
      emitStopCompleted: false,
      emitRefuelPrompt: false,
      station: null,
    };
  }

  let nextStopStartedAtMs = state.stopStartedAtMs;
  let stopCompletedEmitted = state.stopCompletedEmitted;
  let emitStopCompleted = false;

  const distToAcceptedStop = haversineDistanceMeters(
    { lat: input.lat, lng: input.lng },
    { lat: input.acceptedStopPoi.lat, lng: input.acceptedStopPoi.lng },
  );

  if (distToAcceptedStop <= REFUEL_DWELL_DEFAULTS.radiusM) {
    if (nextStopStartedAtMs === null) {
      nextStopStartedAtMs = input.nowMs;
    } else if (
      !stopCompletedEmitted &&
      input.nowMs - nextStopStartedAtMs >= REFUEL_DWELL_DEFAULTS.minDwellMs
    ) {
      stopCompletedEmitted = true;
      emitStopCompleted = true;
    }
  } else {
    nextStopStartedAtMs = null;
    stopCompletedEmitted = false;
  }

  // Refuel prompt ONLY fires for the accepted fuel stop itself (never for copilots
  // or unchosen nearby gas stations).
  let nextRefuelStartedAtMs = state.refuelStartedAtMs;
  let refuelPromptEmitted = state.refuelPromptEmitted;
  let activeStation = state.activeStation;
  let emitRefuelPrompt = false;

  const acceptedFuelStop =
    !input.isCopilot &&
    input.acceptedStopPoi.category === "fuel" &&
    distToAcceptedStop <= REFUEL_DWELL_DEFAULTS.radiusM
      ? input.acceptedStopPoi
      : null;

  if (acceptedFuelStop) {
    if (nextRefuelStartedAtMs === null || activeStation?.id !== acceptedFuelStop.id) {
      nextRefuelStartedAtMs = input.nowMs;
      activeStation = acceptedFuelStop;
      refuelPromptEmitted = false;
    } else if (
      !refuelPromptEmitted &&
      input.nowMs - nextRefuelStartedAtMs >= REFUEL_DWELL_DEFAULTS.minDwellMs
    ) {
      refuelPromptEmitted = true;
      emitRefuelPrompt = true;
    }
  } else {
    nextRefuelStartedAtMs = null;
    activeStation = null;
    refuelPromptEmitted = false;
  }

  return {
    state: {
      stopStartedAtMs: nextStopStartedAtMs,
      refuelStartedAtMs: nextRefuelStartedAtMs,
      activeStation,
      stopCompletedEmitted,
      refuelPromptEmitted,
    },
    emitStopCompleted,
    emitRefuelPrompt,
    station: emitRefuelPrompt ? activeStation : null,
  };
}
