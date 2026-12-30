export interface DrivingHysteresisState {
  isDriving: boolean;
  startCandidateSinceMs: number | null;
  stopCandidateSinceMs: number | null;
}

export const DRIVING_HYSTERESIS_DEFAULTS = {
  startSpeedKmh: 15,
  startHoldMs: 5_000,
  stopSpeedKmh: 5,
  stopHoldMs: 10_000,
  highwaySpeedThresholdKmh: 80,
  cityIntervalMs: 2_000 as const,
  highwayIntervalMs: 5_000 as const,
  stoppedIntervalMs: 30_000 as const,
};

export function createInitialDrivingHysteresisState(): DrivingHysteresisState {
  return {
    isDriving: false,
    startCandidateSinceMs: null,
    stopCandidateSinceMs: null,
  };
}

/**
 * Updates `IS_DRIVING` state with hysteresis and safe retention on GPS loss (FR-002, FR-003).
 * - GPS loss (`null` / `NaN` / negative) keeps `isDriving` unchanged and resets stop candidate.
 * - Entering driving requires `speedKmh > 15` sustained for `> 5_000 ms`.
 * - Leaving driving requires valid `speedKmh < 5` sustained for `> 10_000 ms`.
 */
export function updateDrivingHysteresis(
  state: DrivingHysteresisState,
  sample: { speedKmh: number | null; nowMs: number },
): DrivingHysteresisState {
  const { speedKmh, nowMs } = sample;

  if (speedKmh === null || !Number.isFinite(speedKmh) || speedKmh < 0) {
    // Retain current driving state safely on signal loss (e.g., tunnel).
    return {
      isDriving: state.isDriving,
      startCandidateSinceMs: null,
      stopCandidateSinceMs: null,
    };
  }

  if (!state.isDriving) {
    if (speedKmh > DRIVING_HYSTERESIS_DEFAULTS.startSpeedKmh) {
      const since = state.startCandidateSinceMs ?? nowMs;
      if (nowMs - since > DRIVING_HYSTERESIS_DEFAULTS.startHoldMs) {
        return {
          isDriving: true,
          startCandidateSinceMs: null,
          stopCandidateSinceMs: null,
        };
      }
      return {
        isDriving: false,
        startCandidateSinceMs: since,
        stopCandidateSinceMs: null,
      };
    }

    return {
      isDriving: false,
      startCandidateSinceMs: null,
      stopCandidateSinceMs: null,
    };
  }

  // Currently driving
  if (speedKmh < DRIVING_HYSTERESIS_DEFAULTS.stopSpeedKmh) {
    const since = state.stopCandidateSinceMs ?? nowMs;
    if (nowMs - since > DRIVING_HYSTERESIS_DEFAULTS.stopHoldMs) {
      return {
        isDriving: false,
        startCandidateSinceMs: null,
        stopCandidateSinceMs: null,
      };
    }
    return {
      isDriving: true,
      startCandidateSinceMs: null,
      stopCandidateSinceMs: since,
    };
  }

  return {
    isDriving: true,
    startCandidateSinceMs: null,
    stopCandidateSinceMs: null,
  };
}

/**
 * Returns adaptive GNSS sampling interval in ms (FR-001):
 * - `> 80 km/h` -> `5000`
 * - `!isDriving && speedKmh < 5` -> `30000`
 * - otherwise (urban / intersections) -> `2000`
 */
export function computeAdaptiveGpsIntervalMs(input: {
  speedKmh: number;
  isDriving: boolean;
}): 2000 | 5000 | 30000 {
  if (input.speedKmh > DRIVING_HYSTERESIS_DEFAULTS.highwaySpeedThresholdKmh) {
    return DRIVING_HYSTERESIS_DEFAULTS.highwayIntervalMs;
  }
  if (!input.isDriving && input.speedKmh < DRIVING_HYSTERESIS_DEFAULTS.stopSpeedKmh) {
    return DRIVING_HYSTERESIS_DEFAULTS.stoppedIntervalMs;
  }
  return DRIVING_HYSTERESIS_DEFAULTS.cityIntervalMs;
}
