import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Location from "expo-location";

const mockLocation = vi.hoisted(() => ({
  getForegroundPermissionsAsync: vi.fn(),
  requestForegroundPermissionsAsync: vi.fn(),
  getBackgroundPermissionsAsync: vi.fn(),
  requestBackgroundPermissionsAsync: vi.fn(),
  getLastKnownPositionAsync: vi.fn(),
  getCurrentPositionAsync: vi.fn(),
  watchPositionAsync: vi.fn(),
  startLocationUpdatesAsync: vi.fn(),
  stopLocationUpdatesAsync: vi.fn(),
  watchCallback: null as ((loc: Location.LocationObject) => void) | null,
}));

vi.mock("expo-location", () => ({
  Accuracy: {
    High: 4,
    BestForNavigation: 6,
  },
  getForegroundPermissionsAsync: mockLocation.getForegroundPermissionsAsync,
  requestForegroundPermissionsAsync: mockLocation.requestForegroundPermissionsAsync,
  getBackgroundPermissionsAsync: mockLocation.getBackgroundPermissionsAsync,
  requestBackgroundPermissionsAsync: mockLocation.requestBackgroundPermissionsAsync,
  getLastKnownPositionAsync: mockLocation.getLastKnownPositionAsync,
  getCurrentPositionAsync: mockLocation.getCurrentPositionAsync,
  watchPositionAsync: mockLocation.watchPositionAsync,
  startLocationUpdatesAsync: mockLocation.startLocationUpdatesAsync,
  stopLocationUpdatesAsync: mockLocation.stopLocationUpdatesAsync,
}));

import { LocationService } from "../services/location-service.ts";

const BASE_LAT = 36.7213;
const BASE_LNG = -4.4214;
const METERS_PER_DEG_LAT = 111_320;

function makeLocation(input: {
  lat: number;
  lng: number;
  speedMs: number | null;
  headingDeg?: number;
  timestamp: number;
}): Location.LocationObject {
  return {
    coords: {
      latitude: input.lat,
      longitude: input.lng,
      altitude: 0,
      accuracy: 5,
      altitudeAccuracy: 5,
      heading: input.headingDeg ?? 0,
      speed: input.speedMs,
    },
    timestamp: input.timestamp,
  };
}

function latOffsetMeters(meters: number): number {
  return BASE_LAT + meters / METERS_PER_DEG_LAT;
}

