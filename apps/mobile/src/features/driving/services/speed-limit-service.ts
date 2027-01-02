import {
  haversineDistanceMeters,
  type LatLng,
  type RoadClass,
} from "@packride/geo-core";
import type { LocationSampleMeta } from "./location-service.ts";

export const DEFAULT_VALHALLA_LOCATE_URL =
  "https://valhalla1.openstreetmap.de/locate";
export const DEFAULT_SPEED_LIMIT_COOLDOWN_MS = 8_000;
export const DEFAULT_SPEED_LIMIT_MIN_MOVE_M = 80;
export const DEFAULT_SPEED_LIMIT_TIMEOUT_MS = 4_000;
const MAX_CACHE_ENTRIES = 250;
export const CACHE_GRID_STEP_DEG = 0.0005; // ~55 m
const MAX_ACCEPTABLE_EDGE_DISTANCE_M = 120;
const HEADING_TIE_BREAK_DISTANCE_M = 10;

interface ValhallaLocateEdge {
  distance?: number;
  heading?: number;
  edge_info?: {
    speed_limit?: number;
  };
  edge?: {
    classification?: {
      classification?: string;
      use?: string;
    };
    access?: {
      motorcycle?: boolean;
    };
  };
}

interface ValhallaLocateLocation {
  edges?: ValhallaLocateEdge[];
}

export interface SpeedLimitServiceOptions {
  locateUrl?: string;
  cooldownMs?: number;
  minMoveM?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  onRoadMetaChange: (roadMeta: LocationSampleMeta) => void;
}

export interface SpeedLimitLocationMeta {
  headingDeg?: number | null;
  speedKmh?: number | null;
}

function normalizeHeadingDeg(deg: number): number {
  const normalized = deg % 360;
  return normalized < 0 ? normalized + 360 : normalized;
}

function angularDiffDeg(a: number, b: number): number {
  const diff = Math.abs(normalizeHeadingDeg(a) - normalizeHeadingDeg(b));
  return diff > 180 ? 360 - diff : diff;
}

function mapValhallaClassificationToRoadClass(
  classification?: string,
  use?: string,
): RoadClass {
  if (use === "living_street") {
    return "living_street";
  }
  switch (classification) {
    case "motorway":
      return "motorway";
    case "trunk":
      return "trunk";
    case "primary":
      return "primary";
    case "secondary":
      return "secondary";
    case "tertiary":
      return "tertiary";
    case "unclassified":
      return "unclassified";
    case "residential":
      return "residential";
    case "service_other":
      return "service";
    default:
      return "unknown";
  }
}

function isSameRoadMeta(
  a: LocationSampleMeta | null,
  b: LocationSampleMeta | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    (a.maxspeedKmh ?? null) === (b.maxspeedKmh ?? null) &&
    (a.roadClass ?? "unknown") === (b.roadClass ?? "unknown")
  );
}

function buildCacheKey(point: LatLng): string {
  const latBucket = Math.round(point.lat / CACHE_GRID_STEP_DEG);
  const lngBucket = Math.round(point.lng / CACHE_GRID_STEP_DEG);
  return `${latBucket}:${lngBucket}`;
}

function getEdgeTier(edge: ValhallaLocateEdge): number {
  const motoAccessible = edge.edge?.access?.motorcycle !== false;
  const isFootway = edge.edge?.classification?.use === "footway";
  if (motoAccessible) {
    return isFootway ? 1 : 0;
  }
  return isFootway ? 3 : 2;
}

