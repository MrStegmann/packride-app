import { type ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from "react";
import MapLibreGL from "@maplibre/maplibre-react-native";
import { StyleSheet, Switch, Text, View, useWindowDimensions } from "react-native";
import { ActionPressable } from "../../../shared/components/ActionPressable.tsx";
import Svg, { Circle, Line, Path } from "react-native-svg";
import { CompassButton, type CompassButtonHandle } from "./CompassButton.tsx";
import {
  computeCumulativeDistances,
  evaluateNearestStops,
  haversineDistanceMeters,
  slicePolylineFromPoint,
  type LatLng,
} from "@packride/geo-core";
import {
  TELEMETRY_DEFAULTS,
  type ExclusionKey,
  type PoiCategory,
  type PoiDTO,
  type RouteOptions,
  type RoutePoint,
  type RouteWaypointDTO,
  type StopProposalDTO,
  type StopVoteDTO,
  type VehicleProfileDTO,
  type VoteTallyDTO,
  type VoteValue,
} from "@packride/shared-types";
import { calculateEstimatedRangeKm } from "@packride/vehicle-catalog";
import { PlaceSearchBar } from "../../route-planning/components/PlaceSearchBar.tsx";
import {
  EXCLUSION_LABELS,
  GearIcon,
} from "../../route-planning/components/RouteOptionsPanel.tsx";
import { subscribeToGpsLocation } from "../../route-planning/services/current-location.ts";
import { OPENFREEMAP_STYLE_URL } from "../../route-planning/services/offline-corridor.ts";
import type { RouteProxyClient } from "../../route-planning/services/route-proxy-client.ts";
import {
  applyDrivingOrientationLock,
  restorePortraitOrientation,
} from "../services/orientation-service.ts";
import type {
  RenderedTelemetryLayers,
  TelemetryFeatureCollection,
  TelemetryMapController,
} from "../services/telemetry-map-controller.ts";
import type { DrivingStore } from "../store/use-driving-store.ts";
import { GpsPermissionBanner } from "./GpsPermissionBanner.tsx";
import { LaggingPill } from "./LaggingPill.tsx";
import { SpeedLimitBadge } from "./SpeedLimitBadge.tsx";
import { TripSummaryPanel } from "./TripSummaryPanel.tsx";
import { PoiCategoryPicker } from "../../pois/components/PoiCategoryPicker.tsx";
import {
  FUEL_MARKER_ASSET,
  FUEL_MARKER_IMAGE_NAME,
  FuelStopHighlightLayer,
  PoiMapLayer,
  partitionPoisForMap,
} from "../../pois/components/PoiMapLayer.tsx";
import { RefuelPromptModal } from "../../pois/components/RefuelPromptModal.tsx";
import { ReminderBanner } from "../../pois/components/ReminderBanner.tsx";
import { StopProposalCard } from "../../stop-consensus/components/StopProposalCard.tsx";
import {
  dispatchOfflineVoiceUtterance,
  type OfflineVoiceInputAdapter,
} from "../../pois/services/offline-voice-adapter.ts";
import { NearestStopsWidget } from "../../pois/components/NearestStopsWidget.tsx";
import type { PoisStoreState } from "../../pois/store/use-pois-store.ts";
import type { StoreApi, UseBoundStore } from "zustand";

export interface DrivingScreenProps {
  routePolyline: readonly LatLng[];
  cumulativeDistances?: readonly number[];
  waypoints?: readonly RouteWaypointDTO[];
  controller: TelemetryMapController;
  useDrivingStore: UseBoundStore<StoreApi<DrivingStore>>;
  onBackToLobby: () => void;
  onEndTrip?: () => void;
  isLeader?: boolean;
  isRerouting?: boolean;
  destination?: RoutePoint | null;
  destinationLabel?: string | null;
  totalDistanceM?: number | null;
  etaSec?: number | null;
  proxyClient?: RouteProxyClient;
  biasCoords?: { lat: number; lng: number } | null;
  routeOptions?: RouteOptions;
  isCalculatingRoute?: boolean;
  onToggleExclusion?: (key: ExclusionKey) => void;
  onChangeDestination?: (point: RoutePoint) => void;
  onAddWaypoint?: (point: RoutePoint) => void;
  onRemoveWaypoint?: (waypointId: string) => void;
  usePoisStore?: UseBoundStore<StoreApi<PoisStoreState>>;
  voiceInputAdapter?: OfflineVoiceInputAdapter;
  isCopilot?: boolean;
  isSoloRider?: boolean;
  onProposePoiStop?: (poi: PoiDTO) => void | Promise<void>;
  currentDistanceKm?: number;
  stopFrequencyKm?: number;
  vehicleId?: string | null;
  tankCapacityL?: number | null;
  currentFuelPct?: number | null;
  activeVehicle?: VehicleProfileDTO | null;
  activeProposal?: StopProposalDTO | null;
  proposalProposerName?: string | null;
  proposalVotesByMember?: Record<string, StopVoteDTO>;
  proposalTally?: VoteTallyDTO | null;
  proposalIsSubmitting?: boolean;
  currentMemberId?: string | null;
  onVoteProposal?: (proposalId: string, vote: VoteValue) => void;
  onExpireProposal?: (proposalId: string) => void;
  onDismissProposal?: () => void;
}

const EMPTY_GEOJSON: TelemetryFeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

const EMPTY_POIS: PoiDTO[] = [];
const EMPTY_POI_CATEGORIES: PoiCategory[] = [];
const EMPTY_PROPOSAL_VOTES: Record<string, StopVoteDTO> = {};
const EMPTY_ROUTE_METRICS: Record<
  string,
  { distance_m: number | null; duration_sec: number | null }
> = {};

export const LONG_PRESS_MAX_MOVE_PX = 16;
export const LONG_PRESS_REGION_COOLDOWN_MS = 300;

export function shouldIgnoreLongPressAfterPan(input: {
  touchStart: { x: number; y: number } | null;
  touchLast: { x: number; y: number } | null;
  lastRegionChangeAtMs: number;
  nowMs: number;
  maxMovePx?: number;
  regionCooldownMs?: number;
}): boolean {
  const maxMovePx = input.maxMovePx ?? LONG_PRESS_MAX_MOVE_PX;
  const regionCooldownMs = input.regionCooldownMs ?? LONG_PRESS_REGION_COOLDOWN_MS;
  if (
    input.lastRegionChangeAtMs > 0 &&
    input.nowMs - input.lastRegionChangeAtMs < regionCooldownMs
  ) {
    return true;
  }
  if (input.touchStart && input.touchLast) {
    const dx = input.touchLast.x - input.touchStart.x;
    const dy = input.touchLast.y - input.touchStart.y;
    if (Math.hypot(dx, dy) > maxMovePx) {
      return true;
    }
  }
  return false;
}

export function shouldTransitionToFreeCamera(state: {
  gpsPermissionStatus: string;
  isFollowing: boolean;
  cameraMode: string;
}): boolean {
  if (state.gpsPermissionStatus === "denied") {
    return false;
  }
  return state.isFollowing || state.cameraMode !== "free";
}

function serializeLayerSignature(collection: TelemetryFeatureCollection): string {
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

const DEFAULT_CENTER: [number, number] = [-4.4214, 36.7213];
const ROUTE_TRIM_MIN_MOVE_M = 15;
const PORTRAIT_CAMERA_PADDING_TOP = 220;
const MOTO_MARKER_IMAGE_NAME = "moto-marker";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const MOTO_MARKER_ASSET = require("../../../../assets/moto-marker.png") as number;

const BASE_DRIVING_ZOOM = Number((16.8 + Math.log2(1.1)).toFixed(2));
const HIGH_SPEED_ZOOM = Number((BASE_DRIVING_ZOOM * 0.99).toFixed(2));

function computeAutoZoomForSpeed(speedKmh: number): number {
  if (speedKmh > 100) return HIGH_SPEED_ZOOM;
  return BASE_DRIVING_ZOOM;
}

function BackIcon({ size = 20, color = "#F8FAFC" }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M15 18L9 12L15 6"
        stroke={color}
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function CrosshairIcon({
  size = 22,
  color = "#CBD5E1",
  showCenterDot = false,
}: {
  size?: number;
  color?: string;
  showCenterDot?: boolean;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx={12} cy={12} r={7} stroke={color} strokeWidth={2} />
      <Line x1={12} y1={2} x2={12} y2={6.5} stroke={color} strokeWidth={2} strokeLinecap="round" />
      <Line x1={12} y1={17.5} x2={12} y2={22} stroke={color} strokeWidth={2} strokeLinecap="round" />
      <Line x1={2} y1={12} x2={6.5} y2={12} stroke={color} strokeWidth={2} strokeLinecap="round" />
      <Line x1={17.5} y1={12} x2={22} y2={12} stroke={color} strokeWidth={2} strokeLinecap="round" />
      {showCenterDot ? <Circle cx={12} cy={12} r={2.5} fill={color} /> : null}
    </Svg>
  );
}

/**
 * Distinguishes real user map gestures from programmatic `setCamera` animations.
 * On Android `@maplibre/maplibre-react-native` v10.x, `CameraChangeTracker.isUserInteraction()`
 * returns `true` for both `USER_GESTURE (1)` and `DEVELOPER_ANIMATION (2)`.
 * Programmatic animations (`easeTo`/`flyTo`) have `animated: true`, while user drags have `animated: false`.
 */
function isGenuineUserGesture(
  properties?: { isUserInteraction?: boolean; animated?: boolean } | null,
): boolean {
  return Boolean(properties?.isUserInteraction && !properties?.animated);
}

function hasCameraTargetChanged(
  prev: { lat: number; lng: number; heading: number; zoom: number } | null,
  next: { lat: number; lng: number; heading: number; zoom: number },
): boolean {
  if (!prev) {
    return true;
  }
  const latDiff = Math.abs(next.lat - prev.lat);
  const lngDiff = Math.abs(next.lng - prev.lng);
  const zoomDiff = Math.abs(next.zoom - prev.zoom);
  const headingDiff = Math.abs((((next.heading - prev.heading + 540) % 360) + 360) % 360 - 180);
  return latDiff > 2e-5 || lngDiff > 2e-5 || zoomDiff >= 0.1 || headingDiff >= 3;
}

/**
 * Live 3D driving view (`P-06`) decoupled from high-frequency React re-renders (`CONST-ARCH-002`).
 * - Heading-up 3D camera (`pitch = 50°`) with self positioned in the lower third (`paddingTop`).
 * - Automatic zoom adjusted by speed.
 * - Manual pan/rotate switches `cameraMode` to `"free"` (auto-return after 5 s of inactivity only when speed > 15 km/h).
 * - Recenter button is always visible: green when following GPS, muted/off when camera was moved away.
 * - Three ordered ShapeSources/SymbolLayers: peers (bottom, configurable opacity) -> leader (mid, halo) -> self (top, 100%).
 * - "Volver al Lobby" never stops `LocationService` or `TelemetryChannel`.
 */
export function DrivingScreen({
  routePolyline,
  cumulativeDistances: cumulativeDistancesProp,
  waypoints = [],
  controller,
  useDrivingStore,
  onBackToLobby,
  onEndTrip,
  isLeader = false,
  isRerouting = false,
  destination = null,
  destinationLabel = null,
  totalDistanceM = null,
  etaSec = null,
  proxyClient,
  biasCoords = null,
  routeOptions,
  isCalculatingRoute = false,
  onToggleExclusion,
  onChangeDestination,
  onAddWaypoint,
  onRemoveWaypoint,
  usePoisStore: poisStoreHook,
  voiceInputAdapter,
  isCopilot = false,
  isSoloRider = false,
  onProposePoiStop,
  currentDistanceKm,
  stopFrequencyKm,
  vehicleId = null,
  tankCapacityL = null,
  currentFuelPct = null,
  activeVehicle = null,
  activeProposal = null,
  proposalProposerName = null,
  proposalVotesByMember = EMPTY_PROPOSAL_VOTES,
  proposalTally = null,
  proposalIsSubmitting = false,
  currentMemberId = null,
  onVoteProposal,
  onExpireProposal,
  onDismissProposal,
}: DrivingScreenProps) {
  const hasPoisStore = Boolean(poisStoreHook);
  const pois = poisStoreHook ? poisStoreHook((s) => s.pois) : EMPTY_POIS;
  const routeMetricsByPoiId = poisStoreHook
    ? poisStoreHook((s) => s.routeMetricsByPoiId)
    : EMPTY_ROUTE_METRICS;
  const groupDefaultCategories = poisStoreHook
    ? poisStoreHook((s) => s.groupDefaultCategories)
    : EMPTY_POI_CATEGORIES;
  const localCategoryOverride = poisStoreHook
    ? poisStoreHook((s) => s.localCategoryOverride)
    : null;
  const poisUserProgressM = poisStoreHook
    ? poisStoreHook((s) => s.userProgressM)
    : 0;
  const wasNextFuelVisible = poisStoreHook
    ? poisStoreHook((s) => s.wasNextFuelVisible)
    : false;
  const acceptedStopPoi = poisStoreHook
    ? poisStoreHook((s) => s.acceptedStopPoi)
    : null;
  const pricesOutOfCoverage = poisStoreHook
    ? poisStoreHook((s) => s.pricesOutOfCoverage)
    : false;
  const reminder = poisStoreHook ? poisStoreHook((s) => s.reminder) : null;
  const noCandidateNotice = poisStoreHook
    ? poisStoreHook((s) => s.noCandidateNotice)
    : false;
  const refuelPromptVisible = poisStoreHook
    ? poisStoreHook((s) => s.refuelPromptVisible)
    : false;
  const refuelPromptStation = poisStoreHook
    ? poisStoreHook((s) => s.refuelPromptStation)
    : null;

  const effectivePoiCategories = useMemo(
    () => localCategoryOverride ?? groupDefaultCategories,
    [localCategoryOverride, groupDefaultCategories],
  );
  const visiblePois = useMemo(() => {
    if (!hasPoisStore) return EMPTY_POIS;
    const activeSet = new Set(effectivePoiCategories);
    return pois.filter((poi) => activeSet.has(poi.category));
  }, [hasPoisStore, pois, effectivePoiCategories]);
  const effectiveRemainingRangeKm = useMemo(
    () =>
      activeVehicle
        ? calculateEstimatedRangeKm(activeVehicle, currentDistanceKm ?? 0)
        : null,
    [activeVehicle, currentDistanceKm],
  );
  const nearestStopsResult = useMemo(() => {
    if (!hasPoisStore) return null;
    const hasMetrics = Object.keys(routeMetricsByPoiId).length > 0;
    const poisForRanking = hasMetrics
      ? pois.map((poi) => {
          const metrics = routeMetricsByPoiId[poi.id];
          if (!metrics) {
            return poi;
          }
          return {
            ...poi,
            route_distance_m: metrics.distance_m,
            route_duration_sec: metrics.duration_sec,
          };
        })
      : pois;
    return evaluateNearestStops(
      poisForRanking,
      poisUserProgressM,
      effectivePoiCategories,
      {
        remainingRangeKm: effectiveRemainingRangeKm,
        wasNextFuelVisible,
      },
    );
  }, [
    hasPoisStore,
    pois,
    routeMetricsByPoiId,
    poisUserProgressM,
    effectivePoiCategories,
    effectiveRemainingRangeKm,
    wasNextFuelVisible,
  ]);
  const waypointsKey = useMemo(
    () =>
      waypoints
        .map((w) => `${w.id}:${w.lat.toFixed(6)},${w.lng.toFixed(6)}`)
        .join("|"),
    [waypoints],
  );
  const stableWaypointsRef = useRef<{ key: string; value: readonly RouteWaypointDTO[] }>({
    key: waypointsKey,
    value: waypoints,
  });
  if (stableWaypointsRef.current.key !== waypointsKey) {
    stableWaypointsRef.current = { key: waypointsKey, value: waypoints };
  }
  const stableWaypoints = stableWaypointsRef.current.value;
  const {
    otherPois,
    regularFuelPois,
    activeFuelStopPois,
    matchedWaypointIds,
  } = useMemo(
    () => partitionPoisForMap(visiblePois, stableWaypoints, acceptedStopPoi),
    [visiblePois, stableWaypoints, acceptedStopPoi],
  );
  const backgroundPois = useMemo(
    () => [...otherPois, ...regularFuelPois],
    [otherPois, regularFuelPois],
  );
  const handleSelectPoi = useCallback(
    (poi: PoiDTO) => {
      void onProposePoiStop?.(poi);
    },
    [onProposePoiStop],
  );
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const isLandscape = windowWidth > windowHeight;
  const followCameraPadding = useMemo(
    () => ({
      paddingTop: isLandscape
        ? Math.max(80, Math.round(windowHeight * 0.3))
        : PORTRAIT_CAMERA_PADDING_TOP,
      paddingBottom: 0,
      paddingLeft: 0,
      paddingRight: 0,
    }),
    [isLandscape, windowHeight],
  );
  const followCameraPaddingRef = useRef(followCameraPadding);
  followCameraPaddingRef.current = followCameraPadding;

  const [selectedPlace, setSelectedPlace] = useState<RoutePoint | null>(null);
  const [showRouteOptions, setShowRouteOptions] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{
    lat: number;
    lng: number;
    seq: number;
  } | null>(null);
  const [isMapReady, setIsMapReady] = useState(false);
  const [selfPosition, setSelfPosition] = useState<LatLng | null>(null);
  const compassRef = useRef<CompassButtonHandle | null>(null);
  const lastHeadingRef = useRef(0);
  const focusSeqRef = useRef(0);
  const cameraRef = useRef<ComponentRef<typeof MapLibreGL.Camera>>(null);
  const selfSourceRef = useRef<ComponentRef<typeof MapLibreGL.ShapeSource>>(null);
  const leaderSourceRef = useRef<ComponentRef<typeof MapLibreGL.ShapeSource>>(null);
  const peersSourceRef = useRef<ComponentRef<typeof MapLibreGL.ShapeSource>>(null);
  const recenterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMapReadyRef = useRef(false);
  const isFollowingRef = useRef(true);
  const isUserTouchingRef = useRef(false);
  const userInteractionLockUntilRef = useRef(0);
  const touchStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const touchLastPosRef = useRef<{ x: number; y: number } | null>(null);
  const lastRegionChangeAtRef = useRef(0);
  const lastSelfSigRef = useRef<string | null>(null);
  const lastLeaderSigRef = useRef<string | null>(null);
  const lastPeersSigRef = useRef<string | null>(null);
  const latestSelfFeatureRef = useRef<TelemetryFeatureCollection["features"][number] | null>(null);
  const fallbackGpsUnsubRef = useRef<(() => void) | null>(null);
  const lastTrimSegmentIndexRef = useRef<number | undefined>(undefined);
  const deviceCoordRef = useRef<[number, number] | null>(null);
  const lastTrimmedPosRef = useRef<LatLng | null>(null);
  const hasCenteredOnDeviceRef = useRef(false);
  const hasCenteredOnSelfRef = useRef(false);
  const hasInitialCameraMountedRef = useRef(false);
  const pendingRecenterRef = useRef(false);
  const lastCameraTargetRef = useRef<{
    lat: number;
    lng: number;
    heading: number;
    zoom: number;
  } | null>(null);

  // Low-frequency HUD state from Zustand
  const cameraMode = useDrivingStore((s) => s.cameraMode);
  const currentSpeedKmh = useDrivingStore((s) => s.currentSpeedKmh);
  const speedLimitKmh = useDrivingStore((s) => s.speedLimitKmh);
  const isSpeeding = useDrivingStore((s) => s.isSpeeding);
  const ownProgressSM = useDrivingStore((s) => s.ownProgressSM);
  const laggingAlert = useDrivingStore((s) => s.laggingAlert);
  const gpsPermissionStatus = useDrivingStore((s) => s.gpsPermissionStatus);
  const isChannelConnected = useDrivingStore((s) => s.isChannelConnected);
  const tripTotalDistanceM = useDrivingStore((s) => s.tripTotalDistanceM);
  const setCameraMode = useDrivingStore((s) => s.setCameraMode);
  const setTripTotalDistanceM = useDrivingStore((s) => s.setTripTotalDistanceM);

  const effectiveCurrentDistanceKm =
    currentDistanceKm !== undefined ? currentDistanceKm : ownProgressSM / 1000;

  useEffect(() => {
    if (!voiceInputAdapter || !poisStoreHook) {
      return;
    }
    return voiceInputAdapter.subscribe((utterance) => {
      const store = poisStoreHook.getState();
      void dispatchOfflineVoiceUtterance({
        utterance,
        reminderStatus: store.reminder.status,
        onReminderVoice: (text) =>
          store.handleReminderVoice(
            text,
            effectiveCurrentDistanceKm,
            stopFrequencyKm,
            effectiveRemainingRangeKm,
          ),
        onNearestStopVoice: (text) =>
          store.handleNearestStopVoice(text, effectiveRemainingRangeKm),
      });
    });
  }, [
    effectiveCurrentDistanceKm,
    effectiveRemainingRangeKm,
    poisStoreHook,
    stopFrequencyKm,
    voiceInputAdapter,
  ]);
  const effectiveCurrentFuelPct = useMemo(() => {
    if (currentFuelPct !== null) {
      return currentFuelPct;
    }
    if (!activeVehicle) {
      return null;
    }
    const fullRangeKm =
      activeVehicle.tank_capacity_l && activeVehicle.avg_consumption_l_100km
        ? (activeVehicle.tank_capacity_l /
            activeVehicle.avg_consumption_l_100km) *
          100
        : null;
    const estRangeKm = calculateEstimatedRangeKm(
      activeVehicle,
      effectiveCurrentDistanceKm,
    );
    if (estRangeKm === null || fullRangeKm === null || fullRangeKm <= 0) {
      return null;
    }
    return Math.min(100, Math.max(0, (estRangeKm / fullRangeKm) * 100));
  }, [currentFuelPct, activeVehicle, effectiveCurrentDistanceKm]);

  const cumulativeRouteDistances = useMemo(
    () =>
      cumulativeDistancesProp &&
      cumulativeDistancesProp.length === routePolyline.length
        ? cumulativeDistancesProp
        : computeCumulativeDistances(routePolyline),
    [cumulativeDistancesProp, routePolyline],
  );

  useEffect(() => {
    lastTrimSegmentIndexRef.current = undefined;
  }, [routePolyline]);

  const routeLengthM =
    cumulativeRouteDistances[cumulativeRouteDistances.length - 1] ?? 0;

  const candidateTotalM =
    typeof totalDistanceM === "number" && Number.isFinite(totalDistanceM) && totalDistanceM > 0
      ? totalDistanceM
      : routeLengthM > 0
        ? routeLengthM
        : null;

  useEffect(() => {
    if (tripTotalDistanceM === null && candidateTotalM !== null) {
      setTripTotalDistanceM(candidateTotalM);
    }
  }, [tripTotalDistanceM, candidateTotalM, setTripTotalDistanceM]);

  const remainingDistanceM =
    routeLengthM > 0
      ? Math.max(0, routeLengthM - ownProgressSM)
      : candidateTotalM;

  const effectiveTotalDistanceM = tripTotalDistanceM ?? candidateTotalM;

  const remainingEtaSec = (() => {
    if (etaSec === null || !Number.isFinite(etaSec)) return null;
    const safeEta = Math.max(0, etaSec);
    if (routeLengthM > 0 && remainingDistanceM !== null) {
      const ratio = Math.max(0, Math.min(1, remainingDistanceM / routeLengthM));
      return Math.round(safeEta * ratio);
    }
    return Math.round(safeEta);
  })();

  const routeGeoJson = useMemo(() => {
    let basePoints: readonly LatLng[];
    if (selfPosition && routePolyline.length >= 2) {
      const sliced = slicePolylineFromPoint(
        selfPosition,
        routePolyline,
        cumulativeRouteDistances,
        lastTrimSegmentIndexRef.current,
      );
      lastTrimSegmentIndexRef.current = sliced.segmentIndex;
      basePoints = sliced.remainingPoints;
    } else {
      basePoints = routePolyline;
    }
    const coords = basePoints.map((p) => [p.lng, p.lat]);
    return {
      type: "Feature" as const,
      geometry: {
        type: "LineString" as const,
        coordinates: coords.length >= 2 ? coords : [DEFAULT_CENTER, DEFAULT_CENTER],
      },
      properties: {},
    };
  }, [routePolyline, cumulativeRouteDistances, selfPosition]);

  const waypointsGeoJson = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: waypoints
        .filter((wp) => !matchedWaypointIds.has(wp.id))
        .map((wp) => ({
          type: "Feature" as const,
          geometry: {
            type: "Point" as const,
            coordinates: [wp.lng, wp.lat],
          },
          properties: {
            id: wp.id,
            order: wp.order,
            label: wp.label,
          },
        })),
    }),
    [waypoints, matchedWaypointIds],
  );

  const selectedPlaceGeoJson = useMemo(() => {
    if (!selectedPlace) {
      return EMPTY_GEOJSON;
    }
    return {
      type: "FeatureCollection" as const,
      features: [
        {
          type: "Feature" as const,
          geometry: {
            type: "Point" as const,
            coordinates: [selectedPlace.lng, selectedPlace.lat],
          },
          properties: {
            label: selectedPlace.label,
          },
        },
      ],
    };
  }, [selectedPlace]);

  const handleMapLongPress = useCallback(
    (feature: GeoJSON.Feature) => {
      if (!isLeader || (!onAddWaypoint && !onChangeDestination)) {
        return;
      }
      if (
        shouldIgnoreLongPressAfterPan({
          touchStart: touchStartPosRef.current,
          touchLast: touchLastPosRef.current,
          lastRegionChangeAtMs: lastRegionChangeAtRef.current,
          nowMs: Date.now(),
        })
      ) {
        return;
      }
      if (feature.geometry.type !== "Point") {
        return;
      }
      const [lng, lat] = feature.geometry.coordinates;
      if (typeof lat !== "number" || typeof lng !== "number") {
        return;
      }
      setShowRouteOptions(false);
      setSelectedPlace({
        lat,
        lng,
        label: `Punto (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
      });
    },
    [isLeader, onAddWaypoint, onChangeDestination],
  );

  const clearRecenterTimer = useCallback(() => {
    if (recenterTimerRef.current) {
      clearTimeout(recenterTimerRef.current);
      recenterTimerRef.current = null;
    }
  }, []);

  const canFollowCamera = useCallback(() => {
    const state = useDrivingStore.getState();
    return (
      isFollowingRef.current &&
      state.cameraMode === "follow" &&
      state.gpsPermissionStatus !== "denied" &&
      !isUserTouchingRef.current &&
      Date.now() >= userInteractionLockUntilRef.current
    );
  }, [useDrivingStore]);

  const applyCameraTarget = useCallback(
    (target: { lat: number; lng: number; heading: number; zoom: number }, force = false) => {
      if (!canFollowCamera()) {
        return;
      }
      const targetChanged = hasCameraTargetChanged(lastCameraTargetRef.current, target);
      if (!force && !targetChanged) {
        return;
      }
      lastCameraTargetRef.current = target;
      // Move the camera strictly imperatively so unrelated React re-renders
      // (e.g. switching to "free" mode after a user pan) never snap it back.
      cameraRef.current?.setCamera({
        centerCoordinate: [target.lng, target.lat],
        heading: target.heading,
        pitch: TELEMETRY_DEFAULTS.cameraPitchDeg,
        zoomLevel: target.zoom,
        padding: followCameraPaddingRef.current,
        animationDuration: 850,
        animationMode: "easeTo",
      });
    },
    [canFollowCamera],
  );

  const moveCameraToSelf = useCallback(
    (selfFeature: TelemetryFeatureCollection["features"][number], force = false) => {
      const state = useDrivingStore.getState();
      const [lng, lat] = selfFeature.geometry.coordinates;
      applyCameraTarget(
        {
          lat,
          lng,
          heading: selfFeature.properties.headingDeg,
          zoom: computeAutoZoomForSpeed(state.currentSpeedKmh),
        },
        force,
      );
    },
    [applyCameraTarget, useDrivingStore],
  );

  const recenterCamera = useCallback(() => {
    clearRecenterTimer();
    if (useDrivingStore.getState().gpsPermissionStatus === "denied") {
      return;
    }

    isUserTouchingRef.current = false;
    userInteractionLockUntilRef.current = 0;
    isFollowingRef.current = true;
    lastCameraTargetRef.current = null;
    setFocusRequest(null);
    if (!cameraRef.current) {
      // Camera is unmounted in "free" mode to clear Fabric's stale `stop` prop.
      // Center once it remounts after `setCameraMode("follow")`.
      pendingRecenterRef.current = true;
      setCameraMode("follow");
      return;
    }
    setCameraMode("follow");

    const selfFeature = latestSelfFeatureRef.current;
    if (selfFeature) {
      moveCameraToSelf(selfFeature, true);
      return;
    }

    const deviceCoord = deviceCoordRef.current;
    if (deviceCoord) {
      applyCameraTarget(
        {
          lat: deviceCoord[1],
          lng: deviceCoord[0],
          heading: 0,
          zoom: 16,
        },
        true,
      );
      return;
    }

    const fallbackCoord: [number, number] = routePolyline[0]
      ? [routePolyline[0].lng, routePolyline[0].lat]
      : DEFAULT_CENTER;
    applyCameraTarget(
      {
        lat: fallbackCoord[1],
        lng: fallbackCoord[0],
        heading: 0,
        zoom: 16,
      },
      true,
    );
  }, [applyCameraTarget, clearRecenterTimer, moveCameraToSelf, routePolyline, setCameraMode, useDrivingStore]);

  const isMovingAboveRecenterThreshold =
    currentSpeedKmh > TELEMETRY_DEFAULTS.drivingStartSpeedKmh;

  const scheduleAutoRecenter = useCallback(() => {
    clearRecenterTimer();
    const state = useDrivingStore.getState();
    if (
      isUserTouchingRef.current ||
      isFollowingRef.current ||
      state.cameraMode !== "free" ||
      state.currentSpeedKmh <= TELEMETRY_DEFAULTS.drivingStartSpeedKmh ||
      state.gpsPermissionStatus === "denied"
    ) {
      return;
    }
    const delayMs = Math.max(
      0,
      userInteractionLockUntilRef.current - Date.now(),
    );
    const waitMs = delayMs > 0 ? delayMs : TELEMETRY_DEFAULTS.cameraRecenterTimeoutMs;
    recenterTimerRef.current = setTimeout(() => {
      recenterTimerRef.current = null;
      const latestState = useDrivingStore.getState();
      if (
        isUserTouchingRef.current ||
        isFollowingRef.current ||
        latestState.cameraMode !== "free" ||
        latestState.currentSpeedKmh <= TELEMETRY_DEFAULTS.drivingStartSpeedKmh ||
        latestState.gpsPermissionStatus === "denied"
      ) {
        return;
      }
      const remainingMs = userInteractionLockUntilRef.current - Date.now();
      if (remainingMs > 0) {
        scheduleAutoRecenter();
        return;
      }
      recenterCamera();
    }, waitMs);
  }, [clearRecenterTimer, recenterCamera, useDrivingStore]);

  const handleManualInteraction = useCallback(() => {
    const state = useDrivingStore.getState();
    if (state.gpsPermissionStatus === "denied") {
      return;
    }
    userInteractionLockUntilRef.current =
      Date.now() + TELEMETRY_DEFAULTS.cameraRecenterTimeoutMs;
    if (
      !shouldTransitionToFreeCamera({
        gpsPermissionStatus: state.gpsPermissionStatus,
        isFollowing: isFollowingRef.current,
        cameraMode: state.cameraMode,
      })
    ) {
      setFocusRequest((prev) => (prev === null ? prev : null));
      return;
    }
    isFollowingRef.current = false;
    lastCameraTargetRef.current = null;
    setFocusRequest(null);
    clearRecenterTimer();
    setCameraMode("free");
    if (!isUserTouchingRef.current) {
      scheduleAutoRecenter();
    }
  }, [clearRecenterTimer, scheduleAutoRecenter, setCameraMode, useDrivingStore]);

  const handleFocusPoint = useCallback(
    (point: { lat: number; lng: number }) => {
      clearRecenterTimer();
      isFollowingRef.current = false;
      isUserTouchingRef.current = false;
      lastCameraTargetRef.current = null;
      userInteractionLockUntilRef.current =
        Date.now() + TELEMETRY_DEFAULTS.cameraRecenterTimeoutMs;
      setCameraMode("free");
      focusSeqRef.current += 1;
      setFocusRequest({
        lat: point.lat,
        lng: point.lng,
        seq: focusSeqRef.current,
      });
    },
    [clearRecenterTimer, setCameraMode],
  );

  useEffect(() => {
    if (!focusRequest || !cameraRef.current) {
      return;
    }
    cameraRef.current.setCamera({
      centerCoordinate: [focusRequest.lng, focusRequest.lat],
      zoomLevel: 15,
      pitch: 0,
      heading: 0,
      animationDuration: 500,
      animationMode: "flyTo",
    });
  }, [focusRequest]);

  const syncMapHeading = useCallback(
    (heading: unknown, commitAccessibilityLabel = false) => {
      if (typeof heading !== "number" || !Number.isFinite(heading)) {
        return;
      }
      const normalized = ((heading % 360) + 360) % 360;
      const diff = Math.abs(
        (((normalized - lastHeadingRef.current + 540) % 360) + 360) % 360 - 180,
      );
      if (diff < 1 && !commitAccessibilityLabel) {
        return;
      }
      lastHeadingRef.current = normalized;
      compassRef.current?.setHeading(normalized, commitAccessibilityLabel);
    },
    [],
  );

  useEffect(() => {
    if (
      cameraMode === "free" &&
      isMovingAboveRecenterThreshold &&
      gpsPermissionStatus !== "denied"
    ) {
      scheduleAutoRecenter();
      return;
    }
    clearRecenterTimer();
  }, [
    cameraMode,
    isMovingAboveRecenterThreshold,
    gpsPermissionStatus,
    scheduleAutoRecenter,
    clearRecenterTimer,
  ]);

  useEffect(() => {
    return () => {
      clearRecenterTimer();
    };
  }, [clearRecenterTimer]);

  useEffect(() => {
    hasInitialCameraMountedRef.current = true;
  }, []);

  // Always detect device orientation while driving and restore portrait on exit.
  useEffect(() => {
    void applyDrivingOrientationLock(true);
    return () => {
      void restorePortraitOrientation();
    };
  }, []);

  // Always start in follow mode when opening the driving map (e.g. after app restart),
  // regardless of any previous cameraMode state.
  useEffect(() => {
    isFollowingRef.current = true;
    isUserTouchingRef.current = false;
    userInteractionLockUntilRef.current = 0;
    lastCameraTargetRef.current = null;
    hasCenteredOnDeviceRef.current = false;
    hasCenteredOnSelfRef.current = false;
    pendingRecenterRef.current = false;
    setCameraMode("follow");
  }, [setCameraMode]);

  useEffect(() => {
    if (cameraMode !== "follow" || !pendingRecenterRef.current) {
      return;
    }
    pendingRecenterRef.current = false;
    if (!canFollowCamera()) {
      return;
    }
    const selfFeature = latestSelfFeatureRef.current;
    if (selfFeature) {
      moveCameraToSelf(selfFeature, true);
      return;
    }
    const deviceCoord = deviceCoordRef.current;
    if (deviceCoord) {
      applyCameraTarget(
        {
          lat: deviceCoord[1],
          lng: deviceCoord[0],
          heading: 0,
          zoom: 16,
        },
        true,
      );
      return;
    }
    const fallbackCoord: [number, number] = routePolyline[0]
      ? [routePolyline[0].lng, routePolyline[0].lat]
      : DEFAULT_CENTER;
    applyCameraTarget(
      {
        lat: fallbackCoord[1],
        lng: fallbackCoord[0],
        heading: 0,
        zoom: 16,
      },
      true,
    );
  }, [applyCameraTarget, cameraMode, canFollowCamera, moveCameraToSelf, routePolyline]);

  const centerOnLatestIfFollowing = useCallback(() => {
    if (!canFollowCamera()) {
      return;
    }
    const selfFeature = latestSelfFeatureRef.current;
    if (selfFeature) {
      hasCenteredOnSelfRef.current = true;
      moveCameraToSelf(selfFeature, true);
      return;
    }
    const deviceCoord = deviceCoordRef.current;
    if (deviceCoord) {
      hasCenteredOnDeviceRef.current = true;
      applyCameraTarget(
        {
          lat: deviceCoord[1],
          lng: deviceCoord[0],
          heading: 0,
          zoom: BASE_DRIVING_ZOOM,
        },
        true,
      );
      return;
    }
    const fallbackCoord: [number, number] = routePolyline[0]
      ? [routePolyline[0].lng, routePolyline[0].lat]
      : DEFAULT_CENTER;
    applyCameraTarget(
      {
        lat: fallbackCoord[1],
        lng: fallbackCoord[0],
        heading: 0,
        zoom: BASE_DRIVING_ZOOM,
      },
      true,
    );
  }, [applyCameraTarget, canFollowCamera, moveCameraToSelf, routePolyline]);

  const pushFallbackSelfMarker = useCallback((coord: [number, number]) => {
    const fallbackFeature: TelemetryFeatureCollection["features"][number] = {
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: coord,
      },
      properties: {
        memberId: "self-gps-fallback",
        displayName: "",
        role: "member",
        markerColor: "#2563EB",
        headingDeg: 0,
        opacity: 1,
        offsetX: 0,
        offsetY: 0,
        translate: [0, 0],
        connectivityState: "online",
        statusLabel: "",
        isOffRoute: false,
      },
    };
    selfSourceRef.current?.setNativeProps?.({
      shape: {
        type: "FeatureCollection",
        features: [fallbackFeature],
      },
    });
  }, []);

  // Subscribe to device GPS fixes as a cold-start fallback when entering driving mode.
  // Automatically unsubscribes as soon as LocationService/telemetry provides the first
  // self feature so only a single high-accuracy GPS watcher stays active while driving.
  useEffect(() => {
    if (latestSelfFeatureRef.current) {
      return;
    }
    const unsubscribe = subscribeToGpsLocation((point) => {
      if (latestSelfFeatureRef.current) {
        if (fallbackGpsUnsubRef.current) {
          fallbackGpsUnsubRef.current();
          fallbackGpsUnsubRef.current = null;
        }
        return;
      }
      const coord: [number, number] = [point.lng, point.lat];
      deviceCoordRef.current = coord;
      if (!lastTrimmedPosRef.current) {
        const initialPos = { lat: point.lat, lng: point.lng };
        lastTrimmedPosRef.current = initialPos;
        setSelfPosition(initialPos);
      }
      pushFallbackSelfMarker(coord);
      if (canFollowCamera()) {
        const force = !hasCenteredOnDeviceRef.current;
        hasCenteredOnDeviceRef.current = true;
        applyCameraTarget(
          {
            lat: coord[1],
            lng: coord[0],
            heading: 0,
            zoom: BASE_DRIVING_ZOOM,
          },
          force,
        );
      }
    });
    fallbackGpsUnsubRef.current = unsubscribe;
    return () => {
      unsubscribe();
      if (fallbackGpsUnsubRef.current === unsubscribe) {
        fallbackGpsUnsubRef.current = null;
      }
    };
  }, [applyCameraTarget, canFollowCamera, pushFallbackSelfMarker]);

  // Once the native map style/map finishes loading, immediately center on the latest
  // GPS position if we are in follow mode (avoids dropping the initial camera update).
  useEffect(() => {
    if (!isMapReady) {
      return;
    }
    if (!latestSelfFeatureRef.current && deviceCoordRef.current) {
      pushFallbackSelfMarker(deviceCoordRef.current);
    }
    centerOnLatestIfFollowing();
  }, [centerOnLatestIfFollowing, isMapReady, followCameraPadding, pushFallbackSelfMarker]);

  // Imperatively push GeoJSON FeatureCollections directly to MapLibre ShapeSources
  // without triggering React re-renders per GPS frame.
  useEffect(() => {
    let animationInterval: ReturnType<typeof setInterval> | null = null;

    const stopAnimationLoop = () => {
      if (animationInterval !== null) {
        clearInterval(animationInterval);
        animationInterval = null;
      }
    };

    const ensureAnimationLoop = () => {
      if (animationInterval !== null || !controller.hasActiveAnimations()) {
        return;
      }
      animationInterval = setInterval(() => {
        if (!controller.hasActiveAnimations()) {
          stopAnimationLoop();
          return;
        }
        controller.tick();
      }, 250);
    };

    const applyLayers = (layers: RenderedTelemetryLayers) => {
      const selfFeature = layers.self.features[0] ?? null;
      const selfSig = serializeLayerSignature(layers.self);
      if (selfSig !== lastSelfSigRef.current) {
        lastSelfSigRef.current = selfSig;
        if (selfFeature) {
          selfSourceRef.current?.setNativeProps?.({ shape: layers.self });
        } else if (deviceCoordRef.current) {
          pushFallbackSelfMarker(deviceCoordRef.current);
        } else {
          selfSourceRef.current?.setNativeProps?.({ shape: layers.self });
        }
      }

      const leaderSig = serializeLayerSignature(layers.leader);
      if (leaderSig !== lastLeaderSigRef.current) {
        lastLeaderSigRef.current = leaderSig;
        leaderSourceRef.current?.setNativeProps?.({ shape: layers.leader });
      }

      const peersSig = serializeLayerSignature(layers.peers);
      if (peersSig !== lastPeersSigRef.current) {
        lastPeersSigRef.current = peersSig;
        peersSourceRef.current?.setNativeProps?.({ shape: layers.peers });
      }

      latestSelfFeatureRef.current = selfFeature;
      if (selfFeature) {
        if (fallbackGpsUnsubRef.current) {
          fallbackGpsUnsubRef.current();
          fallbackGpsUnsubRef.current = null;
        }
        const [selfLng, selfLat] = selfFeature.geometry.coordinates;
        const nextPos: LatLng = { lat: selfLat, lng: selfLng };
        const prevPos = lastTrimmedPosRef.current;
        if (
          !selfFeature.properties.isOffRoute &&
          (!prevPos ||
            haversineDistanceMeters(prevPos, nextPos) >= ROUTE_TRIM_MIN_MOVE_M)
        ) {
          lastTrimmedPosRef.current = nextPos;
          setSelfPosition(nextPos);
        }
      }
      if (selfFeature && canFollowCamera()) {
        const force = !hasCenteredOnSelfRef.current;
        hasCenteredOnSelfRef.current = true;
        moveCameraToSelf(selfFeature, force);
      }

      if (controller.hasActiveAnimations()) {
        ensureAnimationLoop();
      } else {
        stopAnimationLoop();
      }
    };

    const unsubscribe = controller.subscribeRenderLayers(applyLayers);
    // Initial push; subsequent pushes arrive via controller.subscribeRenderLayers
    // when frames arrive or while animations / Dead Reckoning are active.
    applyLayers(controller.tick());

    // Low-frequency watchdog to transition silent remote peers into Dead Reckoning.
    const remoteWatchdog = setInterval(() => {
      if (!controller.hasRemoteTracks()) {
        return;
      }
      controller.tick();
      if (controller.hasActiveAnimations()) {
        ensureAnimationLoop();
      }
    }, 2000);

    return () => {
      unsubscribe();
      stopAnimationLoop();
      clearInterval(remoteWatchdog);
    };
  }, [canFollowCamera, controller, moveCameraToSelf, pushFallbackSelfMarker]);

  const isPlanningFallback = gpsPermissionStatus === "denied";
  const isCentered = !isPlanningFallback && cameraMode === "follow";
  const canShowRouteOptions = Boolean(isLeader && routeOptions && onToggleExclusion);
  const canShowNearestStopFilters = Boolean(hasPoisStore && nearestStopsResult);
  const canShowOptionsModal = canShowRouteOptions || canShowNearestStopFilters;
  const activeRouteExclusionsCount = routeOptions
    ? Number(routeOptions.avoid_tolls) + Number(routeOptions.avoid_highways)
    : 0;
  const hasLocalPoiOverride = Boolean(hasPoisStore && localCategoryOverride !== null);

  const renderOptionsCardContent = () => (
    <>
      <View style={styles.optionsCardHeader}>
        <Text style={styles.optionsCardTitle}>
          {canShowRouteOptions ? "Preferencias de ruta" : "Paradas más próximas"}
        </Text>
        <ActionPressable
          style={styles.dismissCardBtn}
          onPress={() => setShowRouteOptions(false)}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Cerrar opciones de ruta"
        >
          <Text style={styles.dismissCardText}>✕</Text>
        </ActionPressable>
      </View>
      {canShowRouteOptions && routeOptions && onToggleExclusion
        ? (Object.keys(EXCLUSION_LABELS) as ExclusionKey[]).map((key) => (
            <View
              key={key}
              style={[
                styles.optionToggleRow,
                isCalculatingRoute && styles.optionToggleRowDisabled,
              ]}
            >
              <Text style={styles.optionToggleLabel}>
                {EXCLUSION_LABELS[key]}
              </Text>
              <Switch
                value={routeOptions[key]}
                onValueChange={() => onToggleExclusion(key)}
                disabled={isCalculatingRoute}
                trackColor={{
                  false: "#475569",
                  true: "#2563EB",
                }}
                thumbColor="#F8FAFC"
                accessibilityLabel={EXCLUSION_LABELS[key]}
              />
            </View>
          ))
        : null}
      {canShowNearestStopFilters && poisStoreHook ? (
        <>
          {canShowRouteOptions ? (
            <>
              <View style={styles.optionsSectionDivider} />
              <Text style={styles.optionsCardTitle}>Paradas más próximas</Text>
            </>
          ) : null}
          <PoiCategoryPicker
            activeCategories={effectivePoiCategories}
            hasLocalOverride={localCategoryOverride !== null}
            onToggleCategory={(cat) => poisStoreHook.getState().toggleLocalCategory(cat)}
            onResetToGroupDefaults={() =>
              poisStoreHook.getState().setLocalCategoryOverride(null)
            }
          />
        </>
      ) : null}
    </>
  );

  return (
    <View style={styles.container}>
      <View
        style={styles.map}
        onTouchStart={(e) => {
          const { pageX, pageY } = e.nativeEvent;
          if (typeof pageX === "number" && typeof pageY === "number") {
            const point = { x: pageX, y: pageY };
            touchStartPosRef.current = point;
            touchLastPosRef.current = point;
          }
          isUserTouchingRef.current = true;
          handleManualInteraction();
        }}
        onTouchMove={(e) => {
          const { pageX, pageY } = e.nativeEvent;
          if (typeof pageX === "number" && typeof pageY === "number") {
            touchLastPosRef.current = { x: pageX, y: pageY };
          }
          isUserTouchingRef.current = true;
          if (
            !isFollowingRef.current &&
            useDrivingStore.getState().cameraMode === "free"
          ) {
            return;
          }
          handleManualInteraction();
        }}
        onTouchEnd={() => {
          isUserTouchingRef.current = false;
          if (!isFollowingRef.current && useDrivingStore.getState().cameraMode === "free") {
            userInteractionLockUntilRef.current =
              Date.now() + TELEMETRY_DEFAULTS.cameraRecenterTimeoutMs;
            scheduleAutoRecenter();
          }
        }}
        onTouchCancel={() => {
          isUserTouchingRef.current = false;
          if (!isFollowingRef.current && useDrivingStore.getState().cameraMode === "free") {
            userInteractionLockUntilRef.current =
              Date.now() + TELEMETRY_DEFAULTS.cameraRecenterTimeoutMs;
            scheduleAutoRecenter();
          }
        }}
      >
      <MapLibreGL.MapView
        style={styles.map}
        mapStyle={OPENFREEMAP_STYLE_URL}
        logoEnabled={false}
        attributionEnabled={false}
        compassEnabled={false}
        onDidFinishLoadingStyle={() => {
          isMapReadyRef.current = true;
          setIsMapReady(true);
          centerOnLatestIfFollowing();
        }}
        onDidFinishLoadingMap={() => {
          isMapReadyRef.current = true;
          setIsMapReady(true);
          centerOnLatestIfFollowing();
        }}
        onLongPress={handleMapLongPress}
        onRegionWillChange={(feature) => {
          syncMapHeading(feature?.properties?.heading);
          if (isUserTouchingRef.current || isGenuineUserGesture(feature?.properties)) {
            handleManualInteraction();
          }
        }}
        onRegionIsChanging={(feature) => {
          lastRegionChangeAtRef.current = Date.now();
          syncMapHeading(feature?.properties?.heading);
          if (isUserTouchingRef.current || isGenuineUserGesture(feature?.properties)) {
            handleManualInteraction();
          }
        }}
        onRegionDidChange={(feature) => {
          syncMapHeading(feature?.properties?.heading, true);
          if (isUserTouchingRef.current || isGenuineUserGesture(feature?.properties)) {
            handleManualInteraction();
          }
        }}
      >
        {cameraMode === "follow" || focusRequest !== null ? (
          <MapLibreGL.Camera
            ref={cameraRef}
            defaultSettings={
              !hasInitialCameraMountedRef.current
                ? {
                    centerCoordinate: routePolyline[0]
                      ? [routePolyline[0].lng, routePolyline[0].lat]
                      : DEFAULT_CENTER,
                    zoomLevel: isPlanningFallback ? 12 : 16,
                    pitch: isPlanningFallback ? 0 : TELEMETRY_DEFAULTS.cameraPitchDeg,
                  }
                : undefined
            }
          />
        ) : null}

        <MapLibreGL.Images
          images={{
            [MOTO_MARKER_IMAGE_NAME]: {
              source: MOTO_MARKER_ASSET,
              sdf: true,
            },
            [FUEL_MARKER_IMAGE_NAME]: {
              source: FUEL_MARKER_ASSET,
              sdf: true,
            },
          }}
        />

        {/* Background (non-stop) POIs stay below route and tracking layers */}
        {hasPoisStore ? (
          <PoiMapLayer
            pois={backgroundPois}
            hasActiveFuelStop={activeFuelStopPois.length > 0}
            onSelectPoi={handleSelectPoi}
          />
        ) : null}

        {/* Active route polyline */}
        <MapLibreGL.ShapeSource id="driving-route-source" shape={routeGeoJson}>
          <MapLibreGL.LineLayer
            id="driving-route-line"
            style={{
              lineColor: "#2563EB",
              lineWidth: 6,
              lineOpacity: 0.9,
              lineCap: "round",
              lineJoin: "round",
            }}
          />
        </MapLibreGL.ShapeSource>

        {/* Active route stops / waypoints */}
        <MapLibreGL.ShapeSource id="driving-waypoints-source" shape={waypointsGeoJson}>
          <MapLibreGL.CircleLayer
            id="driving-waypoints-circle"
            style={{
              circleRadius: 8,
              circleColor: "#F59E0B",
              circleStrokeWidth: 2,
              circleStrokeColor: "#FFFFFF",
              circlePitchAlignment: "map",
            }}
          />
        </MapLibreGL.ShapeSource>

        {/* Pending place selected via search or long-press */}
        <MapLibreGL.ShapeSource id="driving-selected-place-source" shape={selectedPlaceGeoJson}>
          <MapLibreGL.CircleLayer
            id="driving-selected-place-halo"
            style={{
              circleRadius: 15,
              circleColor: "#10B981",
              circleOpacity: 0.25,
              circlePitchAlignment: "map",
            }}
          />
          <MapLibreGL.CircleLayer
            id="driving-selected-place-dot"
            style={{
              circleRadius: 7,
              circleColor: "#10B981",
              circleStrokeWidth: 2,
              circleStrokeColor: "#FFFFFF",
              circlePitchAlignment: "map",
            }}
          />
        </MapLibreGL.ShapeSource>

        {/* Highlighted fuel station(s) added as a route stop (below tracking layers) */}
        {hasPoisStore ? (
          <FuelStopHighlightLayer
            fuelStops={activeFuelStopPois}
            onSelectPoi={handleSelectPoi}
          />
        ) : null}

        {/* Layer 1 (Bottom): Remote peers with configurable opacity and Dead Reckoning labels */}
        <MapLibreGL.ShapeSource
          ref={peersSourceRef}
          id="telemetry-peers-source"
          shape={EMPTY_GEOJSON}
        >
          <MapLibreGL.CircleLayer
            id="telemetry-peers-halo"
            style={{
              circleRadius: 14,
              circleColor: ["get", "markerColor"],
              circleOpacity: 0.2,
              circleStrokeWidth: 1.5,
              circleStrokeColor: "#FFFFFF",
              circleStrokeOpacity: ["get", "opacity"],
            }}
          />
          <MapLibreGL.SymbolLayer
            id="telemetry-peers-icons"
            style={{
              iconImage: MOTO_MARKER_IMAGE_NAME,
              iconSize: 0.42,
              iconColor: ["get", "markerColor"],
              iconOpacity: ["get", "opacity"],
              iconRotate: ["get", "headingDeg"],
              iconRotationAlignment: "map",
              iconAllowOverlap: true,
              iconIgnorePlacement: true,
            }}
          />
          <MapLibreGL.SymbolLayer
            id="telemetry-peers-labels"
            style={{
              textField: [
                "case",
                ["!=", ["get", "statusLabel"], ""],
                ["concat", ["get", "displayName"], "\n", ["get", "statusLabel"]],
                ["get", "displayName"],
              ],
              textFont: ["Noto Sans Regular"],
              textSize: 11,
              textOffset: [0, 1.5],
              textColor: "#F8FAFC",
              textHaloColor: "rgba(15, 23, 42, 0.85)",
              textHaloWidth: 1.5,
              textAllowOverlap: false,
            }}
          />
        </MapLibreGL.ShapeSource>

        {/* Layer 2 (Middle): Leader with halo / crown marker */}
        <MapLibreGL.ShapeSource
          ref={leaderSourceRef}
          id="telemetry-leader-source"
          shape={EMPTY_GEOJSON}
        >
          <MapLibreGL.CircleLayer
            id="telemetry-leader-halo"
            style={{
              circleRadius: 19,
              circleColor: "#FACC15",
              circleOpacity: 0.35,
              circleStrokeWidth: 2,
              circleStrokeColor: "#FACC15",
            }}
          />
          <MapLibreGL.SymbolLayer
            id="telemetry-leader-icon"
            style={{
              iconImage: MOTO_MARKER_IMAGE_NAME,
              iconSize: 0.52,
              iconColor: ["get", "markerColor"],
              iconOpacity: ["get", "opacity"],
              iconRotate: ["get", "headingDeg"],
              iconRotationAlignment: "map",
              iconAllowOverlap: true,
              iconIgnorePlacement: true,
            }}
          />
          <MapLibreGL.SymbolLayer
            id="telemetry-leader-label"
            style={{
              textField: [
                "case",
                ["!=", ["get", "statusLabel"], ""],
                ["concat", "★ ", ["get", "displayName"], "\n", ["get", "statusLabel"]],
                ["concat", "★ ", ["get", "displayName"]],
              ],
              textFont: ["Noto Sans Regular"],
              textSize: 12,
              textOffset: [0, 1.7],
              textColor: "#FEF08A",
              textHaloColor: "rgba(15, 23, 42, 0.9)",
              textHaloWidth: 1.5,
              textAllowOverlap: true,
            }}
          />
        </MapLibreGL.ShapeSource>

        {/* Layer 3 (Top): Self position always 100% opaque and never occluded */}
        <MapLibreGL.ShapeSource
          ref={selfSourceRef}
          id="telemetry-self-source"
          shape={EMPTY_GEOJSON}
        >
          <MapLibreGL.CircleLayer
            id="telemetry-self-halo"
            style={{
              circleRadius: 18,
              circleColor: "#38BDF8",
              circleOpacity: 0.28,
              circleStrokeWidth: 2,
              circleStrokeColor: "#FFFFFF",
              circleTranslate: [0, 0],
            }}
          />
          <MapLibreGL.SymbolLayer
            id="telemetry-self-icon"
            style={{
              iconImage: MOTO_MARKER_IMAGE_NAME,
              iconSize: 0.55,
              iconColor: ["get", "markerColor"],
              iconOpacity: 1,
              iconRotate: ["get", "headingDeg"],
              iconRotationAlignment: "map",
              iconAllowOverlap: true,
              iconIgnorePlacement: true,
              iconTranslate: [0, 0],
            }}
          />
        </MapLibreGL.ShapeSource>
      </MapLibreGL.MapView>
      </View>

      {hasPoisStore && nearestStopsResult && reminder && poisStoreHook && !isCopilot ? (
        <RefuelPromptModal
          visible={refuelPromptVisible}
          stationName={refuelPromptStation?.name ?? null}
          onDismiss={() => poisStoreHook.getState().dismissRefuelPrompt()}
          onConfirm={(payload) =>
            poisStoreHook.getState().confirmRefuel({
              ...payload,
              vehicleId,
              tankCapacityL,
              avgConsumptionL100km: activeVehicle?.avg_consumption_l_100km ?? null,
              currentFuelPct: effectiveCurrentFuelPct,
            })
          }
        />
      ) : null}

      {/* Top HUD */}
      <View
        style={[styles.topOverlay, isLandscape && styles.topOverlayLandscape]}
        pointerEvents="box-none"
      >
        {activeProposal && onVoteProposal && onExpireProposal ? (
          <StopProposalCard
            proposal={activeProposal}
            proposerName={proposalProposerName}
            votesByMember={proposalVotesByMember}
            tally={proposalTally}
            isSubmitting={proposalIsSubmitting}
            isCopilot={isCopilot}
            currentMemberId={currentMemberId}
            onVote={onVoteProposal}
            onExpire={onExpireProposal}
            onDismiss={onDismissProposal}
          />
        ) : null}

        {hasPoisStore && nearestStopsResult && reminder && poisStoreHook && !isCopilot ? (
          <ReminderBanner
            reminder={reminder}
            noCandidateNotice={noCandidateNotice}
            isSolo={isSoloRider}
            onDismissNotice={() => {
              poisStoreHook.getState().dismissNoCandidateNotice();
            }}
            onYes={() => {
              void poisStoreHook
                .getState()
                .handleReminderYes(
                  effectiveCurrentDistanceKm,
                  stopFrequencyKm,
                  effectiveRemainingRangeKm,
                );
            }}
            onNo={() => {
              poisStoreHook
                .getState()
                .handleReminderNo(effectiveCurrentDistanceKm, stopFrequencyKm);
            }}
            onSnooze={() => {
              poisStoreHook
                .getState()
                .handleReminderSnooze(effectiveCurrentDistanceKm);
            }}
          />
        ) : null}

        <View style={styles.topRow}>
          <ActionPressable
            accessibilityRole="button"
            accessibilityLabel="Volver al Lobby"
            hitSlop={8}
            style={styles.backButton}
            onPress={onBackToLobby}
          >
            <BackIcon size={20} />
          </ActionPressable>

          {proxyClient && isLeader ? (
            <>
              <View
                style={[
                  styles.searchWrapper,
                  isLandscape && styles.searchWrapperLandscape,
                ]}
              >
                <PlaceSearchBar
                  proxyClient={proxyClient}
                  placeholder="Buscar destino o parada..."
                  biasCoords={biasCoords}
                  onSelectPlace={(point) => {
                    setSelectedPlace(point);
                  }}
                />
              </View>
              {isLandscape && <View style={styles.spacer} />}
            </>
          ) : (
            <View style={styles.spacer} />
          )}

          <View style={styles.topRightActions}>
            <View
              style={[
                styles.connectionDot,
                isChannelConnected ? styles.connectionOnline : styles.connectionOffline,
              ]}
            />
          </View>
        </View>

        {isPlanningFallback && <GpsPermissionBanner />}
        {isRerouting && (
          <View style={styles.reroutingPill} accessibilityLiveRegion="polite">
            <Text style={styles.reroutingPillText}>Recalculando ruta...</Text>
          </View>
        )}
        {laggingAlert && <LaggingPill alert={laggingAlert} compact={isLandscape} />}
      </View>

      {/* Bottom HUD */}
      <View
        style={[styles.bottomOverlay, isLandscape && styles.bottomOverlayLandscape]}
        pointerEvents="box-none"
      >
        {!isLandscape && selectedPlace && isLeader ? (
          <View style={styles.placeCard}>
            <View style={styles.placeCardHeader}>
              <View style={styles.placeCardText}>
                <Text style={styles.placeTitle} numberOfLines={2}>
                  {selectedPlace.label}
                </Text>
                <Text style={styles.placeCoords}>
                  {selectedPlace.lat.toFixed(5)}, {selectedPlace.lng.toFixed(5)}
                </Text>
              </View>
              <ActionPressable
                style={styles.dismissCardBtn}
                onPress={() => setSelectedPlace(null)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Cerrar lugar"
              >
                <Text style={styles.dismissCardText}>✕</Text>
              </ActionPressable>
            </View>

            <View style={styles.placeActionsRow}>
              {onChangeDestination ? (
                <ActionPressable
                  style={styles.changeDestBtn}
                  onPress={() => {
                    onChangeDestination(selectedPlace);
                    setSelectedPlace(null);
                  }}
                  accessibilityRole="button"
                >
                  <Text style={styles.changeDestBtnText}>Cambiar destino</Text>
                </ActionPressable>
              ) : null}
              {onAddWaypoint ? (
                <ActionPressable
                  style={styles.addStopBtn}
                  onPress={() => {
                    onAddWaypoint(selectedPlace);
                    setSelectedPlace(null);
                  }}
                  accessibilityRole="button"
                >
                  <Text style={styles.addStopBtnText}>Añadir parada</Text>
                </ActionPressable>
              ) : null}
            </View>
          </View>
        ) : null}

        {!isLandscape && canShowOptionsModal && showRouteOptions ? (
          <View style={styles.optionsCard} accessibilityRole="menu">
            {renderOptionsCardContent()}
          </View>
        ) : null}

        <View style={styles.bottomHudRow} pointerEvents="box-none">
          <SpeedLimitBadge
            currentSpeedKmh={currentSpeedKmh}
            speedLimitKmh={speedLimitKmh}
            isSpeeding={isSpeeding}
          />

          <View style={styles.bottomRightCluster} pointerEvents="box-none">
            {hasPoisStore && nearestStopsResult && poisStoreHook ? (
              <NearestStopsWidget
                nearestStops={nearestStopsResult}
                pricesOutOfCoverage={pricesOutOfCoverage}
                onSelectCandidate={(poi) => {
                  void onProposePoiStop?.(poi);
                }}
              />
            ) : null}

            <View style={styles.bottomActions} pointerEvents="box-none">
              <CompassButton ref={compassRef} style={styles.compassButton} size={24} />
              {canShowOptionsModal ? (
                <ActionPressable
                  accessibilityRole="button"
                  accessibilityLabel="Opciones de ruta"
                  accessibilityState={{ expanded: showRouteOptions }}
                  style={[
                    styles.optionsButton,
                    (showRouteOptions ||
                      activeRouteExclusionsCount > 0 ||
                      hasLocalPoiOverride) &&
                      styles.optionsButtonActive,
                  ]}
                  onPress={() => setShowRouteOptions((prev) => !prev)}
                >
                  <GearIcon
                    color={
                      showRouteOptions ||
                      activeRouteExclusionsCount > 0 ||
                      hasLocalPoiOverride
                        ? "#DBEAFE"
                        : "#CBD5E1"
                    }
                    size={18}
                  />
                  {activeRouteExclusionsCount > 0 ? (
                    <View style={styles.optionsBadge}>
                      <Text style={styles.optionsBadgeText}>
                        {activeRouteExclusionsCount}
                      </Text>
                    </View>
                  ) : null}
                </ActionPressable>
              ) : null}
              <ActionPressable
                accessibilityRole="button"
                accessibilityLabel={
                  isPlanningFallback
                    ? "Sin GPS"
                    : isCentered
                      ? "Cámara centrada en GPS"
                      : "Recentrar en GPS"
                }
                accessibilityState={{
                  disabled: isPlanningFallback,
                  selected: isCentered,
                }}
                disabled={isPlanningFallback}
                style={[
                  styles.recenterButton,
                  isPlanningFallback
                    ? styles.recenterButtonDisabled
                    : isCentered
                      ? styles.recenterButtonFollowing
                      : styles.recenterButtonFree,
                ]}
                onPress={recenterCamera}
              >
                <CrosshairIcon
                  size={22}
                  showCenterDot={isCentered}
                  color={
                    isPlanningFallback
                      ? "#94A3B8"
                      : isCentered
                        ? "#4ADE80"
                        : "#CBD5E1"
                  }
                />
              </ActionPressable>
            </View>
          </View>
        </View>

        <TripSummaryPanel
          destinationLabel={destinationLabel}
          destination={destination}
          remainingDistanceM={
            remainingDistanceM !== null
              ? Math.round(remainingDistanceM / 50) * 50
              : null
          }
          totalDistanceM={effectiveTotalDistanceM}
          remainingEtaSec={
            remainingEtaSec !== null
              ? Math.round(remainingEtaSec / 60) * 60
              : null
          }
          stopCount={waypoints.length}
          waypoints={waypoints}
          onFocusWaypoint={handleFocusPoint}
          onRemoveWaypoint={onRemoveWaypoint}
          onFocusDestination={handleFocusPoint}
          onCancelTrip={isLeader && onEndTrip ? onEndTrip : undefined}
          compact={isLandscape}
        />
      </View>

      {/* Landscape floating cards anchored below the top bar so they never overflow off-screen */}
      {isLandscape &&
      ((selectedPlace && isLeader) ||
        (canShowOptionsModal && showRouteOptions)) ? (
        <View style={styles.landscapeCardOverlay} pointerEvents="box-none">
          {selectedPlace && isLeader ? (
            <View style={[styles.placeCard, styles.placeCardLandscape]}>
              <View style={styles.placeCardHeader}>
                <View style={styles.placeCardText}>
                  <Text style={styles.placeTitle} numberOfLines={2}>
                    {selectedPlace.label}
                  </Text>
                  <Text style={styles.placeCoords}>
                    {selectedPlace.lat.toFixed(5)}, {selectedPlace.lng.toFixed(5)}
                  </Text>
                </View>
                <ActionPressable
                  style={styles.dismissCardBtn}
                  onPress={() => setSelectedPlace(null)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Cerrar lugar"
                >
                  <Text style={styles.dismissCardText}>✕</Text>
                </ActionPressable>
              </View>

              <View style={styles.placeActionsRow}>
                {onChangeDestination ? (
                  <ActionPressable
                    style={styles.changeDestBtn}
                    onPress={() => {
                      onChangeDestination(selectedPlace);
                      setSelectedPlace(null);
                    }}
                    accessibilityRole="button"
                  >
                    <Text style={styles.changeDestBtnText}>Cambiar destino</Text>
                  </ActionPressable>
                ) : null}
                {onAddWaypoint ? (
                  <ActionPressable
                    style={styles.addStopBtn}
                    onPress={() => {
                      onAddWaypoint(selectedPlace);
                      setSelectedPlace(null);
                    }}
                    accessibilityRole="button"
                  >
                    <Text style={styles.addStopBtnText}>Añadir parada</Text>
                  </ActionPressable>
                ) : null}
              </View>
            </View>
          ) : null}

          {canShowOptionsModal && showRouteOptions ? (
            <View
              style={[styles.optionsCard, styles.optionsCardLandscape]}
              accessibilityRole="menu"
            >
              {renderOptionsCardContent()}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0F172A",
  },
  map: {
    flex: 1,
  },
  topOverlay: {
    position: "absolute",
    top: 48,
    left: 12,
    right: 12,
    gap: 10,
    zIndex: 40,
  },
  topOverlayLandscape: {
    top: 16,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  searchWrapper: {
    flex: 1,
  },
  searchWrapperLandscape: {
    flex: 0,
    width: "33.33%",
  },
  spacer: {
    flex: 1,
  },
  topRightActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  backButton: {
    backgroundColor: "rgba(15, 23, 42, 0.88)",
    borderRadius: 12,
    width: 42,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "rgba(148, 163, 184, 0.35)",
  },
  connectionDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: "#FFFFFF",
  },
  connectionOnline: {
    backgroundColor: "#22C55E",
  },
  connectionOffline: {
    backgroundColor: "#EF4444",
  },
  bottomOverlay: {
    position: "absolute",
    bottom: 20,
    left: 12,
    right: 12,
    gap: 10,
  },
  bottomOverlayLandscape: {
    bottom: 12,
  },
  landscapeCardOverlay: {
    position: "absolute",
    top: 64,
    left: 12,
    right: 12,
    alignItems: "center",
    gap: 8,
    zIndex: 30,
  },
  placeCardLandscape: {
    width: "100%",
    maxWidth: 420,
    padding: 10,
    gap: 8,
  },
  optionsCardLandscape: {
    width: "100%",
    maxWidth: 380,
    padding: 10,
    gap: 6,
  },
  bottomHudRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
  },
  placeCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    padding: 14,
    gap: 12,
    shadowColor: "#000000",
    shadowOpacity: 0.2,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 2 },
    elevation: 8,
  },
  placeCardHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 8,
  },
  placeCardText: {
    flex: 1,
    gap: 2,
  },
  placeTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: "#111827",
  },
  placeCoords: {
    fontSize: 12,
    color: "#6B7280",
  },
  dismissCardBtn: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  dismissCardText: {
    fontSize: 15,
    color: "#6B7280",
    fontWeight: "600",
  },
  placeActionsRow: {
    flexDirection: "row",
    gap: 8,
  },
  changeDestBtn: {
    flex: 1,
    backgroundColor: "#2563EB",
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: "center",
  },
  changeDestBtnText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },
  addStopBtn: {
    flex: 1,
    backgroundColor: "#EFF6FF",
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: "center",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#93C5FD",
  },
  addStopBtnText: {
    color: "#1D4ED8",
    fontSize: 14,
    fontWeight: "700",
  },
  bottomRightCluster: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
  },
  bottomActions: {
    alignItems: "flex-end",
    gap: 8,
  },
  compassButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(30, 41, 59, 0.85)",
    borderWidth: 1,
    borderColor: "rgba(148, 163, 184, 0.45)",
    shadowColor: "#000000",
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 6,
  },
  optionsButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(30, 41, 59, 0.85)",
    borderWidth: 1,
    borderColor: "rgba(148, 163, 184, 0.45)",
    shadowColor: "#000000",
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 6,
  },
  optionsButtonActive: {
    backgroundColor: "rgba(30, 64, 175, 0.92)",
    borderColor: "#60A5FA",
  },
  optionsBadge: {
    position: "absolute",
    top: -4,
    right: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: "#2563EB",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 3,
  },
  optionsBadgeText: {
    color: "#FFFFFF",
    fontSize: 10,
    fontWeight: "700",
  },
  optionsCard: {
    backgroundColor: "rgba(15, 23, 42, 0.95)",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(148, 163, 184, 0.35)",
    padding: 12,
    gap: 8,
    shadowColor: "#000000",
    shadowOpacity: 0.28,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 8,
  },
  optionsCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  optionsCardTitle: {
    fontSize: 12,
    fontWeight: "700",
    color: "#CBD5E1",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  optionsSectionDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "rgba(148, 163, 184, 0.3)",
    marginVertical: 2,
  },
  optionToggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 1,
  },
  optionToggleRowDisabled: {
    opacity: 0.6,
  },
  optionToggleLabel: {
    fontSize: 14,
    fontWeight: "500",
    color: "#F8FAFC",
    flex: 1,
    marginRight: 10,
  },
  recenterButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    shadowColor: "#000000",
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 6,
  },
  recenterButtonFollowing: {
    backgroundColor: "rgba(20, 83, 45, 0.92)",
    borderColor: "#22C55E",
  },
  recenterButtonFree: {
    backgroundColor: "rgba(30, 41, 59, 0.85)",
    borderColor: "rgba(148, 163, 184, 0.45)",
  },
  recenterButtonDisabled: {
    backgroundColor: "rgba(30, 41, 59, 0.78)",
    borderColor: "rgba(148, 163, 184, 0.35)",
  },
  reroutingPill: {
    alignSelf: "center",
    backgroundColor: "rgba(37, 99, 235, 0.92)",
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: "rgba(191, 219, 254, 0.7)",
  },
  reroutingPillText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700",
  },
});