describe("LocationService speed accuracy", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-31T12:00:00.000Z"));

    mockLocation.watchCallback = null;
    mockLocation.getForegroundPermissionsAsync.mockResolvedValue({
      granted: true,
      canAskAgain: true,
    });
    mockLocation.getBackgroundPermissionsAsync.mockResolvedValue({
      granted: false,
      canAskAgain: false,
    });
    mockLocation.getLastKnownPositionAsync.mockResolvedValue(null);
    mockLocation.getCurrentPositionAsync.mockResolvedValue(null);
    mockLocation.watchPositionAsync.mockImplementation(
      async (_opts: unknown, cb: (loc: Location.LocationObject) => void) => {
        mockLocation.watchCallback = cb;
        return { remove: vi.fn() };
      },
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  async function startService() {
    const hudUpdates: Array<{
      currentSpeedKmh: number;
      speedLimitKmh: number;
      isDriving: boolean;
      isSpeeding: boolean;
    }> = [];
    const frames: Array<{ speed_kmh: number; seq: number }> = [];
    const service = new LocationService();

    const started = await service.start({
      memberId: "m-1",
      routePolyline: [
        { lat: BASE_LAT, lng: BASE_LNG },
        { lat: latOffsetMeters(2000), lng: BASE_LNG },
      ],
      callbacks: {
        onFrame: (f) => frames.push({ speed_kmh: f.speed_kmh, seq: f.seq }),
        onHudUpdate: (hud) =>
          hudUpdates.push({
            currentSpeedKmh: hud.currentSpeedKmh,
            speedLimitKmh: hud.speedLimitKmh,
            isDriving: hud.isDriving,
            isSpeeding: hud.isSpeeding,
          }),
        onPermissionChange: vi.fn(),
      },
    });

    expect(started).toBe(true);
    expect(mockLocation.watchCallback).not.toBeNull();
    return { service, hudUpdates, frames, emit: mockLocation.watchCallback! };
  }

  it("snaps speed immediately to 0 when OS reports speed = 0", async () => {
    const { service, hudUpdates, emit } = await startService();
    const t0 = Date.now();

    // Moving at ~60 km/h (16.67 m/s), advancing ~16.7 m per second
    emit(makeLocation({ lat: latOffsetMeters(0), lng: BASE_LNG, speedMs: 16.67, timestamp: t0 }));
    expect(hudUpdates.at(-1)?.currentSpeedKmh).toBe(60);

    vi.advanceTimersByTime(1_000);
    emit(makeLocation({ lat: latOffsetMeters(16.7), lng: BASE_LNG, speedMs: 16.67, timestamp: t0 + 1_000 }));
    expect(hudUpdates.at(-1)?.currentSpeedKmh).toBe(60);

    // Stopped: OS sends speed = 0
    vi.advanceTimersByTime(1_000);
    emit(makeLocation({ lat: latOffsetMeters(16.7), lng: BASE_LNG, speedMs: 0, timestamp: t0 + 2_000 }));
    expect(hudUpdates.at(-1)?.currentSpeedKmh).toBe(0);
    expect(hudUpdates.at(-1)?.isSpeeding).toBe(false);

    service.stop();
  });

  it("overrides stale OS speed (35 km/h / 61 km/h) to 0 when pointer is completely stationary", async () => {
    const { service, hudUpdates, emit } = await startService();
    const t0 = Date.now();

    // Previously moving at 61 km/h
    emit(makeLocation({ lat: latOffsetMeters(0), lng: BASE_LNG, speedMs: 16.95, timestamp: t0 }));
    expect(hudUpdates.at(-1)?.currentSpeedKmh).toBe(61);

    // Pointer stays completely still while OS keeps reporting 61 km/h
    vi.advanceTimersByTime(1_000);
    emit(makeLocation({ lat: latOffsetMeters(0), lng: BASE_LNG, speedMs: 16.95, timestamp: t0 + 1_000 }));

    vi.advanceTimersByTime(1_000);
    emit(makeLocation({ lat: latOffsetMeters(0), lng: BASE_LNG, speedMs: 16.95, timestamp: t0 + 2_000 }));
    expect(hudUpdates.at(-1)?.currentSpeedKmh).toBe(0);

    // Even if OS keeps reporting 35 km/h at the same spot
    vi.advanceTimersByTime(1_000);
    emit(makeLocation({ lat: latOffsetMeters(0), lng: BASE_LNG, speedMs: 9.72, timestamp: t0 + 3_000 }));
    expect(hudUpdates.at(-1)?.currentSpeedKmh).toBe(0);

    service.stop();
  });

  it("resets stale speed to 0 via watchdog when GPS stops sending fixes", async () => {
    const { service, hudUpdates, frames, emit } = await startService();
    const t0 = Date.now();

    emit(makeLocation({ lat: latOffsetMeters(0), lng: BASE_LNG, speedMs: 9.72, timestamp: t0 }));
    expect(hudUpdates.at(-1)?.currentSpeedKmh).toBe(35);

    // Simulate duplicate cached timestamp: must NOT reset the watchdog
    vi.advanceTimersByTime(2_000);
    emit(makeLocation({ lat: latOffsetMeters(0), lng: BASE_LNG, speedMs: 9.72, timestamp: t0 }));
    expect(hudUpdates.at(-1)?.currentSpeedKmh).toBe(35);

    // Advance past STALE_SPEED_TIMEOUT_MS (3.5s) from the original fix
    vi.advanceTimersByTime(2_000);
    expect(hudUpdates.at(-1)?.currentSpeedKmh).toBe(0);
    expect(hudUpdates.at(-1)?.isSpeeding).toBe(false);
    expect(frames.at(-1)?.speed_kmh).toBe(0);

    // No redundant zero broadcasts after speed is already 0
    const frameCountAfterZero = frames.length;
    vi.advanceTimersByTime(5_000);
    expect(frames.length).toBe(frameCountAfterZero);

    service.stop();
  });

  it("ignores stale speed from an old cached initial fix", async () => {
    const now = Date.now();
    mockLocation.getLastKnownPositionAsync.mockResolvedValue(
      makeLocation({
        lat: latOffsetMeters(0),
        lng: BASE_LNG,
        speedMs: 16.95, // 61 km/h from 6 seconds ago
        timestamp: now - 6_000,
      }),
    );

    const { service, hudUpdates } = await startService();
    expect(hudUpdates.at(-1)?.currentSpeedKmh).toBe(0);

    service.stop();
  });

  it("does not freeze previous speed when coords.speed becomes null", async () => {
    const { service, hudUpdates, emit } = await startService();
    const t0 = Date.now();

    emit(makeLocation({ lat: latOffsetMeters(0), lng: BASE_LNG, speedMs: 10, timestamp: t0 }));
    expect(hudUpdates.at(-1)?.currentSpeedKmh).toBe(36);

    // Next fix has speed = null and same position -> displacement fallback computes 0
    vi.advanceTimersByTime(1_000);
    emit(makeLocation({ lat: latOffsetMeters(0), lng: BASE_LNG, speedMs: null, timestamp: t0 + 1_000 }));
    expect(hudUpdates.at(-1)?.currentSpeedKmh).toBe(0);

    service.stop();
  });

  it("attaches watcher immediately even when getCurrentPositionAsync hangs after cold start", async () => {
    mockLocation.getLastKnownPositionAsync.mockResolvedValue(null);
    mockLocation.getCurrentPositionAsync.mockImplementation(
      () => new Promise<Location.LocationObject | null>(() => undefined),
    );

    const { service, hudUpdates, frames, emit } = await startService();
    const t0 = Date.now();

    emit(makeLocation({ lat: latOffsetMeters(0), lng: BASE_LNG, speedMs: 8, timestamp: t0 }));
    expect(frames.length).toBe(1);
    expect(hudUpdates.at(-1)?.currentSpeedKmh).toBe(29);

    service.stop();
  });

  it("updates HUD speed limit and speeding state immediately when updateRoadMeta is called", async () => {
    const { service, hudUpdates, emit } = await startService();
    const t0 = Date.now();

    emit(makeLocation({ lat: latOffsetMeters(0), lng: BASE_LNG, speedMs: 12, timestamp: t0 })); // ~43 km/h
    expect(hudUpdates.at(-1)?.speedLimitKmh).toBe(90);
    expect(hudUpdates.at(-1)?.isSpeeding).toBe(false);

    service.updateRoadMeta({ maxspeedKmh: 30, roadClass: "residential" });
    expect(hudUpdates.at(-1)?.speedLimitKmh).toBe(30);
    expect(hudUpdates.at(-1)?.isSpeeding).toBe(true);

    service.updateRoadMeta({ maxspeedKmh: null, roadClass: "motorway" });
    expect(hudUpdates.at(-1)?.speedLimitKmh).toBe(120);
    expect(hudUpdates.at(-1)?.isSpeeding).toBe(false);

    service.stop();
  });

  it("updates emitted telemetry_frame estimated_range_km via setEstimatedRangeKm and accepts null", async () => {
    const emittedFrames: Array<{ estimated_range_km?: number | null }> = [];
    const service = new LocationService();

    const started = await service.start({
      memberId: "m-1",
      routePolyline: [
        { lat: BASE_LAT, lng: BASE_LNG },
        { lat: latOffsetMeters(2000), lng: BASE_LNG },
      ],
      estimatedRangeKm: 250,
      callbacks: {
        onFrame: (f) => emittedFrames.push({ estimated_range_km: f.estimated_range_km }),
        onHudUpdate: vi.fn(),
        onPermissionChange: vi.fn(),
      },
    });
    expect(started).toBe(true);

    const t0 = Date.now();
    mockLocation.watchCallback?.(
      makeLocation({ lat: latOffsetMeters(0), lng: BASE_LNG, speedMs: 0, timestamp: t0 }),
    );
    expect(emittedFrames.at(-1)?.estimated_range_km).toBe(250);

    service.setEstimatedRangeKm(187.4);
    mockLocation.watchCallback?.(
      makeLocation({ lat: latOffsetMeters(10), lng: BASE_LNG, speedMs: 10, timestamp: t0 + 1_000 }),
    );
    expect(emittedFrames.at(-1)?.estimated_range_km).toBe(187.4);

    service.setEstimatedRangeKm(null);
    mockLocation.watchCallback?.(
      makeLocation({ lat: latOffsetMeters(20), lng: BASE_LNG, speedMs: 10, timestamp: t0 + 2_000 }),
    );
    expect(emittedFrames.at(-1)?.estimated_range_km).toBeNull();

    service.stop();
  });
});
