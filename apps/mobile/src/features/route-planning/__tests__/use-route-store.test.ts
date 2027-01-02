import { describe, expect, it, vi } from "vitest";

vi.mock("../../auth/services/supabase-client.ts", () => ({
  getSupabaseClient: () => ({}),
}));

import { DEFAULT_ROUTE_OPTIONS, type GroupRouteDTO } from "@packride/shared-types";
import {
  GroupRouteServiceError,
  type GroupRouteService,
} from "../services/group-route-service.ts";
import { RouteProxyError, type RouteProxyClient } from "../services/route-proxy-client.ts";
import { createRouteStore } from "../store/use-route-store.ts";

const GROUP_ID = "11111111-1111-4111-8111-111111111111";
const ROUTE_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";

function makeSavedRoute(overrides: Partial<GroupRouteDTO> = {}): GroupRouteDTO {
  return {
    id: ROUTE_ID,
    group_id: GROUP_ID,
    status: "planning",
    options: { ...DEFAULT_ROUTE_OPTIONS },
    origin: { lat: 36.5417, lng: -4.6247, label: "Fuengirola" },
    destination: { lat: 36.7213, lng: -4.4214, label: "Málaga" },
    waypoints: [],
    polyline: "encoded_poly6",
    distance_m: 32400,
    eta_sec: 1920,
    degraded: false,
    unapplied_exclusions: [],
    provider: "valhalla",
    updated_by: USER_ID,
    created_at: "2026-12-30T10:00:00Z",
    updated_at: "2026-12-30T10:00:00Z",
    ...overrides,
  };
}

function makeDeps() {
  const proxyClient: RouteProxyClient = {
    calculateRoute: vi.fn(async () => ({
      polyline: "encoded_poly6",
      distance_m: 32400,
      eta_sec: 1920,
      provider: "valhalla" as const,
      degraded: false,
      unapplied_exclusions: [],
      cache_hit: false,
    })),
    calculateRouteDistances: vi.fn(async (payload: { targets: Array<{ id: string }> }) => ({
      results: payload.targets.map((t) => ({
        id: t.id,
        distance_m: 1000,
        duration_sec: 90,
      })),
      provider: "valhalla" as const,
      degraded: false,
      cache_hit: false,
    })),
    searchPlaces: vi.fn(async () => ({ results: [], cache_hit: false })),
  };
  const routeService: GroupRouteService = {
    getActiveRoute: vi.fn(async () => null),
    savePlanningRoute: vi.fn(async () => makeSavedRoute()),
    startGroupRoute: vi.fn(async () => makeSavedRoute({ status: "driving" })),
    completeGroupRoute: vi.fn(async () => makeSavedRoute({ status: "completed" })),
  };
  const downloadOfflineCorridor = vi.fn(async () => undefined);
  return { proxyClient, routeService, downloadOfflineCorridor };
}

