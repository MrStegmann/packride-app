import { type ComponentRef, useEffect, useMemo, useRef, useState } from "react";
import MapLibreGL from "@maplibre/maplibre-react-native";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { decodePolyline6, haversineDistanceMeters } from "@packride/geo-core";
import {
  MARKER_COLOR_PALETTE,
  type RoutePoint,
  type RouteWaypointDTO,
} from "@packride/shared-types";
import { getSupabaseClient } from "../../auth/services/supabase-client.ts";
import {
  CurrentLocationError,
  getCurrentGpsPoint,
  subscribeToGpsLocation,
} from "../services/current-location.ts";
import { OPENFREEMAP_STYLE_URL } from "../services/offline-corridor.ts";
import type { RouteProxyClient } from "../services/route-proxy-client.ts";
import type { RouteStoreHook } from "../store/use-route-store.ts";
import { LongPressContextMenu } from "./LongPressContextMenu.tsx";
import { PlaceSearchBar } from "./PlaceSearchBar.tsx";
import { RouteOptionsPanel } from "./RouteOptionsPanel.tsx";

export interface RoutePlanningScreenProps {
  groupId: string;
  currentUserId: string | null;
  userMarkerColor?: string | null;
  isLeader: boolean;
  useRouteStore: RouteStoreHook;
  proxyClient: RouteProxyClient;
  onBack(): void;
  onTripStarted?(routeId: string | null): void;
  onEndTrip?(): void;
}

const DEFAULT_CENTER: [number, number] = [-4.4214, 36.7213]; // Málaga
const DRAG_MOVE_THRESHOLD_PX = 12;
const DRAG_MOVE_THRESHOLD_M = 15;
const LONG_PRESS_WAYPOINT_RADIUS_PX = 28;
const LONG_PRESS_WAYPOINT_RADIUS_M = 35;

