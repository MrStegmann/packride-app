import { offlineManager } from "@maplibre/maplibre-react-native";
import { computeCorridorBounds } from "@packride/geo-core";

export const OPENFREEMAP_STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
export const OFFLINE_CORRIDOR_BUFFER_M = 2000;
export const OFFLINE_MIN_ZOOM = 10;
export const OFFLINE_MAX_ZOOM = 15;

/**
 * Downloads offline vector tile packs covering a `± 2 km` corridor along the route
 * polyline6 (`minZoom: 10`, `maxZoom: 15`) in the background.
 *
 * Non-fatal: errors are swallowed so the UI and `driving` route state are never blocked.
 */
export async function downloadCorridorOffline(
  polyline: string,
  routeId: string,
  styleURL: string = OPENFREEMAP_STYLE_URL,
): Promise<void> {
  const segments = computeCorridorBounds(polyline, OFFLINE_CORRIDOR_BUFFER_M);
  if (segments.length === 0) {
    return;
  }

  for (let i = 0; i < segments.length; i++) {
    const bounds = segments[i];
    if (!bounds) {
      continue;
    }
    const packName = `packride-corridor-${routeId}-${i}`;
    try {
      await offlineManager.createPack(
        {
          name: packName,
          styleURL,
          minZoom: OFFLINE_MIN_ZOOM,
          maxZoom: OFFLINE_MAX_ZOOM,
          bounds,
        },
        () => {
          // Progress updates ignored to avoid high-frequency UI re-renders.
        },
        () => {
          // Non-fatal pack download errors are intentionally ignored.
        },
      );
    } catch {
      // Continue attempting remaining corridor segments without blocking trip start.
    }
  }
}
