import {
  computeAntiOverlapOffsets,
  computeCumulativeDistances,
  computeDeadReckoningReferenceSpeedKmh,
  computeLaggingAlert,
  filterVisiblePeers,
  haversineDistanceMeters,
  interpolateRecoveryPosition,
  shouldAcceptTelemetryFrame,
  stepDeadReckoning,
  type LatLng,
} from "@packride/geo-core";
import {
  TELEMETRY_DEFAULTS,
  TelemetryFrameDTOSchema,
  type TelemetryFrameDTO,
} from "@packride/shared-types";
import { safeLogger } from "../../../shared/safe-logger.ts";
import type { LaggingAlert } from "../store/use-driving-store.ts";

export interface MemberMetadata {
  memberId: string;
  displayName: string;
  role: "leader" | "member";
  isCopilot: boolean;
  isHiddenOnMap: boolean;
  markerColor: string;
}

export interface LiveMemberTrack extends MemberMetadata {
  lastSeq: number;
  lastRealFrame: TelemetryFrameDTO;
  lastReceivedAtMs: number;
  displayLat: number;
  displayLng: number;
  displayHeadingDeg: number;
  displayProgressSM: number;
  connectivityState: "online" | "dead_reckoning" | "frozen_no_signal";
  stoppedSinceMs: number | null;
  recoveryTransition: {
    fromLat: number;
    fromLng: number;
    startedAtMs: number;
    durationMs: number;
  } | null;
}

export interface TelemetryPointFeature {
  type: "Feature";
  geometry: {
    type: "Point";
    coordinates: [number, number];
  };
  properties: {
    memberId: string;
    displayName: string;
    role: "leader" | "member";
    markerColor: string;
    headingDeg: number;
    opacity: number;
    offsetX: number;
    offsetY: number;
    translate: [number, number];
    connectivityState: "online" | "dead_reckoning" | "frozen_no_signal";
    statusLabel: string;
    isOffRoute: boolean;
  };
}

export interface TelemetryFeatureCollection {
  type: "FeatureCollection";
  features: TelemetryPointFeature[];
}

export interface RenderedTelemetryLayers {
  self: TelemetryFeatureCollection;
  leader: TelemetryFeatureCollection;
  peers: TelemetryFeatureCollection;
}

export interface TelemetryMapControllerOptions {
  selfMemberId: string | null;
  peerOpacity?: number;
  laggingThresholdKm?: number;
  laggingThresholdMin?: number;
  routePolyline?: readonly LatLng[];
  cumulativeDistances?: readonly number[];
  routeDistanceM?: number | null;
  routeEtaSec?: number | null;
  onRenderLayers?: (layers: RenderedTelemetryLayers) => void;
  onLaggingAlertChange?: (alert: LaggingAlert | null) => void;
  scheduleFrame?: (cb: () => void) => void;
  now?: () => number;
}

const EMPTY_COLLECTION: TelemetryFeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

const STOPPED_SPEED_THRESHOLD_KMH = 5;
const ANTI_OVERLAP_METERS_PER_PX = 0.8;
const METERS_PER_DEG_LAT = 111_320;
const SELF_INTERPOLATION_MIN_MS = 250;
const SELF_INTERPOLATION_MAX_MS = 900;
const SELF_INTERPOLATION_MAX_JUMP_M = 250;

function statusLabelFor(
  state: "online" | "dead_reckoning" | "frozen_no_signal",
): string {
  if (state === "dead_reckoning") {
    return "Posición estimada (Sin señal)";
  }
  if (state === "frozen_no_signal") {
    return "Sin señal";
  }
  return "";
}

function serializeCollection(collection: TelemetryFeatureCollection): string {
  if (collection.features.length === 0) {
    return "";
  }
  let out = "";
  for (const f of collection.features) {
    const p = f.properties;
    const [lng, lat] = f.geometry.coordinates;
    out += `${p.memberId}:${lat.toFixed(6)},${lng.toFixed(6)},${p.headingDeg.toFixed(1)},${p.opacity.toFixed(2)},${p.connectivityState},${p.isOffRoute ? 1 : 0};`;
  }
  return out;
}

