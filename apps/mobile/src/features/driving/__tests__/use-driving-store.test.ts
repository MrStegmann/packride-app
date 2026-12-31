import { describe, expect, it } from "vitest";
import {
  createDrivingStore,
  INITIAL_DRIVING_STATE,
} from "../store/use-driving-store.ts";

describe("useDrivingStore", () => {
  it("initializes with safe defaults", () => {
    const store = createDrivingStore();
    expect(store.getState()).toMatchObject(INITIAL_DRIVING_STATE);
  });

  it("handles startTrip and endTrip lifecycle", () => {
    const store = createDrivingStore();
    store.getState().startTrip({ groupId: "g-1", routeId: "r-1", totalDistanceM: 12500 });
    expect(store.getState().isTripActive).toBe(true);
    expect(store.getState().activeGroupId).toBe("g-1");
    expect(store.getState().activeRouteId).toBe("r-1");
    expect(store.getState().tripTotalDistanceM).toBe(12500);
    expect(store.getState().cameraMode).toBe("follow");

    store.getState().setIsDriving(true);
    store.getState().setSamplingIntervalMs(5000);
    store.getState().setCameraMode("free");
    store.getState().setChannelConnected(true);
    store.getState().setOwnSeq(12);
    store.getState().setGpsPermissionStatus("granted");

    expect(store.getState().isDriving).toBe(true);
    expect(store.getState().samplingIntervalMs).toBe(5000);
    expect(store.getState().cameraMode).toBe("free");
    expect(store.getState().isChannelConnected).toBe(true);
    expect(store.getState().ownSeq).toBe(12);
    expect(store.getState().gpsPermissionStatus).toBe("granted");

    store.getState().endTrip();
    expect(store.getState().isTripActive).toBe(false);
    expect(store.getState().activeGroupId).toBeNull();
    expect(store.getState().isDriving).toBe(false);
    expect(store.getState().tripTotalDistanceM).toBeNull();
  });

  it("normalizes and updates tripTotalDistanceM", () => {
    const store = createDrivingStore();
    store.getState().startTrip({ groupId: "g-1", routeId: "r-1", totalDistanceM: -10 });
    expect(store.getState().tripTotalDistanceM).toBeNull();

    store.getState().setTripTotalDistanceM(15400);
    expect(store.getState().tripTotalDistanceM).toBe(15400);

    store.getState().setTripTotalDistanceM(Number.NaN);
    expect(store.getState().tripTotalDistanceM).toBeNull();
  });

  it("avoids redundant state updates for identical HUD and laggingAlert values", () => {
    const store = createDrivingStore();
    let notifications = 0;
    const unsub = store.subscribe(() => {
      notifications += 1;
    });

    store.getState().setHudTelemetry({
      currentSpeedKmh: 72.3,
      speedLimitKmh: 90,
      isSpeeding: false,
      ownProgressSM: 1200.4,
    });
    expect(notifications).toBe(1);
    expect(store.getState().currentSpeedKmh).toBe(72);

    // Same rounded values -> no notification
    store.getState().setHudTelemetry({
      currentSpeedKmh: 72.1,
      speedLimitKmh: 90,
      isSpeeding: false,
      ownProgressSM: 1200.2,
    });
    expect(notifications).toBe(1);

    const alert = {
      memberId: "m-1",
      displayName: "Ana",
      reason: "distance" as const,
      distanceBehindLeaderM: 2500.4,
      stoppedDurationSec: 0,
    };
    store.getState().setLaggingAlert(alert);
    expect(notifications).toBe(2);

    store.getState().setLaggingAlert({ ...alert, distanceBehindLeaderM: 2500.1 });
    expect(notifications).toBe(2);

    store.getState().setLaggingAlert(null);
    expect(notifications).toBe(3);

    store.getState().setIsDriving(false);
    store.getState().setSamplingIntervalMs(30000);
    store.getState().setCameraMode("follow");
    store.getState().setGpsPermissionStatus("unknown");
    store.getState().setChannelConnected(false);
    store.getState().setOwnSeq(0);
    expect(notifications).toBe(3);

    store.getState().setAutoRotateEnabled(true);
    expect(notifications).toBe(4);
    expect(store.getState().autoRotateEnabled).toBe(true);

    // Identical value -> no notification
    store.getState().setAutoRotateEnabled(true);
    expect(notifications).toBe(4);

    // Preserved across endTrip
    store.getState().endTrip();
    expect(store.getState().autoRotateEnabled).toBe(true);

    store.getState().reset();
    expect(store.getState().currentSpeedKmh).toBe(0);
    expect(store.getState().autoRotateEnabled).toBe(false);
    unsub();
  });
});