export function extractRoadMetaFromValhallaLocate(
  payload: unknown,
  headingDeg?: number | null,
): LocationSampleMeta | null {
  if (!Array.isArray(payload) || payload.length === 0) {
    return null;
  }
  const first = payload[0] as ValhallaLocateLocation | null;
  const rawEdges = first?.edges;
  if (!Array.isArray(rawEdges) || rawEdges.length === 0) {
    return null;
  }

  let bestTier = 4;
  let minDistance = Number.POSITIVE_INFINITY;
  let closestEdge: (ValhallaLocateEdge & { distance: number }) | null = null;

  for (let i = 0; i < rawEdges.length; i += 1) {
    const edge = rawEdges[i];
    if (
      !edge ||
      typeof edge.distance !== "number" ||
      !Number.isFinite(edge.distance) ||
      edge.distance < 0 ||
      edge.distance > MAX_ACCEPTABLE_EDGE_DISTANCE_M
    ) {
      continue;
    }

    const tier = getEdgeTier(edge);
    if (tier < bestTier || (tier === bestTier && edge.distance < minDistance)) {
      bestTier = tier;
      minDistance = edge.distance;
      closestEdge = edge as ValhallaLocateEdge & { distance: number };
    }
  }

  if (!closestEdge) {
    return null;
  }

  const hasHeading =
    typeof headingDeg === "number" &&
    Number.isFinite(headingDeg) &&
    headingDeg >= 0;

  let best = closestEdge;
  if (hasHeading) {
    let bestHeadingDiff =
      typeof best.heading === "number" && Number.isFinite(best.heading)
        ? angularDiffDeg(best.heading, headingDeg!)
        : null;

    for (let i = 0; i < rawEdges.length; i += 1) {
      const edge = rawEdges[i];
      if (
        !edge ||
        edge === closestEdge ||
        typeof edge.distance !== "number" ||
        !Number.isFinite(edge.distance) ||
        edge.distance < 0 ||
        edge.distance > MAX_ACCEPTABLE_EDGE_DISTANCE_M
      ) {
        continue;
      }
      if (
        getEdgeTier(edge) !== bestTier ||
        edge.distance - minDistance > HEADING_TIE_BREAK_DISTANCE_M
      ) {
        continue;
      }

      const curHeadingDiff =
        typeof edge.heading === "number" && Number.isFinite(edge.heading)
          ? angularDiffDeg(edge.heading, headingDeg!)
          : null;

      if (bestHeadingDiff !== null && curHeadingDiff !== null) {
        if (Math.abs(bestHeadingDiff - curHeadingDiff) >= 5) {
          if (curHeadingDiff < bestHeadingDiff) {
            best = edge as ValhallaLocateEdge & { distance: number };
            bestHeadingDiff = curHeadingDiff;
          }
          continue;
        }
      }

      if (edge.distance < best.distance) {
        best = edge as ValhallaLocateEdge & { distance: number };
        bestHeadingDiff = curHeadingDiff;
      }
    }
  }

  const rawSpeedLimit = best.edge_info?.speed_limit;
  const maxspeedKmh =
    typeof rawSpeedLimit === "number" &&
    Number.isFinite(rawSpeedLimit) &&
    rawSpeedLimit > 0
      ? Math.round(rawSpeedLimit)
      : null;

  const roadClass = mapValhallaClassificationToRoadClass(
    best.edge?.classification?.classification,
    best.edge?.classification?.use,
  );

  if (maxspeedKmh === null && roadClass === "unknown") {
    return null;
  }

  return { maxspeedKmh, roadClass };
}

/**
 * Resolves the speed limit (`maxspeedKmh`) and road class (`roadClass`) for the
 * road edge nearest to the live GPS pointer using Valhalla `/locate`.
 *
 * Designed for low overhead:
 * - Bounded in-memory grid cache (~55 m cells)
 * - In-flight guard + abort on `reset()` / timeout
 * - Spatial (`minMoveM`) and temporal (`cooldownMs`) throttling
 * - Graceful failure: never throws or blocks GNSS telemetry
 */
export class SpeedLimitService {
  private readonly locateUrl: string;
  private readonly cooldownMs: number;
  private readonly minMoveM: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly onRoadMetaChange: (roadMeta: LocationSampleMeta) => void;