interface ActiveWaypointDrag {
  id: string;
  startLat: number;
  startLng: number;
  startScreenX: number | null;
  startScreenY: number | null;
  moved: boolean;
}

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
  userMarkerColor,
  isLeader,
  useRouteStore,
  proxyClient,
  onBack,
  onTripStarted,
  onEndTrip,
}: RoutePlanningScreenProps) {
  const [styleURL, setStyleURL] = useState(OPENFREEMAP_STYLE_URL);
  const [usingFallbackStyle, setUsingFallbackStyle] = useState(false);
  const [menuPoint, setMenuPoint] = useState<RoutePoint | null>(null);
  const [selectedPlace, setSelectedPlace] = useState<RoutePoint | null>(null);
  const [isPickingOrigin, setIsPickingOrigin] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [userLocation, setUserLocation] = useState<RoutePoint | null>(null);
  const [initialGpsCenter, setInitialGpsCenter] = useState<[number, number] | null>(null);
  const fallbackAttemptedRef = useRef(false);
  const isMountedRef = useRef(true);
  const hasCenteredOnGpsRef = useRef(false);
  const mapRef = useRef<ComponentRef<typeof MapLibreGL.MapView>>(null);
  const cameraRef = useRef<ComponentRef<typeof MapLibreGL.Camera>>(null);
  const activeWaypointDragRef = useRef<ActiveWaypointDrag | null>(null);

  const resolvedUserColor = userMarkerColor ?? MARKER_COLOR_PALETTE.color_1;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Automatically locate the user via GPS on map open and keep the user dot updated.
  useEffect(() => {
    const unsubscribe = subscribeToGpsLocation((point) => {
      if (!isMountedRef.current) {
        return;
      }
      setUserLocation(point);
      setInitialGpsCenter((prev) => prev ?? [point.lng, point.lat]);
    });
    return unsubscribe;
  }, []);

  // Center the map imperatively on the first valid GPS fix once the Camera ref is mounted.
  useEffect(() => {
    if (!initialGpsCenter || hasCenteredOnGpsRef.current || !cameraRef.current) {
      return;
    }
    hasCenteredOnGpsRef.current = true;
    cameraRef.current.setCamera({
      centerCoordinate: initialGpsCenter,
      zoomLevel: 14,
      animationMode: "flyTo",
      animationDuration: 400,
    });
  }, [initialGpsCenter]);

  const status = useRouteStore((s) => s.status);
  const routeId = useRouteStore((s) => s.routeId);
  const routeGroupId = useRouteStore((s) => s.groupId);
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
  const isEnding = useRouteStore((s) => s.isEnding);
  const errorMessage = useRouteStore((s) => s.errorMessage);

  const canEdit = isLeader && status !== "completed";
  const canAddWaypoint = Boolean(origin && destination);
  const hasAutoEnteredDrivingRef = useRef<string | null>(null);

  useEffect(() => {
    const store = useRouteStore.getState();
    store.setContext(groupId, currentUserId);
    void store.loadActiveRoute(groupId);
    const unsubscribe = store.subscribeToGroupRoute(groupId);
    return () => {
      unsubscribe();
    };
  }, [groupId, currentUserId, useRouteStore]);

  // Restore driving mode automatically if the active route for this group is already in "driving" state
  // (e.g. after app restart or when the leader starts the trip remotely).
  useEffect(() => {
    if (status !== "driving" || isEnding || routeGroupId !== groupId || !routeId) {
      if (status !== "driving") {
        hasAutoEnteredDrivingRef.current = null;
      }
      return;
    }
    if (hasAutoEnteredDrivingRef.current === routeId) {
      return;
    }
    hasAutoEnteredDrivingRef.current = routeId;
    onTripStarted?.(routeId);
  }, [status, isEnding, routeGroupId, groupId, routeId, onTripStarted]);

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

  const userLocationGeoJson = useMemo(() => {
    if (!userLocation) {
      return null;
    }
    return {
      type: "Feature" as const,
      properties: {},
      geometry: {
        type: "Point" as const,
        coordinates: [userLocation.lng, userLocation.lat],
      },
    };
  }, [userLocation]);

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

  const triggerRecalculate = () => {
    const state = useRouteStore.getState();
    if (state.origin && state.destination) {
      void state.recalculateRoute();
    }
  };

  const confirmRemoveWaypoint = (wp: RouteWaypointDTO) => {
    Alert.alert(
      "Eliminar parada",
      `¿Quieres eliminar "${wp.label}" de la ruta?`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Eliminar",
          style: "destructive",
          onPress: () => {
            useRouteStore.getState().removeWaypoint(wp.id);
            triggerRecalculate();
          },
        },
      ],
    );
  };

  const findWaypointAtLongPress = async (
    lat: number,
    lng: number,
    screenX: number | null,
    screenY: number | null,
  ): Promise<RouteWaypointDTO | null> => {
    const currentWaypoints = useRouteStore.getState().waypoints;
    if (currentWaypoints.length === 0) {
      return null;
    }

    if (mapRef.current && screenX !== null && screenY !== null) {
      let closest: RouteWaypointDTO | null = null;
      let closestPx = LONG_PRESS_WAYPOINT_RADIUS_PX;
      for (const wp of currentWaypoints) {
        try {
          const [wx, wy] = await mapRef.current.getPointInView([wp.lng, wp.lat]);
          const distPx = Math.hypot(wx - screenX, wy - screenY);
          if (distPx <= closestPx) {
            closestPx = distPx;
            closest = wp;
          }
        } catch {
          // Fall back to geographic distance below if view projection is unavailable.
        }
      }
      if (closest) {
        return closest;
      }
    }

    let closestGeo: RouteWaypointDTO | null = null;
    let closestM = LONG_PRESS_WAYPOINT_RADIUS_M;
    for (const wp of currentWaypoints) {
      const distM = haversineDistanceMeters({ lat, lng }, { lat: wp.lat, lng: wp.lng });
      if (distM <= closestM) {
        closestM = distM;
        closestGeo = wp;
      }
    }
    return closestGeo;
  };

  const handleMapLongPress = (feature: GeoJSON.Feature) => {
    if (!canEdit || feature.geometry.type !== "Point") {
      return;
    }
    const [lng, lat] = feature.geometry.coordinates;
    if (typeof lat !== "number" || typeof lng !== "number") {
      return;
    }
    const props = feature.properties as
      | { screenPointX?: unknown; screenPointY?: unknown }
      | null
      | undefined;
    const screenX =
      typeof props?.screenPointX === "number" ? props.screenPointX : null;
    const screenY =
      typeof props?.screenPointY === "number" ? props.screenPointY : null;

    void findWaypointAtLongPress(lat, lng, screenX, screenY).then((hitWp) => {
      if (!isMountedRef.current) {
        return;
      }
      if (hitWp) {
        confirmRemoveWaypoint(hitWp);
        return;
      }
      setMenuPoint({
        lat,
        lng,
        label: `Punto (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
      });
    });
  };

  const handleDestinationDragEnd = (feature: GeoJSON.Feature<GeoJSON.Point>) => {
    if (!canEdit) {
      return;
    }
    const [lng, lat] = feature.geometry.coordinates;
    if (typeof lat !== "number" || typeof lng !== "number") {
      return;
    }
    const updated: RoutePoint = {
      lat,
      lng,
      label: `Destino (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
    };
    useRouteStore.getState().setDestination(updated);
    setSelectedPlace((prev) =>
      prev && destination && prev.lat === destination.lat && prev.lng === destination.lng
        ? updated
        : prev,
    );
    triggerRecalculate();
  };

  const handleWaypointDragStart = (
    wp: RouteWaypointDTO,
    feature: GeoJSON.Feature<GeoJSON.Point, { screenPointX: number; screenPointY: number }>,
  ) => {
    if (!canEdit) {
      return;
    }
    const [lng, lat] = feature.geometry.coordinates;
    activeWaypointDragRef.current = {
      id: wp.id,
      startLat: typeof lat === "number" ? lat : wp.lat,
      startLng: typeof lng === "number" ? lng : wp.lng,
      startScreenX:
        typeof feature.properties?.screenPointX === "number"
          ? feature.properties.screenPointX
          : null,
      startScreenY:
        typeof feature.properties?.screenPointY === "number"
          ? feature.properties.screenPointY
          : null,
      moved: false,
    };
  };

  const handleWaypointDrag = (
    waypointId: string,
    feature: GeoJSON.Feature<GeoJSON.Point, { screenPointX: number; screenPointY: number }>,
  ) => {
    const active = activeWaypointDragRef.current;
    if (!active || active.id !== waypointId || active.moved) {
      return;
    }
    const [lng, lat] = feature.geometry.coordinates;
    const screenX = feature.properties?.screenPointX;
    const screenY = feature.properties?.screenPointY;
    if (
      active.startScreenX !== null &&
      active.startScreenY !== null &&
      typeof screenX === "number" &&
      typeof screenY === "number"
    ) {
      if (
        Math.hypot(screenX - active.startScreenX, screenY - active.startScreenY) >=
        DRAG_MOVE_THRESHOLD_PX
      ) {
        active.moved = true;
      }
      return;
    }
    if (typeof lat === "number" && typeof lng === "number") {
      const distM = haversineDistanceMeters(
        { lat: active.startLat, lng: active.startLng },
        { lat, lng },
      );
      if (distM >= DRAG_MOVE_THRESHOLD_M) {
        active.moved = true;
      }
    }
  };

  const handleWaypointDragEnd = (
    wp: RouteWaypointDTO,
    feature: GeoJSON.Feature<GeoJSON.Point, { screenPointX: number; screenPointY: number }>,
  ) => {
    if (!canEdit) {
      activeWaypointDragRef.current = null;
      return;
    }
    const active = activeWaypointDragRef.current;
    activeWaypointDragRef.current = null;

    const [lng, lat] = feature.geometry.coordinates;
    if (typeof lat !== "number" || typeof lng !== "number") {
      return;
    }

    let moved = Boolean(active && active.id === wp.id && active.moved);
    if (!moved) {
      const distM = haversineDistanceMeters(
        { lat: wp.lat, lng: wp.lng },
        { lat, lng },
      );
      if (distM >= DRAG_MOVE_THRESHOLD_M) {
        moved = true;
      }
    }

    if (!moved) {
      confirmRemoveWaypoint(wp);
      return;
    }

    useRouteStore.getState().updateWaypoint(wp.id, {
      lat,
      lng,
      label: `Parada (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
    });
    triggerRecalculate();
  };

  const handleOpenDirections = (place: RoutePoint) => {
    useRouteStore.getState().setDestination(place);
    setSelectedPlace(place);
    setLocationError(null);
    setIsPickingOrigin(true);
    cameraRef.current?.setCamera({
      centerCoordinate: [place.lng, place.lat],
      zoomLevel: 12,
      animationMode: "flyTo",
      animationDuration: 400,
    });
  };

  const handleApplyOrigin = (originPoint: RoutePoint) => {
    useRouteStore.getState().setOrigin(originPoint);
    setIsPickingOrigin(false);
    setSelectedPlace(null);
    setLocationError(null);
    triggerRecalculate();
  };

  const handleUseCurrentLocation = () => {
    if (isLocating) {
      return;
    }
    setIsLocating(true);
    setLocationError(null);
    void getCurrentGpsPoint()
      .then((point) => {
        if (!isMountedRef.current) {
          return;
        }
        setUserLocation(point);
        handleApplyOrigin(point);
      })
      .catch((err) => {
        if (!isMountedRef.current) {
          return;
        }
        setLocationError(
          err instanceof CurrentLocationError
            ? err.message
            : "No se pudo obtener tu ubicación actual.",
        );
      })
      .finally(() => {
        if (isMountedRef.current) {
          setIsLocating(false);
        }
      });
  };

  return (
    <View style={styles.root}>
      <MapLibreGL.MapView
        ref={mapRef}
        style={styles.map}
        mapStyle={styleURL}
        onDidFailLoadingMap={handleMapLoadError}
        onLongPress={handleMapLongPress}
      >
        <MapLibreGL.Camera
          ref={cameraRef}
          defaultSettings={{
            centerCoordinate: initialGpsCenter ?? DEFAULT_CENTER,
            zoomLevel: initialGpsCenter ? 14 : 9,
          }}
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

        {userLocationGeoJson ? (
          <MapLibreGL.ShapeSource
            id="current-user-location-source"
            shape={userLocationGeoJson}
          >
            <MapLibreGL.CircleLayer
              id="current-user-location-halo"
              style={{
                circleRadius: 14,
                circleColor: resolvedUserColor,
                circleOpacity: 0.25,
                circlePitchAlignment: "map",
              }}
            />
            <MapLibreGL.CircleLayer
              id="current-user-location-dot"
              style={{
                circleRadius: 7,
                circleColor: resolvedUserColor,
                circleStrokeWidth: 2,
                circleStrokeColor: "#ffffff",
                circlePitchAlignment: "map",
              }}
            />
          </MapLibreGL.ShapeSource>
        ) : null}

        {origin ? (
          <MapLibreGL.PointAnnotation
            id="route-origin"
            coordinate={[origin.lng, origin.lat]}
            onSelected={() => {
              if (canEdit) {
                setMenuPoint(origin);
              }
            }}
          >
            <View style={[styles.pin, styles.originPin]} />
          </MapLibreGL.PointAnnotation>
        ) : null}

        {destination ? (
          <MapLibreGL.PointAnnotation
            id="route-destination"
            coordinate={[destination.lng, destination.lat]}
            draggable={canEdit}
            onDragEnd={handleDestinationDragEnd}
            onSelected={() => {
              if (!canEdit) {
                return;
              }
              setSelectedPlace(destination);
              setIsPickingOrigin(false);
              setLocationError(null);
            }}
          >
            <View style={[styles.pin, styles.destinationPin]} />
          </MapLibreGL.PointAnnotation>
        ) : null}

        {waypoints.map((wp) => (
          <MapLibreGL.PointAnnotation
            key={wp.id}
            id={`route-wp-${wp.id}`}
            coordinate={[wp.lng, wp.lat]}
            draggable={canEdit}
            onDragStart={(feature) => handleWaypointDragStart(wp, feature)}
            onDrag={(feature) => handleWaypointDrag(wp.id, feature)}
            onDragEnd={(feature) => handleWaypointDragEnd(wp, feature)}
          >
            <View style={[styles.pin, styles.waypointPin]} />
          </MapLibreGL.PointAnnotation>
        ))}
      </MapLibreGL.MapView>

      <View style={styles.topOverlay}>
        {isPickingOrigin && canEdit ? (
          <View style={styles.directionsCard}>
            <View style={styles.directionsHeader}>
              <Pressable
                style={styles.closeDirectionsBtn}
                onPress={() => {
                  setIsPickingOrigin(false);
                  setLocationError(null);
                }}
                accessibilityRole="button"
                accessibilityLabel="Cerrar cómo llegar"
              >
                <Text style={styles.closeDirectionsText}>←</Text>
              </Pressable>
              <Text style={styles.directionsTitle}>Cómo llegar</Text>
            </View>

            <View style={styles.destPill}>
              <View style={[styles.dotSmall, styles.destinationPin]} />
              <Text style={styles.destPillText} numberOfLines={1}>
                {selectedPlace?.label ?? destination?.label ?? "Destino"}
              </Text>
            </View>

            <PlaceSearchBar
              proxyClient={proxyClient}
              placeholder="Elegir punto de partida..."
              autoFocus
              showRecommendedAlways
              isLocating={isLocating}
              biasCoords={
                selectedPlace
                  ? { lat: selectedPlace.lat, lng: selectedPlace.lng }
                  : destination
                    ? { lat: destination.lat, lng: destination.lng }
                    : null
              }
              onUseCurrentLocation={handleUseCurrentLocation}
              onSelectPlace={handleApplyOrigin}
            />

            {locationError ? (
              <Text style={styles.locationErrorText} accessibilityRole="alert">
                {locationError}
              </Text>
            ) : null}
          </View>
        ) : (
          <>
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
                biasCoords={
                  userLocation
                    ? { lat: userLocation.lat, lng: userLocation.lng }
                    : origin
                      ? { lat: origin.lat, lng: origin.lng }
                      : null
                }
                onSelectPlace={(point) => {
                  setSelectedPlace(point);
                  setLocationError(null);
                  setIsPickingOrigin(false);
                }}
              />
            </View>
          </>
        )}
      </View>

      <View style={styles.bottomOverlay}>
        {selectedPlace && canEdit && !isPickingOrigin ? (
          <View style={styles.placeCard}>
            <View style={styles.placeCardHeader}>
              <View style={styles.placeCardText}>
                <View style={styles.placeTitleRow}>
                  <View style={[styles.dotSmall, styles.destinationPin]} />
                  <Text style={styles.placeTitle} numberOfLines={2}>
                    {selectedPlace.label}
                  </Text>
                </View>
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
              <Pressable
                style={styles.directionsBtn}
                onPress={() => {
                  const store = useRouteStore.getState();
                  if (status === "driving") {
                    if (!store.origin && userLocation) {
                      store.setOrigin(userLocation);
                    } else if (userLocation) {
                      store.setOrigin(userLocation);
                    }
                    store.setDestination(selectedPlace);
                    setSelectedPlace(null);
                    setLocationError(null);
                    triggerRecalculate();
                  } else {
                    handleOpenDirections(selectedPlace);
                  }
                }}
                accessibilityRole="button"
              >
                <Text style={styles.directionsBtnText}>
                  {status === "driving" ? "Cambiar destino" : "Cómo llegar"}
                </Text>
              </Pressable>
              {canAddWaypoint ? (
                <Pressable
                  style={styles.addStopBtn}
                  onPress={() => {
                    useRouteStore.getState().addWaypoint(selectedPlace);
                    setSelectedPlace(null);
                    setLocationError(null);
                    triggerRecalculate();
                  }}
                  accessibilityRole="button"
                >
                  <Text style={styles.addStopBtnText}>Añadir parada</Text>
                </Pressable>
              ) : null}
              <Pressable
                style={styles.secondaryActionBtn}
                onPress={() => {
                  setMenuPoint(selectedPlace);
                }}
                accessibilityRole="button"
              >
                <Text style={styles.secondaryActionText}>+</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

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
            void useRouteStore
              .getState()
              .startTrip()
              .then((ok) => {
                if (ok) {
                  onTripStarted?.(useRouteStore.getState().routeId);
                }
              });
          }}
          onCancelRoute={
            isLeader && (status === "driving" || Boolean(origin || destination || distanceM !== null))
              ? () => {
                  setSelectedPlace(null);
                  setIsPickingOrigin(false);
                  setLocationError(null);
                  setMenuPoint(null);
                  onEndTrip?.();
                }
              : undefined
          }
        />
      </View>

      <LongPressContextMenu
        visible={Boolean(menuPoint)}
        point={menuPoint}
        canAddWaypoint={canAddWaypoint}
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
  directionsCard: {
    flex: 1,
    backgroundColor: "#ffffff",
    borderRadius: 14,
    padding: 12,
    gap: 8,
    shadowColor: "#000000",
    shadowOpacity: 0.16,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
  directionsHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  closeDirectionsBtn: {
    backgroundColor: "#f3f4f6",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  closeDirectionsText: {
    fontSize: 16,
    fontWeight: "700",
    color: "#111827",
  },
  directionsTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#111827",
  },
  destPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#f9fafb",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#e5e7eb",
  },
  destPillText: {
    flex: 1,
    fontSize: 13,
    fontWeight: "500",
    color: "#374151",
  },
  dotSmall: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  locationErrorText: {
    fontSize: 12,
    color: "#b91c1c",
    paddingHorizontal: 4,
  },
  bottomOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
  },
  placeCard: {
    marginHorizontal: 12,
    marginBottom: 10,
    backgroundColor: "#ffffff",
    borderRadius: 14,
    padding: 14,
    gap: 12,
    shadowColor: "#000000",
    shadowOpacity: 0.14,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 2 },
    elevation: 6,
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
  placeTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  placeTitle: {
    flex: 1,
    fontSize: 15,
    fontWeight: "700",
    color: "#111827",
  },
  placeCoords: {
    fontSize: 12,
    color: "#6b7280",
    marginLeft: 18,
  },
  dismissCardBtn: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  dismissCardText: {
    fontSize: 15,
    color: "#6b7280",
    fontWeight: "600",
  },
  placeActionsRow: {
    flexDirection: "row",
    gap: 8,
  },
  directionsBtn: {
    flex: 1,
    backgroundColor: "#2563eb",
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: "center",
  },
  directionsBtnText: {
    color: "#ffffff",
    fontSize: 14,
    fontWeight: "700",
  },
  addStopBtn: {
    backgroundColor: "#eff6ff",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#93c5fd",
  },
  addStopBtnText: {
    color: "#1d4ed8",
    fontSize: 13,
    fontWeight: "700",
  },
  secondaryActionBtn: {
    backgroundColor: "#f3f4f6",
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryActionText: {
    color: "#111827",
    fontSize: 14,
    fontWeight: "600",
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
