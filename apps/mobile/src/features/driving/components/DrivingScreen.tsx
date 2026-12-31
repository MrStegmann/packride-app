import { type ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from "react";
import MapLibreGL from "@maplibre/maplibre-react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  computeCumulativeDistances,
  haversineDistanceMeters,
  slicePolylineFromPoint,
  type LatLng,
} from "@packride/geo-core";
import { TELEMETRY_DEFAULTS, type RoutePoint } from "@packride/shared-types";
import { PlaceSearchBar } from "../../route-planning/components/PlaceSearchBar.tsx";
import { getCurrentGpsPoint } from "../../route-planning/services/current-location.ts";
import { OPENFREEMAP_STYLE_URL } from "../../route-planning/services/offline-corridor.ts";
import type { RouteProxyClient } from "../../route-planning/services/route-proxy-client.ts";
import type {
  RenderedTelemetryLayers,
  TelemetryFeatureCollection,
  TelemetryMapController,
} from "../services/telemetry-map-controller.ts";
import type { DrivingStore } from "../store/use-driving-store.ts";
import { GpsPermissionBanner } from "./GpsPermissionBanner.tsx";
import { LaggingPill } from "./LaggingPill.tsx";
import { SpeedLimitBadge } from "./SpeedLimitBadge.tsx";
import type { StoreApi, UseBoundStore } from "zustand";

export interface DrivingScreenProps {
  routePolyline: readonly LatLng[];
  controller: TelemetryMapController;
  useDrivingStore: UseBoundStore<StoreApi<DrivingStore>>;
  onBackToLobby: () => void;
  onEndTrip?: () => void;
  isLeader?: boolean;
  isRerouting?: boolean;
  proxyClient?: RouteProxyClient;
  biasCoords?: { lat: number; lng: number } | null;
  onChangeDestination?: (point: RoutePoint) => void;
  onAddWaypoint?: (point: RoutePoint) => void;
}

const EMPTY_GEOJSON: TelemetryFeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

const DEFAULT_CENTER: [number, number] = [-4.4214, 36.7213];
const CENTERED_TOLERANCE_M = 80;
const ROUTE_TRIM_MIN_MOVE_M = 5;
const FOLLOW_CAMERA_PADDING = {
  paddingTop: 220,
  paddingBottom: 0,
  paddingLeft: 0,
  paddingRight: 0,
};
const MOTO_MARKER_IMAGE_NAME = "moto-marker";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const MOTO_MARKER_ASSET = require("../../../../assets/moto-marker.png") as number;

