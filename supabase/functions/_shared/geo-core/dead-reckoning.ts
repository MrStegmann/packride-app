import {
  computeCumulativeDistances,
  pointAtDistanceOnPolyline,
} from "./linear-referencing.ts";
import type { LatLng } from "./polyline.ts";

export const DEAD_RECKONING_DEFAULTS = {
  startMs: 15_000,
  maxMs: 120_000,
  recoveryDurationMs: 1_200,
  minSpeedKmh: 5,
  maxSpeedKmh: 130,
  fallbackSpeedKmh: 60,
} as const;

export interface ReferenceSpeedInput {
  onlinePeerSpeedsKmh: readonly number[];
  lastKnownMemberSpeedKmh?: number | null;
  routeDistanceM?: number | null;
  routeEtaSec?: number | null;
}

export interface DeadReckoningStepInput {
  elapsedWithoutSignalMs: number;
  lastProgressSM: number;
  lastLatLng: LatLng;
  lastHeadingDeg: number;
  referenceSpeedKmh: number;
  polylinePoints: readonly LatLng[];
  cumulativeDistances?: readonly number[];
}

export type DeadReckoningMode = "online" | "dead_reckoning" | "frozen_no_signal";

export interface DeadReckoningResult {
  mode: DeadReckoningMode;
  point: LatLng;
  headingDeg: number;
  progressSM: number;
  isEstimated: boolean;
}

function clampSpeedKmh(speed: number): number {
  return Math.max(
    DEAD_RECKONING_DEFAULTS.minSpeedKmh,
    Math.min(DEAD_RECKONING_DEFAULTS.maxSpeedKmh, speed),
  );
}

/**
 * Computes `v_ref` in km/h for Dead Reckoning:
 * 1. Arithmetic mean of active online driving peers.
 * 2. Last valid speed of the missing member (if `> 5 km/h`).
 * 3. Average theoretical speed of the active route (`distance_m / eta_sec * 3.6`).
 * 4. Default `60 km/h`.
 * Always clamped to `[5, 130] km/h`.
 */
export function computeDeadReckoningReferenceSpeedKmh(
  input: ReferenceSpeedInput,
): number {
  const validPeerSpeeds = input.onlinePeerSpeedsKmh.filter(
    (s) => Number.isFinite(s) && s >= DEAD_RECKONING_DEFAULTS.minSpeedKmh,
  );
  if (validPeerSpeeds.length > 0) {
    const sum = validPeerSpeeds.reduce((acc, s) => acc + s, 0);
    return clampSpeedKmh(sum / validPeerSpeeds.length);
  }

  if (
    input.lastKnownMemberSpeedKmh !== undefined &&
    input.lastKnownMemberSpeedKmh !== null &&
    Number.isFinite(input.lastKnownMemberSpeedKmh) &&
    input.lastKnownMemberSpeedKmh > DEAD_RECKONING_DEFAULTS.minSpeedKmh
  ) {
    return clampSpeedKmh(input.lastKnownMemberSpeedKmh);
  }

  if (
    input.routeDistanceM &&
    input.routeEtaSec &&
    input.routeDistanceM > 0 &&
    input.routeEtaSec > 0
  ) {
    return clampSpeedKmh((input.routeDistanceM / input.routeEtaSec) * 3.6);
  }

  return DEAD_RECKONING_DEFAULTS.fallbackSpeedKmh;
}

/**
 * Evaluates a peer's connectivity/projection state:
 * - `< 15 s`: `"online"` (real position)
 * - `15 s .. < 120 s`: `"dead_reckoning"` (projected along polyline)
 * - `>= 120 s`: `"frozen_no_signal"` (frozen at the 120 s cap)
 */
export function stepDeadReckoning(input: DeadReckoningStepInput): DeadReckoningResult {
  const elapsedMs = Math.max(0, input.elapsedWithoutSignalMs);

  if (elapsedMs < DEAD_RECKONING_DEFAULTS.startMs) {
    return {
      mode: "online",
      point: { ...input.lastLatLng },
      headingDeg: input.lastHeadingDeg,
      progressSM: input.lastProgressSM,
      isEstimated: false,
    };
  }

  const cappedSec = Math.min(elapsedMs, DEAD_RECKONING_DEFAULTS.maxMs) / 1000;
  const speedMs = clampSpeedKmh(input.referenceSpeedKmh) / 3.6;
  const projectedSM = Math.max(0, input.lastProgressSM) + speedMs * cappedSec;

  const isFrozen = elapsedMs >= DEAD_RECKONING_DEFAULTS.maxMs;
  const mode: DeadReckoningMode = isFrozen ? "frozen_no_signal" : "dead_reckoning";

  if (input.polylinePoints.length < 2) {
    return {
      mode,
      point: { ...input.lastLatLng },
      headingDeg: input.lastHeadingDeg,
      progressSM: input.lastProgressSM,
      isEstimated: true,
    };
  }

  const cum =
    input.cumulativeDistances &&
    input.cumulativeDistances.length === input.polylinePoints.length
      ? input.cumulativeDistances
      : computeCumulativeDistances(input.polylinePoints);
  const totalLength = cum[cum.length - 1] ?? 0;
  const clampedProgressSM = Math.min(projectedSM, totalLength);

  const resolved = pointAtDistanceOnPolyline(
    clampedProgressSM,
    input.polylinePoints,
    cum,
  );

  return {
    mode,
    point: resolved.point,
    headingDeg: resolved.headingDeg,
    progressSM: clampedProgressSM,
    isEstimated: true,
  };
}

/**
 * Cubic ease-out interpolation from estimated position to real position on reconnect.
 */
export function interpolateRecoveryPosition(
  from: LatLng,
  to: LatLng,
  elapsedMs: number,
  durationMs: number = DEAD_RECKONING_DEFAULTS.recoveryDurationMs,
): { point: LatLng; done: boolean } {
  if (durationMs <= 0 || elapsedMs >= durationMs) {
    return { point: { ...to }, done: true };
  }
  const t = Math.max(0, Math.min(1, elapsedMs / durationMs));
  const eased = 1 - Math.pow(1 - t, 3);
  return {
    point: {
      lat: from.lat + (to.lat - from.lat) * eased,
      lng: from.lng + (to.lng - from.lng) * eased,
    },
    done: false,
  };
}
