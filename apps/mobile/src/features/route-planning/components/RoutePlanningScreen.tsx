import { useEffect, useMemo, useRef, useState } from "react";
import MapLibreGL from "@maplibre/maplibre-react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { decodePolyline6 } from "@packride/geo-core";
import type { RoutePoint } from "@packride/shared-types";
import { getSupabaseClient } from "../../auth/services/supabase-client.ts";
import { OPENFREEMAP_STYLE_URL } from "../services/offline-corridor.ts";
import type { RouteProxyClient } from "../services/route-proxy-client.ts";
import type { RouteStoreHook } from "../store/use-route-store.ts";
import { LongPressContextMenu } from "./LongPressContextMenu.tsx";
import { PlaceSearchBar } from "./PlaceSearchBar.tsx";
import { RouteOptionsPanel } from "./RouteOptionsPanel.tsx";

export interface RoutePlanningScreenProps {
  groupId: string;
  currentUserId: string | null;
  isLeader: boolean;
  useRouteStore: RouteStoreHook;
  proxyClient: RouteProxyClient;
  onBack(): void;
}

const DEFAULT_CENTER: [number, number] = [-4.4214, 36.7213]; // Málaga

function getFallbackStyleUrl(): string | null {
  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
  if (!supabaseUrl) {
    return null;
  }
  return `${supabaseUrl.replace(/\/$/, "")}/functions/v1/map-tile-proxy/style`;
}

function applyAuthorizationHeader(token: string | undefined): void {
  if (token) {
    MapLibreGL.addCustomHeader("Authorization", `Bearer ${token}`);
  } else {
    MapLibreGL.removeCustomHeader("Authorization");
  }
}