describe("useRouteStore", () => {
  it("initializes all exclusions to false", () => {
    const store = createRouteStore(makeDeps());
    expect(store.getState().options).toEqual({
      avoid_tolls: false,
      avoid_highways: false,
    });
  });

  it("auto-saves route and updates degraded banner on fallback response", async () => {
    const deps = makeDeps();
    vi.mocked(deps.proxyClient.calculateRoute).mockResolvedValueOnce({
      polyline: "osrm_poly6",
      distance_m: 34100,
      eta_sec: 2050,
      provider: "osrm",
      degraded: true,
      unapplied_exclusions: ["avoid_highways"],
      cache_hit: false,
    });
    vi.mocked(deps.routeService.savePlanningRoute).mockResolvedValueOnce(
      makeSavedRoute({
        polyline: "osrm_poly6",
        distance_m: 34100,
        eta_sec: 2050,
        provider: "osrm",
        degraded: true,
        unapplied_exclusions: ["avoid_highways"],
      }),
    );

    const store = createRouteStore(deps);
    store.getState().setContext(GROUP_ID, USER_ID);
    store.getState().setOrigin({ lat: 36.5417, lng: -4.6247, label: "Fuengirola" });
    store.getState().setDestination({ lat: 36.7213, lng: -4.4214, label: "Málaga" });
    store.getState().toggleExclusion("avoid_highways");

    await store.getState().recalculateRoute();

    const state = store.getState();
    expect(deps.routeService.savePlanningRoute).toHaveBeenCalledTimes(1);
    expect(state.degraded).toBe(true);
    expect(state.unappliedExclusions).toEqual(["avoid_highways"]);
    expect(state.provider).toBe("osrm");
  });

  it("adds, reorders, and removes waypoints", () => {
    const store = createRouteStore(makeDeps());
    store.getState().addWaypoint({ lat: 36.6, lng: -4.5, label: "Stop A" });
    store.getState().addWaypoint({ lat: 36.65, lng: -4.45, label: "Stop B" });

    expect(store.getState().waypoints.map((w) => [w.order, w.label])).toEqual([
      [1, "Stop A"],
      [2, "Stop B"],
    ]);

    store.getState().moveWaypoint(1, 0);
    expect(store.getState().waypoints.map((w) => [w.order, w.label])).toEqual([
      [1, "Stop B"],
      [2, "Stop A"],
    ]);

    const removeId = store.getState().waypoints[0]!.id;
    store.getState().removeWaypoint(removeId);
    expect(store.getState().waypoints.map((w) => [w.order, w.label])).toEqual([
      [1, "Stop A"],
    ]);
  });

  it("updates an existing waypoint in place without changing id or order", () => {
    const store = createRouteStore(makeDeps());
    store.getState().addWaypoint({ lat: 36.6, lng: -4.5, label: "Stop A" });
    store.getState().addWaypoint({ lat: 36.65, lng: -4.45, label: "Stop B" });

    const targetId = store.getState().waypoints[0]!.id;
    store.getState().updateWaypoint(targetId, {
      lat: 36.6123,
      lng: -4.5123,
      label: "Stop A moved",
    });

    expect(store.getState().waypoints).toEqual([
      {
        id: targetId,
        order: 1,
        lat: 36.6123,
        lng: -4.5123,
        label: "Stop A moved",
      },
      expect.objectContaining({
        order: 2,
        lat: 36.65,
        lng: -4.45,
        label: "Stop B",
      }),
    ]);
  });

  it("preserves last valid route when routing proxy fails with 502", async () => {
    const deps = makeDeps();
    const store = createRouteStore(deps);
    store.getState().setContext(GROUP_ID, USER_ID);
    store.getState().applySyncedRoute(makeSavedRoute());

    vi.mocked(deps.proxyClient.calculateRoute).mockRejectedValueOnce(
      new RouteProxyError("UPSTREAM_ROUTING_ERROR", "Upstream failed", 502),
    );

    await store.getState().recalculateRoute();

    const state = store.getState();
    expect(state.polyline).toBe("encoded_poly6");
    expect(state.distanceM).toBe(32400);
    expect(state.errorCode).toBe("UPSTREAM_ROUTING_ERROR");
  });

  it("handles 403 FORBIDDEN_NOT_LEADER without corrupting synced route", async () => {
    const deps = makeDeps();
    const store = createRouteStore(deps);
    store.getState().setContext(GROUP_ID, USER_ID);
    store.getState().applySyncedRoute(makeSavedRoute());

    vi.mocked(deps.routeService.savePlanningRoute).mockRejectedValueOnce(
      new GroupRouteServiceError("FORBIDDEN_NOT_LEADER", "Not leader"),
    );

    await store.getState().recalculateRoute();

    expect(store.getState().errorCode).toBe("FORBIDDEN_NOT_LEADER");
    expect(store.getState().polyline).toBe("encoded_poly6");
    expect(store.getState().status).toBe("planning");
  });

  it("transitions to driving and triggers non-blocking offline corridor download", async () => {
    const deps = makeDeps();
    const store = createRouteStore(deps);
    store.getState().setContext(GROUP_ID, USER_ID);
    store.getState().applySyncedRoute(makeSavedRoute());

    const ok = await store.getState().startTrip();
    expect(ok).toBe(true);
    expect(store.getState().status).toBe("driving");
    expect(deps.downloadOfflineCorridor).toHaveBeenCalledWith("encoded_poly6", ROUTE_ID);
  });

  it("allows leader to toggle route exclusions while driving and recalculates", async () => {
    const deps = makeDeps();
    vi.mocked(deps.routeService.savePlanningRoute).mockResolvedValueOnce(
      makeSavedRoute({
        status: "driving",
        options: { avoid_tolls: true, avoid_highways: true },
        polyline: "no_toll_no_highway_poly6",
        distance_m: 41200,
        eta_sec: 2700,
      }),
    );

    const store = createRouteStore(deps);
    store.getState().setContext(GROUP_ID, USER_ID);
    store.getState().applySyncedRoute(makeSavedRoute({ status: "driving" }));

    store.getState().toggleExclusion("avoid_tolls");
    store.getState().toggleExclusion("avoid_highways");
    await store.getState().recalculateRoute();

    expect(deps.proxyClient.calculateRoute).toHaveBeenCalledWith(
      expect.objectContaining({
        options: { avoid_tolls: true, avoid_highways: true },
      }),
    );
    expect(deps.routeService.savePlanningRoute).toHaveBeenCalledTimes(1);
    expect(store.getState().status).toBe("driving");
    expect(store.getState().options).toEqual({
      avoid_tolls: true,
      avoid_highways: true,
    });
    expect(store.getState().polyline).toBe("no_toll_no_highway_poly6");
  });

  it("allows leader to change destination and add waypoints while driving without blocking", async () => {
    const deps = makeDeps();
    const newDest = { lat: 36.51, lng: -4.88, label: "Marbella" };
    const stopPoint = { lat: 36.6, lng: -4.55, label: "Torremolinos" };
    vi.mocked(deps.routeService.savePlanningRoute).mockResolvedValueOnce(
      makeSavedRoute({
        status: "driving",
        destination: newDest,
        waypoints: [{ id: "wp-1", order: 1, ...stopPoint }],
        polyline: "updated_driving_poly6",
        distance_m: 45000,
        eta_sec: 2400,
      }),
    );

    const store = createRouteStore(deps);
    store.getState().setContext(GROUP_ID, USER_ID);
    store.getState().applySyncedRoute(makeSavedRoute({ status: "driving" }));

    store.getState().setDestination(newDest);
    store.getState().addWaypoint(stopPoint);
    await store.getState().recalculateRoute();

    expect(deps.routeService.savePlanningRoute).toHaveBeenCalledTimes(1);
    expect(store.getState().status).toBe("driving");
    expect(store.getState().destination).toEqual(newDest);
    expect(store.getState().waypoints).toHaveLength(1);
    expect(store.getState().polyline).toBe("updated_driving_poly6");
  });

  it("completes an active trip early and resets route state cleanly", async () => {
    const deps = makeDeps();
    const store = createRouteStore(deps);
    store.getState().setContext(GROUP_ID, USER_ID);
    store.getState().applySyncedRoute(makeSavedRoute({ status: "driving" }));

    const ok = await store.getState().endTrip();

    expect(ok).toBe(true);
    expect(deps.routeService.completeGroupRoute).toHaveBeenCalledWith(ROUTE_ID);
    expect(store.getState().routeId).toBeNull();
    expect(store.getState().status).toBe("planning");
    expect(store.getState().groupId).toBe(GROUP_ID);
    expect(store.getState().currentUserId).toBe(USER_ID);
  });

  it("still resets local route state if completeGroupRoute fails", async () => {
    const deps = makeDeps();
    vi.mocked(deps.routeService.completeGroupRoute).mockRejectedValueOnce(
      new GroupRouteServiceError("VALIDATION_ERROR", "Network error"),
    );

    const store = createRouteStore(deps);
    store.getState().setContext(GROUP_ID, USER_ID);
    store.getState().applySyncedRoute(makeSavedRoute({ status: "driving" }));

    const ok = await store.getState().endTrip();

    expect(ok).toBe(false);
    expect(store.getState().routeId).toBeNull();
    expect(store.getState().status).toBe("planning");
    expect(store.getState().groupId).toBe(GROUP_ID);
  });

  it("saves route first if startTrip is called with a calculated polyline and null routeId", async () => {
    const deps = makeDeps();
    const store = createRouteStore(deps);
    store.getState().setContext(GROUP_ID, USER_ID);
    store.getState().setOrigin({ lat: 36.5417, lng: -4.6247, label: "Fuengirola" });
    store.getState().setDestination({ lat: 36.7213, lng: -4.4214, label: "Málaga" });
    store.setState({
      routeId: null,
      polyline: "encoded_poly6",
      distanceM: 32400,
      etaSec: 1920,
      provider: "valhalla",
    });

    const ok = await store.getState().startTrip();

    expect(ok).toBe(true);
    expect(deps.routeService.savePlanningRoute).toHaveBeenCalledTimes(1);
    expect(deps.routeService.startGroupRoute).toHaveBeenCalledWith(ROUTE_ID);
    expect(store.getState().status).toBe("driving");
  });

  it("ignores stale driving route returned by loadActiveRoute while endTrip is in flight", async () => {
    const deps = makeDeps();
    let resolveComplete!: (value: GroupRouteDTO) => void;
    vi.mocked(deps.routeService.completeGroupRoute).mockReturnValueOnce(
      new Promise<GroupRouteDTO>((resolve) => {
        resolveComplete = resolve;
      }),
    );
    vi.mocked(deps.routeService.getActiveRoute).mockResolvedValueOnce(
      makeSavedRoute({ status: "driving" }),
    );

    const store = createRouteStore(deps);
    store.getState().setContext(GROUP_ID, USER_ID);
    store.getState().applySyncedRoute(makeSavedRoute({ status: "driving" }));

    const endPromise = store.getState().endTrip();
    expect(store.getState().isEnding).toBe(true);

    await store.getState().loadActiveRoute(GROUP_ID);
    expect(deps.routeService.getActiveRoute).not.toHaveBeenCalled();

    resolveComplete(makeSavedRoute({ status: "completed" }));
    const ok = await endPromise;

    expect(ok).toBe(true);
    expect(store.getState().isEnding).toBe(false);
    expect(store.getState().status).toBe("planning");
    expect(store.getState().routeId).toBeNull();
  });

  it("reroutes from live GPS origin while keeping destination fixed and immutable", async () => {
    const deps = makeDeps();
    const fixedDest = { lat: 36.7213, lng: -4.4214, label: "Málaga" };
    const gpsOrigin = { lat: 36.59, lng: -4.55, label: "Mi ubicación actual" };

    vi.mocked(deps.proxyClient.calculateRoute).mockResolvedValueOnce({
      polyline: "rerouted_poly6",
      distance_m: 18500,
      eta_sec: 1200,
      provider: "valhalla",
      degraded: false,
      unapplied_exclusions: [],
      cache_hit: false,
    });

    const store = createRouteStore(deps);
    store.getState().setContext(GROUP_ID, USER_ID);
    store.getState().applySyncedRoute(
      makeSavedRoute({
        status: "driving",
        destination: fixedDest,
      }),
    );

    const ok = await store.getState().rerouteFromGps(gpsOrigin, { headingDeg: 185 });

    expect(ok).toBe(true);
    expect(deps.proxyClient.calculateRoute).toHaveBeenCalledWith(
      expect.objectContaining({
        origin: gpsOrigin,
        destination: fixedDest,
        mode: "detour_check",
        origin_heading_deg: 185,
      }),
    );
    expect(deps.routeService.savePlanningRoute).not.toHaveBeenCalled();
    expect(store.getState().origin).toEqual(gpsOrigin);
    expect(store.getState().destination).toEqual(fixedDest);
    expect(store.getState().polyline).toBe("rerouted_poly6");
    expect(store.getState().isRerouting).toBe(false);
  });

  it("discards stale GPS reroute if destination changes while request is in flight", async () => {
    const deps = makeDeps();
    const originalDest = { lat: 36.7213, lng: -4.4214, label: "Málaga" };
    const newDest = { lat: 36.51, lng: -4.88, label: "Marbella" };

    let resolveRoute!: (value: Awaited<ReturnType<RouteProxyClient["calculateRoute"]>>) => void;
    vi.mocked(deps.proxyClient.calculateRoute).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRoute = resolve;
      }),
    );

    const store = createRouteStore(deps);
    store.getState().setContext(GROUP_ID, USER_ID);
    store.getState().applySyncedRoute(
      makeSavedRoute({
        status: "driving",
        destination: originalDest,
      }),
    );

    const reroutePromise = store
      .getState()
      .rerouteFromGps({ lat: 36.59, lng: -4.55, label: "Mi ubicación actual" });

    store.getState().setDestination(newDest);

    resolveRoute({
      polyline: "stale_reroute_poly6",
      distance_m: 18500,
      eta_sec: 1200,
      provider: "valhalla",
      degraded: false,
      unapplied_exclusions: [],
      cache_hit: false,
    });

    const ok = await reroutePromise;
    expect(ok).toBe(false);
    expect(store.getState().destination).toEqual(newDest);
    expect(store.getState().polyline).toBe("encoded_poly6");
    expect(store.getState().isRerouting).toBe(false);
  });

  it("resets active route when applySyncedRoute receives status completed", () => {
    const store = createRouteStore(makeDeps());
    store.getState().setContext(GROUP_ID, USER_ID);
    store.getState().applySyncedRoute(makeSavedRoute({ status: "driving" }));

    store.getState().applySyncedRoute(makeSavedRoute({ status: "completed" }));

    const state = store.getState();
    expect(state.routeId).toBeNull();
    expect(state.status).toBe("planning");
    expect(state.origin).toBeNull();
    expect(state.destination).toBeNull();
    expect(state.waypoints).toEqual([]);
    expect(state.polyline).toBeNull();
    expect(state.distanceM).toBeNull();
    expect(state.etaSec).toBeNull();
    expect(state.groupId).toBe(GROUP_ID);
    expect(state.currentUserId).toBe(USER_ID);
  });

  it("ignores stale completed event for a different routeId", () => {
    const store = createRouteStore(makeDeps());
    store.getState().setContext(GROUP_ID, USER_ID);
    store.getState().applySyncedRoute(makeSavedRoute({ id: ROUTE_ID, status: "driving" }));

    store.getState().applySyncedRoute(
      makeSavedRoute({
        id: "99999999-9999-4999-8999-999999999999",
        status: "completed",
      }),
    );

    expect(store.getState().routeId).toBe(ROUTE_ID);
    expect(store.getState().status).toBe("driving");
    expect(store.getState().polyline).toBe("encoded_poly6");
  });

  it("clears persisted active route when loadActiveRoute returns null, but preserves unsaved local draft", async () => {
    const deps = makeDeps();
    vi.mocked(deps.routeService.getActiveRoute).mockResolvedValue(null);

    const store = createRouteStore(deps);
    store.getState().setContext(GROUP_ID, USER_ID);
    store.getState().applySyncedRoute(makeSavedRoute({ status: "driving" }));

    await store.getState().loadActiveRoute(GROUP_ID);
    expect(store.getState().routeId).toBeNull();
    expect(store.getState().polyline).toBeNull();
    expect(store.getState().status).toBe("planning");

    // Unsaved local draft (routeId === null) must not be wiped.
    store.getState().setOrigin({ lat: 36.5417, lng: -4.6247, label: "Fuengirola" });
    store.getState().setDestination({ lat: 36.7213, lng: -4.4214, label: "Málaga" });
    await store.getState().loadActiveRoute(GROUP_ID);
    expect(store.getState().origin?.label).toBe("Fuengirola");
    expect(store.getState().destination?.label).toBe("Málaga");
  });

  it("notifies onRouteCompleted and onActiveRouteCleared from subscribeToGroupRoute", async () => {
    const deps = makeDeps();
    let emitRoute!: (route: GroupRouteDTO) => void;
    let emitRefresh!: () => void;
    const unsubscribe = vi.fn();

    const store = createRouteStore({
      ...deps,
      realtimeManager: {
        subscribe(_groupId, onRouteChange, onNeedsRefresh) {
          emitRoute = onRouteChange;
          emitRefresh = onNeedsRefresh!;
          return { unsubscribe };
        },
      },
    });

    const onRouteCompleted = vi.fn();
    const onActiveRouteCleared = vi.fn();
    store.getState().setContext(GROUP_ID, USER_ID);
    store.getState().applySyncedRoute(makeSavedRoute({ status: "driving" }));

    const unsub = store.getState().subscribeToGroupRoute(GROUP_ID, {
      onRouteCompleted,
      onActiveRouteCleared,
    });

    emitRoute(makeSavedRoute({ status: "completed" }));
    expect(onRouteCompleted).toHaveBeenCalledTimes(1);
    expect(store.getState().routeId).toBeNull();
    expect(store.getState().polyline).toBeNull();

    // Now simulate reconnect refresh returning null when a route was previously active.
    store.getState().applySyncedRoute(makeSavedRoute({ status: "driving" }));
    vi.mocked(deps.routeService.getActiveRoute).mockResolvedValueOnce(null);
    emitRefresh();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(onActiveRouteCleared).toHaveBeenCalledTimes(1);
    expect(store.getState().routeId).toBeNull();
    unsub();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});
