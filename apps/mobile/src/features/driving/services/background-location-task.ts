import type * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import { safeLogger } from "../../../shared/safe-logger.ts";
import {
  BACKGROUND_LOCATION_TASK_NAME,
  dispatchBackgroundLocations,
} from "./location-service.ts";

interface BackgroundLocationTaskPayload {
  locations?: Location.LocationObject[];
}

/**
 * Registers the OS background location task required by `Location.startLocationUpdatesAsync`
 * (FR-001). Guarded by `isTaskDefined` so Fast Refresh and repeated imports stay idempotent.
 */
if (!TaskManager.isTaskDefined(BACKGROUND_LOCATION_TASK_NAME)) {
  TaskManager.defineTask<BackgroundLocationTaskPayload>(
    BACKGROUND_LOCATION_TASK_NAME,
    async ({ data, error }) => {
      if (error) {
        safeLogger.warn("gps_background_task_error", {
          error_message: error.message,
        });
        return;
      }

      const locations = data?.locations;
      if (Array.isArray(locations) && locations.length > 0) {
        dispatchBackgroundLocations(locations);
      }
    },
  );
}
