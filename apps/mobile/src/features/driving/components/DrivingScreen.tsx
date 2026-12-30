import { type ComponentRef, useCallback, useEffect, useMemo, useRef } from "react";
import MapLibreGL from "@maplibre/maplibre-react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { LatLng } from "@packride/geo-core";
import { TELEMETRY_DEFAULTS } from "@packride/shared-types";
import { OPENFREEMAP_STYLE_URL } from "../../route-planning/services/offline-corridor.ts";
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
}

const EMPTY_GEOJSON: TelemetryFeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

const DEFAULT_CENTER: [number, number] = [-4.4214, 36.7213];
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
 * Live 3D driving view (`P-06`) decoupled from high-frequency React re-renders (`CONST-ARCH-002`).
 * - Heading-up 3D camera (`pitch = 50°`) with self positioned in the lower third (`paddingTop`).
 * - Automatic zoom adjusted by speed.
 * - Manual pan/rotate switches `cameraMode` to `"free"`, showing "Recentrar" with 10 s auto-return.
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
}: DrivingScreenProps) {
  const cameraRef = useRef<ComponentRef<typeof MapLibreGL.Camera>>(null);
  const selfSourceRef = useRef<ComponentRef<typeof MapLibreGL.ShapeSource>>(null);
  const leaderSourceRef = useRef<ComponentRef<typeof MapLibreGL.ShapeSource>>(null);
  const peersSourceRef = useRef<ComponentRef<typeof MapLibreGL.ShapeSource>>(null);
  const recenterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Low-frequency HUD state from Zustand
  const cameraMode = useDrivingStore((s) => s.cameraMode);
  const currentSpeedKmh = useDrivingStore((s) => s.currentSpeedKmh);
  const speedLimitKmh = useDrivingStore((s) => s.speedLimitKmh);
  const isSpeeding = useDrivingStore((s) => s.isSpeeding);
  const laggingAlert = useDrivingStore((s) => s.laggingAlert);
  const gpsPermissionStatus = useDrivingStore((s) => s.gpsPermissionStatus);
  const isChannelConnected = useDrivingStore((s) => s.isChannelConnected);
  const setCameraMode = useDrivingStore((s) => s.setCameraMode);

  const routeGeoJson = useMemo(() => {
    const coords = routePolyline.map((p) => [p.lng, p.lat]);
    return {
      type: "Feature" as const,
      geometry: {
        type: "LineString" as const,
        coordinates: coords.length >= 2 ? coords : [DEFAULT_CENTER, DEFAULT_CENTER],
      },
      properties: {},
    };
  }, [routePolyline]);

  const clearRecenterTimer = useCallback(() => {
    if (recenterTimerRef.current) {
      clearTimeout(recenterTimerRef.current);
      recenterTimerRef.current = null;
    }
  }, []);

  const recenterCamera = useCallback(() => {
    clearRecenterTimer();
    setCameraMode("follow");
  }, [clearRecenterTimer, setCameraMode]);

  const handleManualInteraction = useCallback(() => {
    if (useDrivingStore.getState().gpsPermissionStatus === "denied") {
      return;
    }
    setCameraMode("free");
    clearRecenterTimer();
    recenterTimerRef.current = setTimeout(() => {
      setCameraMode("follow");
      recenterTimerRef.current = null;
    }, TELEMETRY_DEFAULTS.cameraRecenterTimeoutMs);
  }, [clearRecenterTimer, setCameraMode, useDrivingStore]);

  useEffect(() => {
    return () => {
      clearRecenterTimer();
    };
  }, [clearRecenterTimer]);

  // Imperatively push GeoJSON FeatureCollections directly to MapLibre ShapeSources
  // without triggering React re-renders per GPS frame.
  useEffect(() => {
    const applyLayers = (layers: RenderedTelemetryLayers) => {
      selfSourceRef.current?.setNativeProps?.({ shape: layers.self });
      leaderSourceRef.current?.setNativeProps?.({ shape: layers.leader });
      peersSourceRef.current?.setNativeProps?.({ shape: layers.peers });

      const selfFeature = layers.self.features[0];
      const state = useDrivingStore.getState();
      if (
        selfFeature &&
        state.cameraMode === "follow" &&
        state.gpsPermissionStatus !== "denied"
      ) {
        const [lng, lat] = selfFeature.geometry.coordinates;
        cameraRef.current?.setCamera({
          centerCoordinate: [lng, lat],
          heading: selfFeature.properties.headingDeg,
          pitch: TELEMETRY_DEFAULTS.cameraPitchDeg,
          zoomLevel: computeAutoZoomForSpeed(state.currentSpeedKmh),
          padding: { paddingTop: 220, paddingBottom: 0, paddingLeft: 0, paddingRight: 0 },
          animationDuration: 350,
          animationMode: "easeTo",
        });
      }
    };

    // Initial push + periodic tick for Dead Reckoning (15 s -> 120 s) and reconnect easing.
    applyLayers(controller.tick());
    const interval = setInterval(() => {
      applyLayers(controller.tick());
    }, 500);

    return () => {
      clearInterval(interval);
    };
  }, [controller, useDrivingStore]);

  const isPlanningFallback = gpsPermissionStatus === "denied";

  return (
    <View style={styles.container}>
      <MapLibreGL.MapView
        style={styles.map}
        mapStyle={OPENFREEMAP_STYLE_URL}
        logoEnabled={false}
        attributionEnabled={false}
        compassEnabled
        onRegionWillChange={(feature) => {
          if (feature?.properties?.isUserInteraction) {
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
              circleTranslate: ["get", "translate"],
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
              iconTranslate: ["get", "translate"],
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
              textSize: 11,
              textOffset: [0, 1.5],
              textColor: "#F8FAFC",
              textHaloColor: "rgba(15, 23, 42, 0.85)",
              textHaloWidth: 1.5,
              textAllowOverlap: true,
              textTranslate: ["get", "translate"],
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
              circleTranslate: ["get", "translate"],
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
              iconTranslate: ["get", "translate"],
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
              textSize: 12,
              textOffset: [0, 1.7],
              textColor: "#FEF08A",
              textHaloColor: "rgba(15, 23, 42, 0.9)",
              textHaloWidth: 1.5,
              textAllowOverlap: true,
              textTranslate: ["get", "translate"],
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

          <View
            style={[
              styles.connectionDot,
              isChannelConnected ? styles.connectionOnline : styles.connectionOffline,
            ]}
          />
        </View>

        {isPlanningFallback && <GpsPermissionBanner />}
        {laggingAlert && <LaggingPill alert={laggingAlert} />}
      </View>

      {/* Bottom HUD */}
      <View style={styles.bottomOverlay} pointerEvents="box-none">
        <SpeedLimitBadge
          currentSpeedKmh={currentSpeedKmh}
          speedLimitKmh={speedLimitKmh}
          isSpeeding={isSpeeding}
        />

        <View style={styles.bottomActions}>
          {cameraMode === "free" && !isPlanningFallback && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Recentrar"
              style={styles.recenterButton}
              onPress={recenterCamera}
            >
              <Text style={styles.recenterButtonText}>Recentrar</Text>
            </Pressable>
          )}

          {isLeader && onEndTrip && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Finalizar viaje"
              style={styles.endTripButton}
              onPress={onEndTrip}
            >
              <Text style={styles.endTripText}>Finalizar</Text>
            </Pressable>
          )}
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
    left: 16,
    right: 16,
    gap: 10,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  backButton: {
    backgroundColor: "rgba(15, 23, 42, 0.88)",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 8,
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
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
  },
  bottomActions: {
    alignItems: "flex-end",
    gap: 8,
  },
  recenterButton: {
    backgroundColor: "#2563EB",
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "#93C5FD",
  },
  recenterButtonText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
  },
  endTripButton: {
    backgroundColor: "rgba(185, 28, 28, 0.9)",
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  endTripText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700",
  },
});
