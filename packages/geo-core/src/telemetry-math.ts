export type RoadClass =
  | "motorway"
  | "trunk"
  | "primary"
  | "secondary"
  | "tertiary"
  | "unclassified"
  | "urban_multi_lane"
  | "residential"
  | "living_street"
  | "service"
  | "unknown";

export interface SmoothedGnssState {
  speedKmh: number;
  headingDeg: number;
  cosSum: number;
  sinSum: number;
}

const SPEED_EMA_ALPHA = 0.3;
const HEADING_EMA_ALPHA = 0.25;
const SPEED_EMA_TAU_MS = 1_000;
const HEADING_EMA_TAU_MS = 800;
const MIN_ADAPTIVE_ALPHA = 0.15;
const MAX_ADAPTIVE_ALPHA = 0.95;
const HEADING_FREEZE_SPEED_KMH = 5;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function resolveAdaptiveAlpha(
  dtMs: number | undefined,
  tauMs: number,
  fallbackAlpha: number,
): number {
  if (typeof dtMs !== "number" || !Number.isFinite(dtMs) || dtMs <= 0) {
    return fallbackAlpha;
  }
  const alpha = 1 - Math.exp(-dtMs / tauMs);
  return Math.min(MAX_ADAPTIVE_ALPHA, Math.max(MIN_ADAPTIVE_ALPHA, alpha));
}

const SPAIN_SPEED_LIMIT_FALLBACK_KMH: Record<RoadClass, number> = {
  motorway: 120,
  trunk: 90,
  primary: 90,
  secondary: 90,
  tertiary: 90,
  unclassified: 90,
  urban_multi_lane: 50,
  residential: 30,
  living_street: 20,
  service: 30,
  unknown: 90,
};

function normalizeHeadingDeg(deg: number): number {
  const normalized = deg % 360;
  return normalized < 0 ? normalized + 360 : normalized;
}

/**
 * Smooths raw GNSS speed and heading (circular EMA on cos/sin).
 * When `raw.dtMs` is provided, alpha adapts to elapsed time (`1 - exp(-dtMs / tauMs)`)
 * so speed and heading stay responsive across variable GNSS intervals.
 * Without `dtMs`, falls back to fixed alphas (speed = 0.3, heading = 0.25).
 * Heading is frozen when `raw.speedKmh < 5` to prevent compass jitter while stopped.
 */
export function smoothGnssSample(
  prev: SmoothedGnssState | null,
  raw: { speedKmh: number; headingDeg: number; dtMs?: number },
): SmoothedGnssState {
  const validSpeed = Number.isFinite(raw.speedKmh) && raw.speedKmh >= 0;
  const validHeading = Number.isFinite(raw.headingDeg);

  if (!prev) {
    const initialSpeed = validSpeed ? raw.speedKmh : 0;
    const initialHeading = validHeading ? normalizeHeadingDeg(raw.headingDeg) : 0;
    const rad = initialHeading * DEG_TO_RAD;
    return {
      speedKmh: initialSpeed,
      headingDeg: initialHeading,
      cosSum: Math.cos(rad),
      sinSum: Math.sin(rad),
    };
  }

  const speedAlpha = resolveAdaptiveAlpha(raw.dtMs, SPEED_EMA_TAU_MS, SPEED_EMA_ALPHA);
  const headingAlpha = resolveAdaptiveAlpha(raw.dtMs, HEADING_EMA_TAU_MS, HEADING_EMA_ALPHA);

  const nextSpeed = validSpeed
    ? speedAlpha * raw.speedKmh + (1 - speedAlpha) * prev.speedKmh
    : prev.speedKmh;

  const canUpdateHeading =
    validSpeed && validHeading && raw.speedKmh >= HEADING_FREEZE_SPEED_KMH;

  if (!canUpdateHeading) {
    return {
      ...prev,
      speedKmh: nextSpeed,
    };
  }

  const rad = normalizeHeadingDeg(raw.headingDeg) * DEG_TO_RAD;
  const cosSum = headingAlpha * Math.cos(rad) + (1 - headingAlpha) * prev.cosSum;
  const sinSum = headingAlpha * Math.sin(rad) + (1 - headingAlpha) * prev.sinSum;
  const headingDeg = normalizeHeadingDeg(Math.atan2(sinSum, cosSum) * RAD_TO_DEG);

  return {
    speedKmh: nextSpeed,
    headingDeg,
    cosSum,
    sinSum,
  };
}

/**
 * Legal fallback speed limit in Spain (DGT Reglamento General de Circulación) when
 * OSM/Valhalla `maxspeed` metadata is absent.
 */
export function getSpeedLimitFallbackKmh(roadClass?: RoadClass | null): number {
  if (!roadClass) {
    return SPAIN_SPEED_LIMIT_FALLBACK_KMH.unknown;
  }
  return SPAIN_SPEED_LIMIT_FALLBACK_KMH[roadClass] ?? SPAIN_SPEED_LIMIT_FALLBACK_KMH.unknown;
}

/**
 * Returns `true` when smoothed speed exceeds `limitKmh + deltaKmh` (default `+5 km/h`).
 */
export function isSpeeding(
  smoothedSpeedKmh: number,
  limitKmh: number,
  deltaKmh = 5,
): boolean {
  if (!Number.isFinite(smoothedSpeedKmh) || !Number.isFinite(limitKmh)) {
    return false;
  }
  return smoothedSpeedKmh > limitKmh + deltaKmh;
}

/**
 * Strictly accepts only monotonic telemetry sequence numbers (`incomingSeq > lastSeq`).
 */
export function shouldAcceptTelemetryFrame(
  lastSeq: number | undefined,
  incomingSeq: number,
): boolean {
  if (!Number.isInteger(incomingSeq) || incomingSeq <= 0) {
    return false;
  }
  return incomingSeq > (lastSeq ?? 0);
}