function computeAutoZoomForSpeed(speedKmh: number): number {
  if (speedKmh > 100) return 14.2;
  if (speedKmh > 70) return 15.0;
  if (speedKmh > 40) return 16.0;
  return 16.8;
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

function distanceBetweenCoordsM(
  a: readonly [number, number],
  b: readonly [number, number],
): number {
  const latMidRad = (((a[1] + b[1]) / 2) * Math.PI) / 180;
  const dLatM = (b[1] - a[1]) * 111_320;
  const dLngM = (b[0] - a[0]) * 111_320 * Math.cos(latMidRad);
  return Math.hypot(dLatM, dLngM);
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
  return latDiff > 1e-6 || lngDiff > 1e-6 || zoomDiff >= 0.05 || headingDiff >= 2;
}

/**
 * Live 3D driving view (`P-06`) decoupled from high-frequency React re-renders (`CONST-ARCH-002`).
 * - Heading-up 3D camera (`pitch = 50°`) with self positioned in the lower third (`paddingTop`).
 * - Automatic zoom adjusted by speed.
 * - Manual pan/rotate switches `cameraMode` to `"free"` (auto-return after 10 s only while moving).
 * - Recenter button is always visible and reflects whether the camera is following GPS or free.
 * - Three ordered ShapeSources/SymbolLayers: peers (bottom, configurable opacity) -> leader (mid, halo) -> self (top, 100%).
 * - "Volver al Lobby" never stops `LocationService` or `TelemetryChannel`.
 */
export function DrivingScreen({
  routePolyline,
  controller,
  useDrivingStore,
  onBackToLobby,
  onEndTrip,
  isLeader = false,
  isRerouting = false,
  proxyClient,
  biasCoords = null,
  onChangeDestination,
  onAddWaypoint,
}: DrivingScreenProps) {
  const [selectedPlace, setSelectedPlace] = useState<RoutePoint | null>(null);
  const [isMapReady, setIsMapReady] = useState(false);
  const [isPointerCentered, setIsPointerCentered] = useState(true);
  const [selfPosition, setSelfPosition] = useState<LatLng | null>(null);
  const [cameraTarget, setCameraTarget] = useState<{
    centerCoordinate: [number, number];
    heading: number;
    zoomLevel: number;
    pitch: number;
    seq: number;
  } | null>(null);
  const cameraRef = useRef<ComponentRef<typeof MapLibreGL.Camera>>(null);
  const selfSourceRef = useRef<ComponentRef<typeof MapLibreGL.ShapeSource>>(null);
  const leaderSourceRef = useRef<ComponentRef<typeof MapLibreGL.ShapeSource>>(null);
  const peersSourceRef = useRef<ComponentRef<typeof MapLibreGL.ShapeSource>>(null);
  const recenterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMapReadyRef = useRef(false);
  const cameraSeqRef = useRef(0);
  const latestSelfFeatureRef = useRef<TelemetryFeatureCollection["features"][number] | null>(null);
  const lastRegionCenterRef = useRef<[number, number] | null>(null);
  const deviceCoordRef = useRef<[number, number] | null>(null);
  const lastTrimmedPosRef = useRef<LatLng | null>(null);
  const hasCenteredOnDeviceRef = useRef(false);
  const lastCameraTargetRef = useRef<{
    lat: number;
    lng: number;
    heading: number;
    zoom: number;
  } | null>(null);

  // Low-frequency HUD state from Zustand
  const cameraMode = useDrivingStore((s) => s.cameraMode);
  const isDriving = useDrivingStore((s) => s.isDriving);
  const currentSpeedKmh = useDrivingStore((s) => s.currentSpeedKmh);
  const speedLimitKmh = useDrivingStore((s) => s.speedLimitKmh);
  const isSpeeding = useDrivingStore((s) => s.isSpeeding);
  const laggingAlert = useDrivingStore((s) => s.laggingAlert);
  const gpsPermissionStatus = useDrivingStore((s) => s.gpsPermissionStatus);
  const isChannelConnected = useDrivingStore((s) => s.isChannelConnected);
  const setCameraMode = useDrivingStore((s) => s.setCameraMode);

  const cumulativeRouteDistances = useMemo(
    () => computeCumulativeDistances(routePolyline),
    [routePolyline],
  );

  const routeGeoJson = useMemo(() => {
    const basePoints =
      selfPosition && routePolyline.length >= 2
        ? slicePolylineFromPoint(
            selfPosition,
            routePolyline,
            cumulativeRouteDistances,
          ).remainingPoints
        : routePolyline;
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

  const clearRecenterTimer = useCallback(() => {
    if (recenterTimerRef.current) {
      clearTimeout(recenterTimerRef.current);
      recenterTimerRef.current = null;
    }
  }, []);

  const applyCameraTarget = useCallback(
    (target: { lat: number; lng: number; heading: number; zoom: number }, force = false) => {
      const targetChanged = hasCameraTargetChanged(lastCameraTargetRef.current, target);
      if (!force && !targetChanged) {
        return;
      }
      if (!isMapReadyRef.current) {
        return;
      }
      lastCameraTargetRef.current = target;
      const nextStop = {
        centerCoordinate: [target.lng, target.lat] as [number, number],
        heading: target.heading,
        pitch: TELEMETRY_DEFAULTS.cameraPitchDeg,
        zoomLevel: target.zoom,
      };
      if (force && !targetChanged) {
        cameraRef.current?.setCamera({
          ...nextStop,
          padding: FOLLOW_CAMERA_PADDING,
          animationDuration: 200,
          animationMode: "easeTo",
        });
        return;
      }
      cameraSeqRef.current += 1;
      setCameraTarget({ ...nextStop, seq: cameraSeqRef.current });
    },
    [],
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
    setCameraMode("follow");

    if (useDrivingStore.getState().gpsPermissionStatus === "denied") {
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
  }, [applyCameraTarget, clearRecenterTimer, moveCameraToSelf, routePolyline, setCameraMode, useDrivingStore]);

  const scheduleAutoRecenter = useCallback(() => {
    clearRecenterTimer();
    const state = useDrivingStore.getState();
    if (!state.isDriving || state.gpsPermissionStatus === "denied") {
      return;
    }
    recenterTimerRef.current = setTimeout(() => {
      recenterTimerRef.current = null;
      const latestState = useDrivingStore.getState();
      if (
        latestState.cameraMode === "free" &&
        latestState.isDriving &&
        latestState.gpsPermissionStatus !== "denied"
      ) {
        recenterCamera();
      }
    }, TELEMETRY_DEFAULTS.cameraRecenterTimeoutMs);
  }, [clearRecenterTimer, recenterCamera, useDrivingStore]);

  const handleManualInteraction = useCallback(() => {
    if (useDrivingStore.getState().gpsPermissionStatus === "denied") {
      return;
    }
    lastCameraTargetRef.current = null;
    setCameraMode("free");
    scheduleAutoRecenter();
  }, [scheduleAutoRecenter, setCameraMode, useDrivingStore]);

  useEffect(() => {
    if (cameraMode === "free" && isDriving && gpsPermissionStatus !== "denied") {
      scheduleAutoRecenter();
      return;
    }
    clearRecenterTimer();
  }, [cameraMode, isDriving, gpsPermissionStatus, scheduleAutoRecenter, clearRecenterTimer]);

  useEffect(() => {
    return () => {
      clearRecenterTimer();
    };
  }, [clearRecenterTimer]);

  // Immediately center on the device GPS position when entering driving mode
  // before the telemetry watcher emits its first frame (e.g. after app restart).
  useEffect(() => {
    let active = true;
    void getCurrentGpsPoint()
      .then((point) => {
        if (!active) {
          return;
        }
        const coord: [number, number] = [point.lng, point.lat];
        deviceCoordRef.current = coord;
        if (!lastTrimmedPosRef.current) {
          const initialPos = { lat: point.lat, lng: point.lng };
          lastTrimmedPosRef.current = initialPos;
          setSelfPosition(initialPos);
        }
        const state = useDrivingStore.getState();
        if (
          isMapReadyRef.current &&
          !latestSelfFeatureRef.current &&
          !hasCenteredOnDeviceRef.current &&
          state.cameraMode === "follow" &&
          state.gpsPermissionStatus !== "denied"
        ) {
          hasCenteredOnDeviceRef.current = true;
          applyCameraTarget(
            {
              lat: coord[1],
              lng: coord[0],
              heading: 0,
              zoom: 16,
            },
            true,
          );
        }
      })
      .catch(() => {
        // Ignore transient lookup failures; telemetry watcher will keep trying.
      });
    return () => {
      active = false;
    };
  }, [applyCameraTarget, useDrivingStore]);

  // Once the native map finishes loading, immediately center on the latest GPS position
  // if we are in follow mode (avoids dropping the initial camera update before map mount).
  useEffect(() => {
    if (!isMapReady) {
      return;
    }
    const state = useDrivingStore.getState();
    if (state.cameraMode !== "follow" || state.gpsPermissionStatus === "denied") {
      return;
    }
    const selfFeature = latestSelfFeatureRef.current;
    if (selfFeature) {
      moveCameraToSelf(selfFeature, true);
      return;
    }
    const deviceCoord = deviceCoordRef.current;
    if (deviceCoord && !hasCenteredOnDeviceRef.current) {
      hasCenteredOnDeviceRef.current = true;
      applyCameraTarget(
        {
          lat: deviceCoord[1],
          lng: deviceCoord[0],
          heading: 0,
          zoom: 16,
        },
        true,
      );
    }
  }, [applyCameraTarget, isMapReady, moveCameraToSelf, useDrivingStore]);

  // Imperatively push GeoJSON FeatureCollections directly to MapLibre ShapeSources
  // without triggering React re-renders per GPS frame.
  useEffect(() => {
    const applyLayers = (layers: RenderedTelemetryLayers) => {
      selfSourceRef.current?.setNativeProps?.({ shape: layers.self });
      leaderSourceRef.current?.setNativeProps?.({ shape: layers.leader });
      peersSourceRef.current?.setNativeProps?.({ shape: layers.peers });

      const selfFeature = layers.self.features[0] ?? null;
      latestSelfFeatureRef.current = selfFeature;
      if (selfFeature) {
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
      const regionCenter = lastRegionCenterRef.current;
      if (selfFeature && regionCenter) {
        const centered =
          distanceBetweenCoordsM(regionCenter, selfFeature.geometry.coordinates) <=
          CENTERED_TOLERANCE_M;
        setIsPointerCentered((prev) => (prev === centered ? prev : centered));
      }
      const state = useDrivingStore.getState();
      if (
        selfFeature &&
        state.cameraMode === "follow" &&
        state.gpsPermissionStatus !== "denied"
      ) {
        moveCameraToSelf(selfFeature);
      }
    };

    // Initial push + periodic tick for smooth self interpolation, Dead Reckoning, and reconnect easing.
    applyLayers(controller.tick());
    const interval = setInterval(() => {
      applyLayers(controller.tick());
    }, 250);

    return () => {
      clearInterval(interval);
    };
  }, [controller, moveCameraToSelf, useDrivingStore]);

  const isPlanningFallback = gpsPermissionStatus === "denied";
  const isCentered = !isPlanningFallback && cameraMode === "follow" && isPointerCentered;

  return (
    <View style={styles.container}>
      <MapLibreGL.MapView
        style={styles.map}
        mapStyle={OPENFREEMAP_STYLE_URL}
        logoEnabled={false}
        attributionEnabled={false}
        compassEnabled
        onDidFinishLoadingMap={() => {
          isMapReadyRef.current = true;
          setIsMapReady(true);
        }}
        onRegionWillChange={(feature) => {
          if (isGenuineUserGesture(feature?.properties)) {
            handleManualInteraction();
          }
        }}
        onRegionIsChanging={(feature) => {
          if (isGenuineUserGesture(feature?.properties)) {
            handleManualInteraction();
          }
        }}
        onRegionDidChange={(feature) => {
          const coords = feature?.geometry?.coordinates;
          if (Array.isArray(coords) && coords.length >= 2) {
            const center: [number, number] = [coords[0]!, coords[1]!];
            lastRegionCenterRef.current = center;
            const selfFeature = latestSelfFeatureRef.current;
            if (selfFeature) {
              const centered =
                distanceBetweenCoordsM(center, selfFeature.geometry.coordinates) <=
                CENTERED_TOLERANCE_M;
              setIsPointerCentered((prev) => (prev === centered ? prev : centered));
            }
          }
          if (isGenuineUserGesture(feature?.properties)) {
            handleManualInteraction();
          }
        }}
      >
        <MapLibreGL.Camera
          ref={cameraRef}
          defaultSettings={{
            centerCoordinate:
              routePolyline[0] ? [routePolyline[0].lng, routePolyline[0].lat] : DEFAULT_CENTER,
            zoomLevel: isPlanningFallback ? 12 : 16,
            pitch: isPlanningFallback ? 0 : TELEMETRY_DEFAULTS.cameraPitchDeg,
          }}
          {...(cameraTarget
            ? {
                centerCoordinate: cameraTarget.centerCoordinate,
                heading: cameraTarget.heading,
                pitch: cameraTarget.pitch,
                zoomLevel: cameraTarget.zoomLevel,
                padding: FOLLOW_CAMERA_PADDING,
                animationDuration: 200,
                animationMode: "easeTo" as const,
              }
            : {})}
        />

        <MapLibreGL.Images
          images={{
            [MOTO_MARKER_IMAGE_NAME]: {
              source: MOTO_MARKER_ASSET,
              sdf: true,
            },
          }}
        />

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
              textAllowOverlap: true,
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

      {/* Top HUD */}
      <View style={styles.topOverlay} pointerEvents="box-none">
        <View style={styles.topRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Volver al Lobby"
            style={styles.backButton}
            onPress={onBackToLobby}
          >
            <Text style={styles.backButtonText}>← Lobby</Text>
          </Pressable>

          {proxyClient && isLeader ? (
            <View style={styles.searchWrapper}>
              <PlaceSearchBar
                proxyClient={proxyClient}
                placeholder="Buscar destino o parada..."
                biasCoords={biasCoords}
                onSelectPlace={(point) => {
                  setSelectedPlace(point);
                }}
              />
            </View>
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
        {laggingAlert && <LaggingPill alert={laggingAlert} />}
      </View>

      {/* Bottom HUD */}
      <View style={styles.bottomOverlay} pointerEvents="box-none">
        {selectedPlace && isLeader ? (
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
              <Pressable
                style={styles.dismissCardBtn}
                onPress={() => setSelectedPlace(null)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Cerrar lugar"
              >
                <Text style={styles.dismissCardText}>✕</Text>
              </Pressable>
            </View>

            <View style={styles.placeActionsRow}>
              {onChangeDestination ? (
                <Pressable
                  style={styles.changeDestBtn}
                  onPress={() => {
                    onChangeDestination(selectedPlace);
                    setSelectedPlace(null);
                  }}
                  accessibilityRole="button"
                >
                  <Text style={styles.changeDestBtnText}>Cambiar destino</Text>
                </Pressable>
              ) : null}
              {onAddWaypoint ? (
                <Pressable
                  style={styles.addStopBtn}
                  onPress={() => {
                    onAddWaypoint(selectedPlace);
                    setSelectedPlace(null);
                  }}
                  accessibilityRole="button"
                >
                  <Text style={styles.addStopBtnText}>Añadir parada</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}

        <View style={styles.bottomHudRow} pointerEvents="box-none">
          <SpeedLimitBadge
            currentSpeedKmh={currentSpeedKmh}
            speedLimitKmh={speedLimitKmh}
            isSpeeding={isSpeeding}
          />

          <View style={styles.bottomActions}>
            <Pressable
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
              <View
                style={[
                  styles.recenterDot,
                  isPlanningFallback
                    ? styles.recenterDotDisabled
                    : isCentered
                      ? styles.recenterDotFollowing
                      : styles.recenterDotFree,
                ]}
              />
              <Text
                style={[
                  styles.recenterButtonText,
                  isPlanningFallback
                    ? styles.recenterButtonTextDisabled
                    : isCentered
                      ? styles.recenterButtonTextFollowing
                      : styles.recenterButtonTextFree,
                ]}
              >
                {isPlanningFallback
                  ? "Sin GPS"
                  : isCentered
                    ? "Centrado"
                    : "Recentrar"}
              </Text>
            </Pressable>
            {isLeader && onEndTrip ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Detener ruta actual"
                style={styles.stopTripButton}
                onPress={onEndTrip}
              >
                <Text style={styles.stopTripButtonText}>✕</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>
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
  },
  topRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  searchWrapper: {
    flex: 1,
  },
  spacer: {
    flex: 1,
  },
  topRightActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  stopTripButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#dc2626",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000000",
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 6,
  },
  stopTripButtonText: {
    color: "#FFFFFF",
    fontSize: 18,
    fontWeight: "700",
    lineHeight: 20,
  },
  backButton: {
    backgroundColor: "rgba(15, 23, 42, 0.88)",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "rgba(148, 163, 184, 0.35)",
  },
  backButtonText: {
    color: "#F8FAFC",
    fontSize: 13,
    fontWeight: "700",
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
    bottom: 28,
    left: 16,
    right: 16,
    gap: 10,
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
  bottomActions: {
    alignItems: "flex-end",
    gap: 8,
  },
  recenterButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    shadowColor: "#000000",
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 6,
  },
  recenterButtonFollowing: {
    backgroundColor: "rgba(15, 23, 42, 0.9)",
    borderColor: "#38BDF8",
  },
  recenterButtonFree: {
    backgroundColor: "#2563EB",
    borderColor: "#93C5FD",
  },
  recenterButtonDisabled: {
    backgroundColor: "rgba(30, 41, 59, 0.78)",
    borderColor: "rgba(148, 163, 184, 0.35)",
  },
  recenterDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  recenterDotFollowing: {
    backgroundColor: "#38BDF8",
  },
  recenterDotFree: {
    backgroundColor: "#FFFFFF",
  },
  recenterDotDisabled: {
    backgroundColor: "#94A3B8",
  },
  recenterButtonText: {
    fontSize: 13,
    fontWeight: "700",
  },
  recenterButtonTextFollowing: {
    color: "#E0F2FE",
  },
  recenterButtonTextFree: {
    color: "#FFFFFF",
  },
  recenterButtonTextDisabled: {
    color: "#94A3B8",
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
