import * as ScreenOrientation from "expo-screen-orientation";
import { Platform } from "react-native";
import { safeLogger } from "../../../shared/safe-logger.ts";

/**
 * Abstraction over `expo-screen-orientation` for driving mode so tests can inject a fake
 * and devices without the native module rebuilt fail gracefully instead of crashing.
 */
export interface ScreenOrientationAdapter {
  lockAsync(lock: ScreenOrientation.OrientationLock): Promise<void>;
}

const defaultAdapter: ScreenOrientationAdapter = {
  lockAsync: (lock) => ScreenOrientation.lockAsync(lock),
};

/**
 * Resolves the orientation lock for auto-rotation while driving:
 * - On Android, uses `OrientationLock.ALL` (`SCREEN_ORIENTATION_FULL_SENSOR`) so the device
 *   actually detects its physical position even when system auto-rotate is turned off.
 *   (`OrientationLock.DEFAULT` maps to `UNSPECIFIED`, which stays stuck in portrait if
 *   system auto-rotate is disabled.)
 * - On iOS, uses `OrientationLock.DEFAULT` (allows portrait + both landscapes except
 *   upside down, which matches modern iPhone support).
 */
export function resolveAutoRotateLock(
  platformOs: string = Platform.OS,
): ScreenOrientation.OrientationLock {
  return platformOs === "android"
    ? ScreenOrientation.OrientationLock.ALL
    : ScreenOrientation.OrientationLock.DEFAULT;
}

/**
 * Applies screen orientation lock for driving mode:
 * - When `autoRotateEnabled` is `true`, unlocks orientation via `resolveAutoRotateLock()`.
 * - When `autoRotateEnabled` is `false`, locks to `PORTRAIT_UP`.
 */
export async function applyDrivingOrientationLock(
  autoRotateEnabled: boolean,
  adapter: ScreenOrientationAdapter = defaultAdapter,
  platformOs: string = Platform.OS,
): Promise<void> {
  try {
    const targetLock = autoRotateEnabled
      ? resolveAutoRotateLock(platformOs)
      : ScreenOrientation.OrientationLock.PORTRAIT_UP;
    await adapter.lockAsync(targetLock);
  } catch (error) {
    safeLogger.warn("driving_orientation_lock_failed", {
      auto_rotate_enabled: autoRotateEnabled,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Always restores portrait orientation when leaving driving mode so the rest of the app
 * stays consistent with `app.json` (`"orientation": "portrait"`).
 */
export async function restorePortraitOrientation(
  adapter: ScreenOrientationAdapter = defaultAdapter,
): Promise<void> {
  try {
    await adapter.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP);
  } catch (error) {
    safeLogger.warn("driving_orientation_restore_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