  private readonly cache = new Map<string, LocationSampleMeta>();
  private lastQueriedCoords: LatLng | null = null;
  private lastQueryAtMs = 0;
  private lastEmittedMeta: LocationSampleMeta | null = null;
  private inFlight = false;
  private activeController: AbortController | null = null;
  private version = 0;

  constructor(options: SpeedLimitServiceOptions) {
    this.locateUrl = options.locateUrl ?? DEFAULT_VALHALLA_LOCATE_URL;
    this.cooldownMs = options.cooldownMs ?? DEFAULT_SPEED_LIMIT_COOLDOWN_MS;
    this.minMoveM = options.minMoveM ?? DEFAULT_SPEED_LIMIT_MIN_MOVE_M;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_SPEED_LIMIT_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? (() => Date.now());
    this.onRoadMetaChange = options.onRoadMetaChange;
  }

  public reset(): void {
    this.version += 1;
    this.inFlight = false;
    this.lastQueriedCoords = null;
    this.lastQueryAtMs = 0;
    this.lastEmittedMeta = null;
    this.cache.clear();
    if (this.activeController) {
      this.activeController.abort();
      this.activeController = null;
    }
  }

  public async handleLocation(
    point: LatLng,
    meta?: SpeedLimitLocationMeta,
  ): Promise<LocationSampleMeta | null> {
    if (
      !Number.isFinite(point.lat) ||
      !Number.isFinite(point.lng) ||
      Math.abs(point.lat) > 90 ||
      Math.abs(point.lng) > 180
    ) {
      return null;
    }

    const cacheKey = buildCacheKey(point);
    const cached = this.cache.get(cacheKey);
    if (cached) {
      this.lastQueriedCoords = point;
      this.emitIfChanged(cached);
      return cached;
    }

    if (this.inFlight) {
      return null;
    }

    const nowMs = this.now();
    if (this.lastQueriedCoords !== null) {
      const movedM = haversineDistanceMeters(this.lastQueriedCoords, point);
      if (movedM < this.minMoveM || nowMs - this.lastQueryAtMs < this.cooldownMs) {
        return null;
      }
    }

    this.inFlight = true;
    this.lastQueriedCoords = point;
    this.lastQueryAtMs = nowMs;
    const requestVersion = this.version;

    const controller = new AbortController();
    this.activeController = controller;
    const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const heading =
        typeof meta?.headingDeg === "number" &&
        Number.isFinite(meta.headingDeg) &&
        meta.headingDeg >= 0
          ? normalizeHeadingDeg(meta.headingDeg)
          : undefined;

      const body = {
        locations: [
          {
            lat: point.lat,
            lon: point.lng,
            ...(heading !== undefined
              ? { heading, heading_tolerance: 60 }
              : {}),
          },
        ],
        costing: "motorcycle",
        verbose: true,
      };

      const res = await this.fetchImpl(this.locateUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (requestVersion !== this.version || !res.ok) {
        return null;
      }

      const payload: unknown = await res.json();
      if (requestVersion !== this.version) {
        return null;
      }

      const resolved = extractRoadMetaFromValhallaLocate(payload, heading);
      if (!resolved) {
        return null;
      }

      this.storeCache(cacheKey, resolved);
      this.emitIfChanged(resolved);
      return resolved;
    } catch {
      // Network errors, aborts, or invalid JSON are non-fatal; keep current speed limit.
      return null;
    } finally {
      clearTimeout(timeoutId);
      if (requestVersion === this.version) {
        this.inFlight = false;
        this.activeController = null;
      }
    }
  }

  private storeCache(key: string, value: LocationSampleMeta): void {
    if (this.cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(key, value);
  }

  private emitIfChanged(meta: LocationSampleMeta): void {
    if (isSameRoadMeta(this.lastEmittedMeta, meta)) {
      return;
    }
    this.lastEmittedMeta = meta;
    this.onRoadMetaChange(meta);
  }
}
