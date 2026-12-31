import { describe, expect, it, vi } from "vitest";
import { LiveRouteRerouter } from "../services/live-route-rerouter.ts";

describe("LiveRouteRerouter", () => {
  const straightNorth = [
    { lat: 36.5, lng: -4.6 },
    { lat: 36.51, lng: -4.6 },
    { lat: 36.52, lng: -4.6 },
  ];
  const fixedDestination = { lat: 36.52, lng: -4.6 };

  it("does not reroute when driver is within off-route threshold", async () => {
    const onReroute = vi.fn(async () => true);
    const rerouter = new LiveRouteRerouter({ onReroute, cooldownMs: 10_000 });
    rerouter.updateRoute({ destination: fixedDestination, polyline: straightNorth });

    const triggered = await rerouter.handleGpsLocation({ lat: 36.505, lng: -4.6 }, 1000);

    expect(triggered).toBe(false);
    expect(onReroute).not.toHaveBeenCalled();
  });

  it("reroutes using live GPS origin when driver deviates beyond threshold", async () => {
    const onReroute = vi.fn(async () => true);
    const onReroutingChange = vi.fn();
    const rerouter = new LiveRouteRerouter({
      onReroute,
      onReroutingChange,
      offRouteThresholdM: 50,
      cooldownMs: 10_000,
    });
    rerouter.updateRoute({ destination: fixedDestination, polyline: straightNorth });

    // ~90 m east of the route
    const offRoutePoint = { lat: 36.505, lng: -4.599 };
    const triggered = await rerouter.handleGpsLocation(offRoutePoint, 20_000);

    expect(triggered).toBe(true);
    expect(onReroute).toHaveBeenCalledWith({
      lat: offRoutePoint.lat,
      lng: offRoutePoint.lng,
      label: "Mi ubicación actual",
    });
    expect(onReroutingChange).toHaveBeenNthCalledWith(1, true);
    expect(onReroutingChange).toHaveBeenNthCalledWith(2, false);
  });

  it("respects cooldown and in-flight guard between reroute attempts", async () => {
    let resolveReroute!: (ok: boolean) => void;
    const onReroute = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          resolveReroute = resolve;
        }),
    );
    const rerouter = new LiveRouteRerouter({
      onReroute,
      offRouteThresholdM: 50,
      cooldownMs: 10_000,
    });
    rerouter.updateRoute({ destination: fixedDestination, polyline: straightNorth });

    const offRoutePoint = { lat: 36.505, lng: -4.599 };
    const first = rerouter.handleGpsLocation(offRoutePoint, 20_000);
    const whileInFlight = await rerouter.handleGpsLocation(offRoutePoint, 25_000);
    expect(whileInFlight).toBe(false);

    resolveReroute(true);
    expect(await first).toBe(true);

    const duringCooldown = await rerouter.handleGpsLocation(offRoutePoint, 29_000);
    expect(duringCooldown).toBe(false);
    expect(onReroute).toHaveBeenCalledTimes(1);

    // After cooldown expires, reroutes again if still off route
    const afterCooldown = rerouter.handleGpsLocation(offRoutePoint, 31_000);
    resolveReroute(true);
    expect(await afterCooldown).toBe(true);
    expect(onReroute).toHaveBeenCalledTimes(2);
  });

  it("reroutes immediately when a destination exists without an active polyline", async () => {
    const onReroute = vi.fn(async () => true);
    const rerouter = new LiveRouteRerouter({ onReroute, cooldownMs: 10_000 });
    rerouter.updateRoute({ destination: fixedDestination, polyline: [] });

    const triggered = await rerouter.handleGpsLocation({ lat: 36.5, lng: -4.6 }, 1_000);
    expect(triggered).toBe(true);
    expect(onReroute).toHaveBeenCalledTimes(1);
  });

  it("discards in-flight result and resets cooldown when fixed destination changes", async () => {
    let resolveFirst!: (ok: boolean) => void;
    const onReroute = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce(true);

    const rerouter = new LiveRouteRerouter({ onReroute, cooldownMs: 10_000 });
    rerouter.updateRoute({ destination: fixedDestination, polyline: straightNorth });

    const offRoutePoint = { lat: 36.505, lng: -4.599 };
    const firstPromise = rerouter.handleGpsLocation(offRoutePoint, 20_000);

    // Destination changes while first request is still in flight
    rerouter.updateRoute({
      destination: { lat: 36.7, lng: -4.4 },
      polyline: straightNorth,
    });

    resolveFirst(true);
    expect(await firstPromise).toBe(false);
  });

  it("requires consecutive confirmation for parallel road (~36 m) and resets on recovery", async () => {
    const onReroute = vi.fn(async () => true);
    const rerouter = new LiveRouteRerouter({
      onReroute,
      cooldownMs: 10_000,
    });
    rerouter.updateRoute({ destination: fixedDestination, polyline: straightNorth });

    // ~36 m east of straightNorth (parallel road across a river)
    const parallelPoint = { lat: 36.505, lng: -4.5996 };
    const meta = { headingDeg: 0, speedKmh: 60, accuracyM: 5 };

    // First fix buffers off-route state without triggering a spurious reroute
    expect(await rerouter.handleGpsLocation(parallelPoint, 20_000, meta)).toBe(false);
    expect(onReroute).not.toHaveBeenCalled();

    // Returning on-route resets consecutive counter
    expect(await rerouter.handleGpsLocation({ lat: 36.505, lng: -4.6 }, 21_000, meta)).toBe(
      false,
    );
    expect(await rerouter.handleGpsLocation(parallelPoint, 22_000, meta)).toBe(false);
    expect(onReroute).not.toHaveBeenCalled();

    // Second consecutive fix on the parallel road triggers reroute with travel heading
    expect(await rerouter.handleGpsLocation(parallelPoint, 23_000, meta)).toBe(true);
    expect(onReroute).toHaveBeenCalledTimes(1);
    expect(onReroute).toHaveBeenCalledWith(
      {
        lat: parallelPoint.lat,
        lng: parallelPoint.lng,
        label: "Mi ubicación actual",
      },
      {
        headingDeg: 0,
        speedKmh: 60,
        accuracyM: 5,
      },
    );
  });

  it("detects wrong-way parallel road via heading divergence after confirmation", async () => {
    const onReroute = vi.fn(async () => true);
    const rerouter = new LiveRouteRerouter({
      onReroute,
      cooldownMs: 10_000,
    });
    rerouter.updateRoute({ destination: fixedDestination, polyline: straightNorth });

    // ~18 m east of route, heading south (180° opposite to route heading 0°)
    const oppositePoint = { lat: 36.505, lng: -4.5998 };
    const wrongWayMeta = { headingDeg: 180, speedKmh: 50, accuracyM: 5 };

    expect(await rerouter.handleGpsLocation(oppositePoint, 20_000, wrongWayMeta)).toBe(false);
    expect(await rerouter.handleGpsLocation(oppositePoint, 21_000, wrongWayMeta)).toBe(true);
    expect(onReroute).toHaveBeenCalledTimes(1);
    expect(onReroute).toHaveBeenCalledWith(
      {
        lat: oppositePoint.lat,
        lng: oppositePoint.lng,
        label: "Mi ubicación actual",
      },
      {
        headingDeg: 180,
        speedKmh: 50,
        accuracyM: 5,
      },
    );
  });

  it("omits unreliable heading when vehicle is stationary during reroute", async () => {
    const onReroute = vi.fn(async () => true);
    const rerouter = new LiveRouteRerouter({
      onReroute,
      offRouteThresholdM: 50,
      cooldownMs: 10_000,
    });
    rerouter.updateRoute({ destination: fixedDestination, polyline: straightNorth });

    const offRoutePoint = { lat: 36.505, lng: -4.599 };
    const stationaryMeta = { headingDeg: 0, speedKmh: 2, accuracyM: 5 };

    expect(await rerouter.handleGpsLocation(offRoutePoint, 20_000, stationaryMeta)).toBe(true);
    expect(onReroute).toHaveBeenCalledWith({
      lat: offRoutePoint.lat,
      lng: offRoutePoint.lng,
      label: "Mi ubicación actual",
    });
  });
});
