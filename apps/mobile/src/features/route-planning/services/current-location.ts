import MapLibreGL, { type Location } from "@maplibre/maplibre-react-native";
import { Platform } from "react-native";
import type { RoutePoint } from "@packride/shared-types";

const GPS_TIMEOUT_MS = 8000;

export class CurrentLocationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CurrentLocationError";
  }
}

function hasValidCoords(
  location: Location | null | undefined,
): location is Location & { coords: { latitude: number; longitude: number } } {
  return Boolean(
    location?.coords &&
      typeof location.coords.latitude === "number" &&
      typeof location.coords.longitude === "number" &&
      Number.isFinite(location.coords.latitude) &&
      Number.isFinite(location.coords.longitude),
  );
}

function toRoutePoint(location: Location & { coords: { latitude: number; longitude: number } }): RoutePoint {
  return {
    lat: location.coords.latitude,
    lng: location.coords.longitude,
    label: "Mi ubicación actual",
  };
}

export async function getCurrentGpsPoint(): Promise<RoutePoint> {
  if (Platform.OS === "android") {
    const granted = await MapLibreGL.requestAndroidLocationPermissions();
    if (!granted) {
      throw new CurrentLocationError(
        "Permiso de ubicación denegado. Actívalo o escribe el punto de partida.",
      );
    }
  }

  const lastKnown = await MapLibreGL.LocationManager.getLastKnownLocation();
  if (hasValidCoords(lastKnown)) {
    return toRoutePoint(lastKnown);
  }

  return await new Promise<RoutePoint>((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      MapLibreGL.LocationManager.removeListener(onUpdate);
      clearTimeout(timeoutId);
    };

    const onUpdate = (location: Location) => {
      if (settled) {
        return;
      }
      if (hasValidCoords(location)) {
        settled = true;
        cleanup();
        resolve(toRoutePoint(location));
      }
    };

    const timeoutId = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(
        new CurrentLocationError(
          "No se pudo obtener tu posición GPS. Escribe el punto de partida manualmente.",
        ),
      );
    }, GPS_TIMEOUT_MS);

    MapLibreGL.LocationManager.addListener(onUpdate);
    MapLibreGL.LocationManager.start();
  });
}

/**
 * Subscribes to device GPS location updates (starting with last known location when available).
 * Silently no-ops if permissions are denied or GPS is unavailable.
 */
export function subscribeToGpsLocation(
  onLocation: (point: RoutePoint) => void,
): () => void {
  let active = true;

  const onUpdate = (location: Location) => {
    if (!active || !hasValidCoords(location)) {
      return;
    }
    onLocation(toRoutePoint(location));
  };

  const start = async () => {
    if (Platform.OS === "android") {
      const granted = await MapLibreGL.requestAndroidLocationPermissions();
      if (!granted || !active) {
        return;
      }
    }
    if (!active) {
      return;
    }

    const lastKnown = await MapLibreGL.LocationManager.getLastKnownLocation();
    if (active && hasValidCoords(lastKnown)) {
      onLocation(toRoutePoint(lastKnown));
    }

    if (!active) {
      return;
    }
    MapLibreGL.LocationManager.addListener(onUpdate);
    MapLibreGL.LocationManager.start();
  };

  void start().catch(() => {
    // Gracefully stay silent when GPS permission or location service is unavailable.
  });

  return () => {
    active = false;
    MapLibreGL.LocationManager.removeListener(onUpdate);
  };
}