function buildLayersSignature(layers: RenderedTelemetryLayers): string {
  return `${serializeCollection(layers.self)}|${serializeCollection(layers.leader)}|${serializeCollection(layers.peers)}`;
}

/**
 * Imperative high-frequency telemetry controller kept completely outside React render state
 * (`CONST-ARCH-002`). Maintains `Map<string, LiveMemberTrack>`, monotonic `lastSeqByMember`,
 * Dead Reckoning progression, smooth reconnect interpolation, forward-only culling, and
 * emits GeoJSON FeatureCollections throttled to one animation frame.
 */
export class TelemetryMapController {
  private readonly tracks = new Map<string, LiveMemberTrack>();
  private readonly lastSeqByMember = new Map<string, number>();
  private readonly memberDirectory = new Map<string, MemberMetadata>();

  private selfMemberId: string | null;
  private peerOpacity: number;
  private laggingThresholdKm: number;
  private laggingThresholdMin: number;
  private routePolyline: readonly LatLng[];
  private cumulativeDistances: number[];
  private routeDistanceM: number | null;
  private routeEtaSec: number | null;

  private readonly onRenderLayers?: (layers: RenderedTelemetryLayers) => void;
  private readonly onLaggingAlertChange?: (alert: LaggingAlert | null) => void;
  private readonly layerListeners = new Set<
    (layers: RenderedTelemetryLayers) => void
  >();
  private readonly scheduleFrame: (cb: () => void) => void;
  private readonly now: () => number;

  private renderPending = false;
  private dirty = true;
  private lastRenderedLayers: RenderedTelemetryLayers = {
    self: EMPTY_COLLECTION,
    leader: EMPTY_COLLECTION,
    peers: EMPTY_COLLECTION,
  };
  private lastLaggingAlertKey: string | null | undefined = undefined;
  private lastEmittedSignature: string | null = null;
  private droppedOutOfOrderCount = 0;
  private droppedInvalidCount = 0;

