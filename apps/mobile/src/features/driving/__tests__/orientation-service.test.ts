import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  Platform: {
    OS: "android",
  },
}));

vi.mock("expo-screen-orientation", () => ({
  OrientationLock: {
    DEFAULT: 0,
    ALL: 1,
    PORTRAIT_UP: 3,
  },
  lockAsync: vi.fn(async () => undefined),
}));

import * as ScreenOrientation from "expo-screen-orientation";
import {
  applyDrivingOrientationLock,
  resolveAutoRotateLock,
  restorePortraitOrientation,
} from "../services/orientation-service.ts";

describe("orientation-service", () => {
  it("uses FullSensor (ALL) on Android so rotation works even if system auto-rotate is off", async () => {
    const lockAsync = vi.fn(async () => undefined);
    expect(resolveAutoRotateLock("android")).toBe(
      ScreenOrientation.OrientationLock.ALL,
    );
    await applyDrivingOrientationLock(true, { lockAsync }, "android");
    expect(lockAsync).toHaveBeenCalledWith(
      ScreenOrientation.OrientationLock.ALL,
    );
  });

  it("uses DEFAULT on iOS when auto-rotate is enabled", async () => {
    const lockAsync = vi.fn(async () => undefined);
    expect(resolveAutoRotateLock("ios")).toBe(
      ScreenOrientation.OrientationLock.DEFAULT,
    );
    await applyDrivingOrientationLock(true, { lockAsync }, "ios");
    expect(lockAsync).toHaveBeenCalledWith(
      ScreenOrientation.OrientationLock.DEFAULT,
    );
  });

  it("locks to portrait when auto-rotate is disabled", async () => {
    const lockAsync = vi.fn(async () => undefined);
    await applyDrivingOrientationLock(false, { lockAsync }, "android");
    expect(lockAsync).toHaveBeenCalledWith(
      ScreenOrientation.OrientationLock.PORTRAIT_UP,
    );
  });

  it("restores portrait orientation when leaving driving mode", async () => {
    const lockAsync = vi.fn(async () => undefined);
    await restorePortraitOrientation({ lockAsync });
    expect(lockAsync).toHaveBeenCalledWith(
      ScreenOrientation.OrientationLock.PORTRAIT_UP,
    );
  });

  it("handles native module errors gracefully", async () => {
    const lockAsync = vi.fn(async () => {
      throw new Error("Native module unavailable");
    });
    await expect(
      applyDrivingOrientationLock(true, { lockAsync }, "android"),
    ).resolves.toBeUndefined();
    await expect(
      restorePortraitOrientation({ lockAsync }),
    ).resolves.toBeUndefined();
  });
});
