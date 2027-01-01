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

function findNearestFuelPoiWithinRadius(
  lat: number,
  lng: number,
  pois: readonly PoiDTO[],
  radiusM: number,
): PoiDTO | null {
  let nearest: PoiDTO | null = null;
  let nearestDist = radiusM;
  for (const poi of pois) {
    if (poi.category !== "fuel") {
      continue;
    }
    const dist = haversineDistanceMeters({ lat, lng }, { lat: poi.lat, lng: poi.lng });
    if (dist <= nearestDist) {
      nearestDist = dist;
      nearest = poi;
    }
  }
  return nearest;
}

/**
 * Monitors dwell (`<= 100 m`, `< 10 km/h`, `>= 15 s` continuous) after an accepted stop:
 * - Emits `stop_completed` for any accepted stop POI (resets reminder snoozes).
 * - Emits `refuel_prompt` when near any `fuel` POI (disabled for copilots).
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

  // Refuel prompt disabled for copilots
  let nextRefuelStartedAtMs = state.refuelStartedAtMs;
  let refuelPromptEmitted = state.refuelPromptEmitted;
  let activeStation = state.activeStation;
  let emitRefuelPrompt = false;

  if (!input.isCopilot) {
    const nearestFuel = findNearestFuelPoiWithinRadius(
      input.lat,
      input.lng,
      input.knownPois,
      REFUEL_DWELL_DEFAULTS.radiusM,
    );
    if (nearestFuel) {
      if (nextRefuelStartedAtMs === null || activeStation?.id !== nearestFuel.id) {
        nextRefuelStartedAtMs = input.nowMs;
        activeStation = nearestFuel;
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