  constructor(options: TelemetryMapControllerOptions) {
    this.selfMemberId = options.selfMemberId;
    this.peerOpacity = options.peerOpacity ?? TELEMETRY_DEFAULTS.defaultPeerOpacity;
    this.laggingThresholdKm = options.laggingThresholdKm ?? 2;
    this.laggingThresholdMin = options.laggingThresholdMin ?? 2;
    this.routePolyline = options.routePolyline ?? [];
    this.cumulativeDistances =
      options.cumulativeDistances &&
      options.cumulativeDistances.length === this.routePolyline.length
        ? [...options.cumulativeDistances]
        : computeCumulativeDistances(this.routePolyline);
    this.routeDistanceM = options.routeDistanceM ?? null;
    this.routeEtaSec = options.routeEtaSec ?? null;
    this.onRenderLayers = options.onRenderLayers;
    this.onLaggingAlertChange = options.onLaggingAlertChange;
    this.scheduleFrame =
      options.scheduleFrame ??
      ((cb) => {
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(cb);
        } else {
          cb();
        }
      });
    this.now = options.now ?? (() => Date.now());
  }

  public setSelfMemberId(memberId: string | null) {
    if (this.selfMemberId !== memberId) {
      this.selfMemberId = memberId;
      this.dirty = true;
    }
  }

  public setGroupSettings(settings: {
    peerOpacity?: number;
    laggingThresholdKm?: number;
    laggingThresholdMin?: number;
  }) {
    let changed = false;
    if (settings.peerOpacity !== undefined && settings.peerOpacity !== this.peerOpacity) {
      this.peerOpacity = settings.peerOpacity;
      changed = true;
    }
    if (
      settings.laggingThresholdKm !== undefined &&
      settings.laggingThresholdKm !== this.laggingThresholdKm
    ) {
      this.laggingThresholdKm = settings.laggingThresholdKm;
      changed = true;
    }
    if (
      settings.laggingThresholdMin !== undefined &&
      settings.laggingThresholdMin !== this.laggingThresholdMin
    ) {
      this.laggingThresholdMin = settings.laggingThresholdMin;
      changed = true;
    }
    if (changed) {
      this.dirty = true;
    }
  }

  public setRoutePolyline(
    points: readonly LatLng[],
    meta?: {
      distanceM?: number | null;
      etaSec?: number | null;
      cumulativeDistances?: readonly number[];
    },
  ) {
    this.routePolyline = points;
    this.cumulativeDistances =
      meta?.cumulativeDistances && meta.cumulativeDistances.length === points.length
        ? [...meta.cumulativeDistances]
        : computeCumulativeDistances(points);
    if (meta) {
      this.routeDistanceM = meta.distanceM ?? null;
      this.routeEtaSec = meta.etaSec ?? null;
    }
    this.dirty = true;
  }

  public setMemberDirectory(members: readonly MemberMetadata[]) {
    this.memberDirectory.clear();
    for (const member of members) {
      this.memberDirectory.set(member.memberId, member);
      const existing = this.tracks.get(member.memberId);
      if (existing) {
        existing.displayName = member.displayName;
        existing.role = member.role;
        existing.isCopilot = member.isCopilot;
        existing.isHiddenOnMap = member.isHiddenOnMap;
        existing.markerColor = member.markerColor;
      }
    }
    this.dirty = true;
  }

  public getTrack(memberId: string): LiveMemberTrack | undefined {
    return this.tracks.get(memberId);
  }

  public getMetrics() {
    return {
      trackCount: this.tracks.size,
      droppedOutOfOrderCount: this.droppedOutOfOrderCount,
      droppedInvalidCount: this.droppedInvalidCount,
    };
  }

  /**
   * Validates and ingests a raw telemetry frame. Discards invalid or out-of-order packets
   * (`seq <= last_seq`) silently without logging exact GPS coordinates.
   */
  public ingestRawFrame(rawPayload: unknown, receivedAtMs?: number): boolean {
    const parsed = TelemetryFrameDTOSchema.safeParse(rawPayload);
    if (!parsed.success) {
      this.droppedInvalidCount += 1;
      safeLogger.warn("telemetry_controller_invalid_frame", {
        dropped_count: this.droppedInvalidCount,
      });
      return false;
    }
    return this.ingestFrame(parsed.data, receivedAtMs);
  }

  public ingestFrame(frame: TelemetryFrameDTO, receivedAtMs?: number): boolean {
    const lastSeq = this.lastSeqByMember.get(frame.member_id);
    if (!shouldAcceptTelemetryFrame(lastSeq, frame.seq)) {
      this.droppedOutOfOrderCount += 1;
      return false;
    }

    const nowMs = receivedAtMs ?? this.now();
    this.lastSeqByMember.set(frame.member_id, frame.seq);

    const meta: MemberMetadata = this.memberDirectory.get(frame.member_id) ?? {
      memberId: frame.member_id,
      displayName: "Piloto",
      role: "member",
      isCopilot: false,
      isHiddenOnMap: false,
      markerColor: "#1E88E5",
    };

    const existing = this.tracks.get(frame.member_id);
    const wasEstimated =
      existing &&
      (existing.connectivityState === "dead_reckoning" ||
        existing.connectivityState === "frozen_no_signal");

    const stoppedSinceMs =
      frame.speed_kmh < STOPPED_SPEED_THRESHOLD_KMH
        ? (existing?.stoppedSinceMs ?? nowMs)
        : null;

    const isSelf = frame.member_id === this.selfMemberId;
    const distanceFromCurrentM = existing
      ? haversineDistanceMeters(
          { lat: existing.displayLat, lng: existing.displayLng },
          { lat: frame.lat, lng: frame.lng },
        )
      : 0;

    let recoveryTransition: LiveMemberTrack["recoveryTransition"] = null;
    if (wasEstimated && existing) {
      recoveryTransition = {
        fromLat: existing.displayLat,
        fromLng: existing.displayLng,
        startedAtMs: nowMs,
        durationMs: TELEMETRY_DEFAULTS.deadReckoningRecoveryMs,
      };
    } else if (
      isSelf &&
      existing &&
      distanceFromCurrentM > 0.25 &&
      distanceFromCurrentM <= SELF_INTERPOLATION_MAX_JUMP_M
    ) {
      const sampleGapMs = Math.max(0, nowMs - existing.lastReceivedAtMs);
      const durationMs = Math.min(
        SELF_INTERPOLATION_MAX_MS,
        Math.max(SELF_INTERPOLATION_MIN_MS, sampleGapMs || 500),
      );
      recoveryTransition = {
        fromLat: existing.displayLat,
        fromLng: existing.displayLng,
        startedAtMs: nowMs,
        durationMs,
      };
    } else {
      recoveryTransition = existing?.recoveryTransition ?? null;
    }

    const displayLat = recoveryTransition ? recoveryTransition.fromLat : frame.lat;
    const displayLng = recoveryTransition ? recoveryTransition.fromLng : frame.lng;

    this.tracks.set(frame.member_id, {
      ...meta,
      lastSeq: frame.seq,
      lastRealFrame: frame,
      lastReceivedAtMs: nowMs,
      displayLat,
      displayLng,
      displayHeadingDeg: frame.heading_deg,
      displayProgressSM: frame.progress_s_m,
      connectivityState: "online",
      stoppedSinceMs,
      recoveryTransition,
    });

    this.dirty = true;
    this.requestRender(receivedAtMs);
    return true;
  }

  public subscribeRenderLayers(
    listener: (layers: RenderedTelemetryLayers) => void,
  ): () => void {
    this.layerListeners.add(listener);
    return () => {
      this.layerListeners.delete(listener);
    };
  }

  public hasActiveAnimations(nowMs?: number): boolean {
    const currentMs = nowMs ?? this.now();
    for (const track of this.tracks.values()) {
      if (track.recoveryTransition !== null) {
        return true;
      }
      if (track.memberId !== this.selfMemberId) {
        const elapsedMs = currentMs - track.lastReceivedAtMs;
        if (
          elapsedMs >= TELEMETRY_DEFAULTS.deadReckoningStartMs &&
          elapsedMs < TELEMETRY_DEFAULTS.deadReckoningMaxMs
        ) {
          return true;
        }
      }
    }
    return false;
  }

  public hasRemoteTracks(): boolean {
    for (const track of this.tracks.values()) {
      if (track.memberId !== this.selfMemberId) {
        return true;
      }
    }
    return false;
  }

  /**
   * Advances Dead Reckoning projections and active reconnect interpolations.
   * Emits to listeners only when rendered layer content actually changes.
   * Short-circuits and returns the cached layer reference when clean with no
   * active animations or remote peers.
   */
  public tick(nowMs?: number): RenderedTelemetryLayers {
    const currentMs = nowMs ?? this.now();
    if (!this.dirty && !this.hasActiveAnimations(currentMs) && !this.hasRemoteTracks()) {
      return this.lastRenderedLayers;
    }
    const layers = this.buildLayers(currentMs);
    this.dirty = false;
    this.lastRenderedLayers = layers;
    const signature = buildLayersSignature(layers);
    if (signature !== this.lastEmittedSignature) {
      this.lastEmittedSignature = signature;
      this.emitLayers(layers);
    }
    return layers;
  }

  private emitLayers(layers: RenderedTelemetryLayers) {
    this.onRenderLayers?.(layers);
    for (const listener of this.layerListeners) {
      listener(layers);
    }
  }

  private notifyLaggingAlert(alert: LaggingAlert | null) {
    const key = alert
      ? `${alert.memberId}:${alert.reason}:${Math.round(alert.distanceBehindLeaderM)}:${Math.round(alert.stoppedDurationSec)}`
      : null;
    if (key !== this.lastLaggingAlertKey) {
      this.lastLaggingAlertKey = key;
      this.onLaggingAlertChange?.(alert);
    }
  }

  private requestRender(explicitNowMs?: number) {
    if (this.renderPending) {
      return;
    }
    this.renderPending = true;
    this.scheduleFrame(() => {
      this.renderPending = false;
      const layers = this.buildLayers(explicitNowMs ?? this.now());
      this.dirty = false;
      this.lastRenderedLayers = layers;
      this.lastEmittedSignature = buildLayersSignature(layers);
      this.emitLayers(layers);
    });
  }

  private buildLayers(nowMs: number): RenderedTelemetryLayers {
    // 1. Collect online driving peer speeds for Dead Reckoning reference speed `v_ref`.
    const onlinePeerSpeedsKmh: number[] = [];
    for (const track of this.tracks.values()) {
      const elapsed = nowMs - track.lastReceivedAtMs;
      if (
        elapsed < TELEMETRY_DEFAULTS.deadReckoningStartMs &&
        !track.isCopilot &&
        !track.isHiddenOnMap &&
        track.lastRealFrame.is_driving &&
        !track.lastRealFrame.is_estimated_dead_reckoning
      ) {
        onlinePeerSpeedsKmh.push(track.lastRealFrame.speed_kmh);
      }
    }

    // 2. Step Dead Reckoning or recovery interpolation per track.
    for (const track of this.tracks.values()) {
      if (track.recoveryTransition) {
        const interp = interpolateRecoveryPosition(
          { lat: track.recoveryTransition.fromLat, lng: track.recoveryTransition.fromLng },
          { lat: track.lastRealFrame.lat, lng: track.lastRealFrame.lng },
          nowMs - track.recoveryTransition.startedAtMs,
          track.recoveryTransition.durationMs,
        );
        track.displayLat = interp.point.lat;
        track.displayLng = interp.point.lng;
        track.displayHeadingDeg = track.lastRealFrame.heading_deg;
        track.displayProgressSM = track.lastRealFrame.progress_s_m;
        track.connectivityState = "online";
        if (interp.done) {
          track.recoveryTransition = null;
        }
        continue;
      }

      if (track.memberId === this.selfMemberId) {
        track.connectivityState = "online";
        track.displayLat = track.lastRealFrame.lat;
        track.displayLng = track.lastRealFrame.lng;
        track.displayHeadingDeg = track.lastRealFrame.heading_deg;
        track.displayProgressSM = track.lastRealFrame.progress_s_m;
        continue;
      }

      const elapsedMs = nowMs - track.lastReceivedAtMs;
      const vRef = computeDeadReckoningReferenceSpeedKmh({
        onlinePeerSpeedsKmh,
        lastKnownMemberSpeedKmh: track.lastRealFrame.speed_kmh,
        routeDistanceM: this.routeDistanceM,
        routeEtaSec: this.routeEtaSec,
      });

      const step = stepDeadReckoning({
        elapsedWithoutSignalMs: elapsedMs,
        lastProgressSM: track.lastRealFrame.progress_s_m,
        lastLatLng: { lat: track.lastRealFrame.lat, lng: track.lastRealFrame.lng },
        lastHeadingDeg: track.lastRealFrame.heading_deg,
        referenceSpeedKmh: vRef,
        polylinePoints: this.routePolyline,
        cumulativeDistances: this.cumulativeDistances,
      });

      track.connectivityState = step.mode;
      track.displayLat = step.point.lat;
      track.displayLng = step.point.lng;
      track.displayHeadingDeg = step.headingDeg;
      track.displayProgressSM = step.progressSM;
    }

    // 3. Separate self and remote tracks, apply forward-only culling (FR-010).
    const selfTrack = this.selfMemberId ? this.tracks.get(this.selfMemberId) : undefined;
    const selfProgressSM = selfTrack?.displayProgressSM ?? 0;
    const selfPoint: LatLng = selfTrack
      ? { lat: selfTrack.displayLat, lng: selfTrack.displayLng }
      : { lat: 0, lng: 0 };

    const remoteTracks: LiveMemberTrack[] = [];
    for (const track of this.tracks.values()) {
      if (track.memberId !== this.selfMemberId) {
        remoteTracks.push(track);
      }
    }

    // 4. Build separated GeoJSON FeatureCollections: self (top), leader (mid), peers (bottom).
    const selfFeatures: TelemetryPointFeature[] = selfTrack
      ? [
          {
            type: "Feature",
            geometry: {
              type: "Point",
              coordinates: [selfTrack.displayLng, selfTrack.displayLat],
            },
            properties: {
              memberId: selfTrack.memberId,
              displayName: selfTrack.displayName,
              role: selfTrack.role,
              markerColor: selfTrack.markerColor,
              headingDeg: selfTrack.displayHeadingDeg,
              opacity: 1,
              offsetX: 0,
              offsetY: 0,
              translate: [0, 0],
              connectivityState: "online",
              statusLabel: "",
              isOffRoute: selfTrack.lastRealFrame.is_off_route,
            },
          },
        ]
      : [];

    const leaderFeatures: TelemetryPointFeature[] = [];
    const peerFeatures: TelemetryPointFeature[] = [];
    let lagging: LaggingAlert | null = null;

    if (remoteTracks.length > 0) {
      const visibleRemotes = filterVisiblePeers(
        selfProgressSM,
        remoteTracks.map((t) => ({
          ...t,
          progressSM: t.displayProgressSM,
          isOffRoute: t.lastRealFrame.is_off_route,
        })),
      );

      const offsets = computeAntiOverlapOffsets(
        visibleRemotes.map((t) => ({
          memberId: t.memberId,
          lat: t.displayLat,
          lng: t.displayLng,
        })),
        selfPoint,
      );

      for (const track of visibleRemotes) {
        const [offsetX, offsetY] = offsets.get(track.memberId) ?? [0, 0];
        const baseOpacity = track.role === "leader" ? 1 : this.peerOpacity;
        const effectiveOpacity =
          track.connectivityState === "online" ? baseOpacity : Math.min(baseOpacity, 0.5);

        const latOffsetDeg =
          offsetY === 0 ? 0 : (offsetY * ANTI_OVERLAP_METERS_PER_PX) / METERS_PER_DEG_LAT;
        const cosLat = Math.max(0.01, Math.cos((track.displayLat * Math.PI) / 180));
        const lngOffsetDeg =
          offsetX === 0
            ? 0
            : (offsetX * ANTI_OVERLAP_METERS_PER_PX) / (METERS_PER_DEG_LAT * cosLat);

        const feature: TelemetryPointFeature = {
          type: "Feature",
          geometry: {
            type: "Point",
            coordinates: [track.displayLng + lngOffsetDeg, track.displayLat + latOffsetDeg],
          },
          properties: {
            memberId: track.memberId,
            displayName: track.displayName,
            role: track.role,
            markerColor: track.markerColor,
            headingDeg: track.displayHeadingDeg,
            opacity: effectiveOpacity,
            offsetX,
            offsetY,
            translate: [offsetX, offsetY],
            connectivityState: track.connectivityState,
            statusLabel: statusLabelFor(track.connectivityState),
            isOffRoute: track.isOffRoute,
          },
        };

        if (track.role === "leader") {
          leaderFeatures.push(feature);
        } else {
          peerFeatures.push(feature);
        }
      }

      // 5. Compute peripheral lagging alert across all eligible drivers (FR-012).
      const laggingMembers = [];
      for (const t of this.tracks.values()) {
        laggingMembers.push({
          memberId: t.memberId,
          displayName: t.displayName,
          role: t.role,
          isCopilot: t.isCopilot,
          isHiddenOnMap: t.isHiddenOnMap,
          isOffRoute: t.lastRealFrame.is_off_route,
          progressSM: t.displayProgressSM,
          stoppedDurationSec:
            t.stoppedSinceMs !== null ? Math.max(0, (nowMs - t.stoppedSinceMs) / 1000) : 0,
        });
      }
      lagging = computeLaggingAlert({
        members: laggingMembers,
        thresholdKm: this.laggingThresholdKm,
        thresholdMin: this.laggingThresholdMin,
        selfMemberId: this.selfMemberId,
      });
    }

    this.notifyLaggingAlert(lagging);

    return {
      self: selfFeatures.length > 0 ? { type: "FeatureCollection", features: selfFeatures } : EMPTY_COLLECTION,
      leader:
        leaderFeatures.length > 0
          ? { type: "FeatureCollection", features: leaderFeatures }
          : EMPTY_COLLECTION,
      peers:
        peerFeatures.length > 0
          ? { type: "FeatureCollection", features: peerFeatures }
          : EMPTY_COLLECTION,
    };
  }

  public clear() {
    this.tracks.clear();
    this.lastSeqByMember.clear();
    this.lastEmittedSignature = null;
    this.lastLaggingAlertKey = null;
    this.dirty = false;
    this.lastRenderedLayers = {
      self: EMPTY_COLLECTION,
      leader: EMPTY_COLLECTION,
      peers: EMPTY_COLLECTION,
    };
    this.emitLayers(this.lastRenderedLayers);
    this.onLaggingAlertChange?.(null);
  }
}
