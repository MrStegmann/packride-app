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
});
