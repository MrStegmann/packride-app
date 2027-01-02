import { haversineDistanceMeters } from "@packride/geo-core";
import type { PoiDTO } from "@packride/shared-types";

export const REFUEL_DWELL_DEFAULTS = {
  radiusM: 100,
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
 * Monitors dwell (`<= 100 m`, `< 10 km/h`, `>= 15 s` continuous) after an accepted stop:
 * - Emits `stop_completed` for any accepted stop POI (resets reminder snoozes).
 * - Emits `refuel_prompt` when dwelling within `100 m` of any known `fuel` POI
 *   (even if `acceptedStopPoi.category !== "fuel"`), disabled for copilots.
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

  // Refuel prompt fires when dwelling <= 100 m near any known `fuel` POI
  // after an accepted stop (even when acceptedStopPoi is another category),
  // disabled for copilots.
  let nextRefuelStartedAtMs = state.refuelStartedAtMs;
  let refuelPromptEmitted = state.refuelPromptEmitted;
  let activeStation = state.activeStation;
  let emitRefuelPrompt = false;

  let nearestFuelPoi: PoiDTO | null = null;
  if (!input.isCopilot) {
    let bestDist = Infinity;
    const candidates: readonly PoiDTO[] =
      input.acceptedStopPoi.category === "fuel" &&
      !input.knownPois.some((p) => p.id === input.acceptedStopPoi!.id)
        ? [input.acceptedStopPoi, ...input.knownPois]
        : input.knownPois;

    for (const poi of candidates) {
      if (poi.category !== "fuel") {
        continue;
      }
      const dist = haversineDistanceMeters(
        { lat: input.lat, lng: input.lng },
        { lat: poi.lat, lng: poi.lng },
      );
      if (dist <= REFUEL_DWELL_DEFAULTS.radiusM && dist < bestDist) {
        bestDist = dist;
        nearestFuelPoi = poi;
      }
    }
  }

  if (nearestFuelPoi) {
    if (nextRefuelStartedAtMs === null || activeStation?.id !== nearestFuelPoi.id) {
      nextRefuelStartedAtMs = input.nowMs;
      activeStation = nearestFuelPoi;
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
