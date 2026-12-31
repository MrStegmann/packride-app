import * as Location from "expo-location";
import type { RoutePoint } from "@packride/shared-types";

const GPS_TIMEOUT_MS = 8000;
const LAST_KNOWN_MAX_AGE_MS = 10_000;
const LAST_KNOWN_REQUIRED_ACCURACY_M = 100;
const WATCH_TIME_INTERVAL_MS = 1_000;
const WATCH_DISTANCE_INTERVAL_M = 1;

export class CurrentLocationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CurrentLocationError";
  }
}

function hasValidCoords(
  location: Location.LocationObject | null | undefined,
): location is Location.LocationObject & { coords: { latitude: number; longitude: number } } {
  return Boolean(
    location?.coords &&
      typeof location.coords.latitude === "number" &&
      typeof location.coords.longitude === "number" &&
      Number.isFinite(location.coords.latitude) &&
      Number.isFinite(location.coords.longitude),
  );
}

function toRoutePoint(
  location: Location.LocationObject & { coords: { latitude: number; longitude: number } },
): RoutePoint {
  return {
    lat: location.coords.latitude,
    lng: location.coords.longitude,
    label: "Mi ubicación actual",
  };
}

async function ensureForegroundPermission(): Promise<boolean> {
  const current = await Location.getForegroundPermissionsAsync();
  if (current.granted) {
    return true;
  }
  if (!current.canAskAgain) {
    return false;
  }
  const requested = await Location.requestForegroundPermissionsAsync();
  return requested.granted;
}

export async function getCurrentGpsPoint(): Promise<RoutePoint> {
  const granted = await ensureForegroundPermission();
  if (!granted) {
    throw new CurrentLocationError(
      "Permiso de ubicación denegado. Actívalo o escribe el punto de partida.",
    );
  }

  try {
    const lastKnown = await Location.getLastKnownPositionAsync({
      maxAge: LAST_KNOWN_MAX_AGE_MS,
      requiredAccuracy: LAST_KNOWN_REQUIRED_ACCURACY_M,
    });
    if (hasValidCoords(lastKnown)) {
      return toRoutePoint(lastKnown);
    }
  } catch {
    // Ignore last-known lookup errors and request a fresh high-accuracy fix.
  }

  return await new Promise<RoutePoint>((resolve, reject) => {
    let settled = false;

    const timeoutId = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      reject(
        new CurrentLocationError(
          "No se pudo obtener tu posición GPS. Escribe el punto de partida manualmente.",
        ),
      );
    }, GPS_TIMEOUT_MS);

    void Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.High,
    })
      .then((location) => {
        if (settled) {
          return;
        }
        clearTimeout(timeoutId);
        if (hasValidCoords(location)) {
          settled = true;
          resolve(toRoutePoint(location));
          return;
        }
        settled = true;
        reject(
          new CurrentLocationError(
            "No se pudo obtener tu posición GPS. Escribe el punto de partida manualmente.",
          ),
        );
      })
      .catch(() => {
        if (settled) {
          return;
        }
        clearTimeout(timeoutId);
        settled = true;
        reject(
          new CurrentLocationError(
            "No se pudo obtener tu posición GPS. Escribe el punto de partida manualmente.",
          ),
        );
      });
  });
}

/**
 * Subscribes to high-accuracy device GPS location updates using `expo-location`
 * (starting with a fresh last-known position when available).
 * Silently no-ops if permissions are denied or GPS is unavailable.
 */
export function subscribeToGpsLocation(
  onLocation: (point: RoutePoint) => void,
): () => void {
  let active = true;
  let subscription: Location.LocationSubscription | null = null;
  let hasReceivedFix = false;

  const emitLocation = (location: Location.LocationObject | null | undefined) => {
    if (!active || !hasValidCoords(location)) {
      return;
    }
    hasReceivedFix = true;
    onLocation(toRoutePoint(location));
  };

  const start = async () => {
    const granted = await ensureForegroundPermission();
    if (!granted || !active) {
      return;
    }

    try {
      const lastKnown = await Location.getLastKnownPositionAsync({
        maxAge: LAST_KNOWN_MAX_AGE_MS,
        requiredAccuracy: LAST_KNOWN_REQUIRED_ACCURACY_M,
      });
      if (active && hasValidCoords(lastKnown)) {
        emitLocation(lastKnown);
      }
    } catch {
      // Ignore last-known lookup errors and fall back to active fix/watcher.
    }

    if (!active) {
      return;
    }

    if (!hasReceivedFix) {
      void Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      })
        .then((current) => {
          if (active && !hasReceivedFix && hasValidCoords(current)) {
            emitLocation(current);
          }
        })
        .catch(() => {
          // Watcher will emit once a GNSS fix is available.
        });
    }

    if (!active) {
      return;
    }

    const sub = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.High,
        timeInterval: WATCH_TIME_INTERVAL_MS,
        distanceInterval: WATCH_DISTANCE_INTERVAL_M,
      },
      (location) => {
        emitLocation(location);
      },
    );

    if (!active) {
      sub.remove();
      return;
    }
    subscription = sub;
  };

  void start().catch(() => {
    // Gracefully stay silent when GPS permission or location service is unavailable.
  });

  return () => {
    active = false;
    if (subscription) {
      try {
        subscription.remove();
      } catch {
        // Ignore teardown errors if OS revoked location permissions.
      }
      subscription = null;
    }
  };
}