export function RoutePlanningScreen({
  groupId,
  currentUserId,
  isLeader,
  useRouteStore,
  proxyClient,
  onBack,
}: RoutePlanningScreenProps) {
  const [styleURL, setStyleURL] = useState(OPENFREEMAP_STYLE_URL);
  const [usingFallbackStyle, setUsingFallbackStyle] = useState(false);
  const [menuPoint, setMenuPoint] = useState<RoutePoint | null>(null);
  const fallbackAttemptedRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const status = useRouteStore((s) => s.status);
  const options = useRouteStore((s) => s.options);
  const origin = useRouteStore((s) => s.origin);
  const destination = useRouteStore((s) => s.destination);
  const waypoints = useRouteStore((s) => s.waypoints);
  const polyline = useRouteStore((s) => s.polyline);
  const distanceM = useRouteStore((s) => s.distanceM);
  const etaSec = useRouteStore((s) => s.etaSec);
  const provider = useRouteStore((s) => s.provider);
  const degraded = useRouteStore((s) => s.degraded);
  const unappliedExclusions = useRouteStore((s) => s.unappliedExclusions);
  const isCalculating = useRouteStore((s) => s.isCalculating);
  const isStarting = useRouteStore((s) => s.isStarting);
  const errorMessage = useRouteStore((s) => s.errorMessage);

  const canEdit = isLeader && status === "planning";

  useEffect(() => {
    const store = useRouteStore.getState();
    store.setContext(groupId, currentUserId);
    void store.loadActiveRoute(groupId);
    const unsubscribe = store.subscribeToGroupRoute(groupId);
    return () => {
      unsubscribe();
    };
  }, [groupId, currentUserId, useRouteStore]);

  // Inject/refresh JWT header ONLY while fallback `map-tile-proxy` style is active.
  useEffect(() => {
    if (!usingFallbackStyle) {
      MapLibreGL.removeCustomHeader("Authorization");
      return;
    }

    const client = getSupabaseClient();
    const { data: authSub } = client.auth.onAuthStateChange((_event, session) => {
      applyAuthorizationHeader(session?.access_token);
    });

    return () => {
      authSub.subscription.unsubscribe();
      MapLibreGL.removeCustomHeader("Authorization");
    };
  }, [usingFallbackStyle]);

  const routeGeoJson = useMemo(() => {
    if (!polyline) {
      return null;
    }
    const coords = decodePolyline6(polyline).map((pt) => [pt.lng, pt.lat]);
    if (coords.length < 2) {
      return null;
    }
    return {
      type: "Feature" as const,
      properties: {},
      geometry: {
        type: "LineString" as const,
        coordinates: coords,
      },
    };
  }, [polyline]);

  const handleMapLoadError = () => {
    if (fallbackAttemptedRef.current) {
      return;
    }
    const fallbackUrl = getFallbackStyleUrl();
    if (!fallbackUrl) {
      return;
    }
    fallbackAttemptedRef.current = true;

    void (async () => {
      const client = getSupabaseClient();
      try {
        const { data } = await client.auth.getSession();
        if (!isMountedRef.current) {
          return;
        }
        applyAuthorizationHeader(data.session?.access_token);
      } catch {
        if (!isMountedRef.current) {
          return;
        }
        MapLibreGL.removeCustomHeader("Authorization");
      }
      setUsingFallbackStyle(true);
      setStyleURL(fallbackUrl);
    })();
  };

  const handleMapLongPress = (feature: GeoJSON.Feature) => {
    if (!canEdit || feature.geometry.type !== "Point") {
      return;
    }
    const [lng, lat] = feature.geometry.coordinates;
    if (typeof lat !== "number" || typeof lng !== "number") {
      return;
    }
    setMenuPoint({
      lat,
      lng,
      label: `Punto (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
    });
  };

  const triggerRecalculate = () => {
    const state = useRouteStore.getState();
    if (state.origin && state.destination) {
      void state.recalculateRoute();
    }
  };

  const centerCoord: [number, number] = origin
    ? [origin.lng, origin.lat]
    : destination
      ? [destination.lng, destination.lat]
      : DEFAULT_CENTER;

  return (
    <View style={styles.root}>
      <MapLibreGL.MapView
        style={styles.map}
        mapStyle={styleURL}
        onDidFailLoadingMap={handleMapLoadError}
        onLongPress={handleMapLongPress}
      >
        <MapLibreGL.Camera
          zoomLevel={origin || destination ? 11 : 9}
          centerCoordinate={centerCoord}
          animationMode="flyTo"
          animationDuration={400}
        />

        {routeGeoJson ? (
          <MapLibreGL.ShapeSource id="route-source" shape={routeGeoJson}>
            <MapLibreGL.LineLayer
              id="route-line"
              style={{
                lineColor: degraded ? "#d97706" : "#2563eb",
                lineWidth: 5,
                lineCap: "round",
                lineJoin: "round",
              }}
            />
          </MapLibreGL.ShapeSource>
        ) : null}

        {origin ? (
          <MapLibreGL.PointAnnotation
            id="route-origin"
            coordinate={[origin.lng, origin.lat]}
          >
            <View style={[styles.pin, styles.originPin]} />
          </MapLibreGL.PointAnnotation>
        ) : null}

        {destination ? (
          <MapLibreGL.PointAnnotation
            id="route-destination"
            coordinate={[destination.lng, destination.lat]}
          >
            <View style={[styles.pin, styles.destinationPin]} />
          </MapLibreGL.PointAnnotation>
        ) : null}

        {waypoints.map((wp) => (
          <MapLibreGL.PointAnnotation
            key={wp.id}
            id={`route-wp-${wp.id}`}
            coordinate={[wp.lng, wp.lat]}
          >
            <View style={[styles.pin, styles.waypointPin]} />
          </MapLibreGL.PointAnnotation>
        ))}
      </MapLibreGL.MapView>

      <View style={styles.topOverlay}>
        <Pressable
          style={styles.backBtn}
          onPress={onBack}
          accessibilityRole="button"
        >
          <Text style={styles.backBtnText}>← Lobby</Text>
        </Pressable>

        <View style={styles.searchWrapper}>
          <PlaceSearchBar
            proxyClient={proxyClient}
            disabled={!canEdit}
            biasCoords={origin ? { lat: origin.lat, lng: origin.lng } : null}
            onSelectPlace={(point) => {
              useRouteStore.getState().setDestination(point);
              triggerRecalculate();
            }}
          />
        </View>
      </View>

      <View style={styles.bottomOverlay}>
        <RouteOptionsPanel
          canEdit={canEdit}
          status={status}
          options={options}
          waypoints={waypoints}
          distanceM={distanceM}
          etaSec={etaSec}
          provider={provider}
          degraded={degraded}
          unappliedExclusions={unappliedExclusions}
          isCalculating={isCalculating}
          isStarting={isStarting}
          errorMessage={errorMessage}
          onToggleExclusion={(key) => {
            useRouteStore.getState().toggleExclusion(key);
            triggerRecalculate();
          }}
          onMoveWaypoint={(from, to) => {
            useRouteStore.getState().moveWaypoint(from, to);
            triggerRecalculate();
          }}
          onRemoveWaypoint={(id) => {
            useRouteStore.getState().removeWaypoint(id);
            triggerRecalculate();
          }}
          onStartTrip={() => {
            void useRouteStore.getState().startTrip();
          }}
        />
      </View>

      <LongPressContextMenu
        visible={Boolean(menuPoint)}
        point={menuPoint}
        onSetOrigin={(pt) => {
          useRouteStore.getState().setOrigin(pt);
          triggerRecalculate();
        }}
        onSetDestination={(pt) => {
          useRouteStore.getState().setDestination(pt);
          triggerRecalculate();
        }}
        onAddWaypoint={(pt) => {
          useRouteStore.getState().addWaypoint(pt);
          triggerRecalculate();
        }}
        onClose={() => setMenuPoint(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: "#e5e7eb",
  },
  map: {
    flex: 1,
  },
  topOverlay: {
    position: "absolute",
    top: 48,
    left: 12,
    right: 12,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  backBtn: {
    backgroundColor: "#111827",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  backBtnText: {
    color: "#ffffff",
    fontWeight: "600",
    fontSize: 13,
  },
  searchWrapper: {
    flex: 1,
  },
  bottomOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
  },
  pin: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: "#ffffff",
  },
  originPin: {
    backgroundColor: "#16a34a",
  },
  destinationPin: {
    backgroundColor: "#dc2626",
  },
  waypointPin: {
    backgroundColor: "#2563eb",
  },
});
