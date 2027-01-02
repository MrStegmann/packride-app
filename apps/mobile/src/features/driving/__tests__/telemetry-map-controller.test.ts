import { describe, expect, it, vi } from "vitest";
import type { TelemetryFrameDTO } from "@packride/shared-types";
import {
  TelemetryMapController,
  type RenderedTelemetryLayers,
} from "../services/telemetry-map-controller.ts";

const SELF_ID = "10000000-0000-4000-8000-000000000001";
const PEER_ID = "10000000-0000-4000-8000-000000000002";
const LEADER_ID = "10000000-0000-4000-8000-000000000003";

function makeFrame(overrides: Partial<TelemetryFrameDTO> = {}): TelemetryFrameDTO {
  return {
    member_id: PEER_ID,
    seq: 1,
    lat: 36.505,
    lng: -4.6,
    heading_deg: 0,
    speed_kmh: 72,
    progress_s_m: 500,
    is_driving: true,
    is_off_route: false,
    is_estimated_dead_reckoning: false,
    estimated_range_km: 150,
    ts: "2026-12-30T12:00:00.000Z",
    ...overrides,
  };
}

describe("TelemetryMapController", () => {
  const route = [
    { lat: 36.5, lng: -4.6 },
    { lat: 36.55, lng: -4.6 },
  ];

  it("rejects invalid payloads and discards out-of-order seq packets silently", () => {
    const onRender = vi.fn();
    const controller = new TelemetryMapController({
      selfMemberId: SELF_ID,
      routePolyline: route,
      onRenderLayers: onRender,
      scheduleFrame: (cb) => cb(),
    });

    expect(controller.ingestRawFrame({ invalid: true })).toBe(false);
    expect(controller.ingestFrame(makeFrame({ seq: 5 }), 1000)).toBe(true);
    expect(controller.ingestFrame(makeFrame({ seq: 5 }), 2000)).toBe(false);
    expect(controller.ingestFrame(makeFrame({ seq: 3 }), 3000)).toBe(false);

    const metrics = controller.getMetrics();
    expect(metrics.droppedInvalidCount).toBe(1);
    expect(metrics.droppedOutOfOrderCount).toBe(2);
    expect(controller.getTrack(PEER_ID)?.lastSeq).toBe(5);
  });

  it("applies forward-only culling, layer separation, and peer opacity", () => {
    let lastLayers: RenderedTelemetryLayers | null = null;
    const controller = new TelemetryMapController({
      selfMemberId: SELF_ID,
      peerOpacity: 0.75,
      routePolyline: route,
      onRenderLayers: (l) => {
        lastLayers = l;
      },
      scheduleFrame: (cb) => cb(),
    });

    controller.setMemberDirectory([
      {
        memberId: SELF_ID,
        displayName: "Yo",
        role: "member",
        isCopilot: false,
        isHiddenOnMap: false,
        markerColor: "#1E88E5",
      },
      {
        memberId: LEADER_ID,
        displayName: "Líder",
        role: "leader",
        isCopilot: false,
        isHiddenOnMap: false,
        markerColor: "#E53935",
      },
      {
        memberId: PEER_ID,
        displayName: "Ana",
        role: "member",
        isCopilot: false,
        isHiddenOnMap: false,
        markerColor: "#43A047",
      },
    ]);

    controller.ingestFrame(makeFrame({ member_id: SELF_ID, seq: 1, progress_s_m: 1000 }), 1000);
    // Leader behind self -> culled
    controller.ingestFrame(makeFrame({ member_id: LEADER_ID, seq: 1, progress_s_m: 900 }), 1000);
    // Peer ahead -> visible
    controller.ingestFrame(makeFrame({ member_id: PEER_ID, seq: 1, progress_s_m: 1200 }), 1000);

    expect(lastLayers).not.toBeNull();
    expect(lastLayers!.self.features).toHaveLength(1);
    expect(lastLayers!.self.features[0]!.properties.opacity).toBe(1);
    expect(lastLayers!.leader.features).toHaveLength(0);
    expect(lastLayers!.peers.features).toHaveLength(1);
    expect(lastLayers!.peers.features[0]!.properties.opacity).toBe(0.75);
  });

  it("activates Dead Reckoning at 15s, freezes at 120s, and interpolates smoothly on reconnect", () => {
    const controller = new TelemetryMapController({
      selfMemberId: SELF_ID,
      routePolyline: route,
      scheduleFrame: (cb) => cb(),
    });

    controller.ingestFrame(makeFrame({ member_id: SELF_ID, seq: 1, progress_s_m: 100 }), 0);
    controller.ingestFrame(
      makeFrame({ member_id: PEER_ID, seq: 1, progress_s_m: 200, speed_kmh: 72 }),
      0,
    );

    const layers14 = controller.tick(14_000);
    expect(layers14.peers.features[0]!.properties.connectivityState).toBe("online");

    const layers20 = controller.tick(20_000);
    expect(layers20.peers.features[0]!.properties.connectivityState).toBe("dead_reckoning");
    expect(layers20.peers.features[0]!.properties.statusLabel).toBe(
      "Posición estimada (Sin señal)",
    );

    const layers125 = controller.tick(125_000);
    expect(layers125.peers.features[0]!.properties.connectivityState).toBe("frozen_no_signal");
    expect(layers125.peers.features[0]!.properties.statusLabel).toBe("Sin señal");

    // Reconnect triggers recovery interpolation
    controller.ingestFrame(
      makeFrame({ member_id: PEER_ID, seq: 2, progress_s_m: 2500, lat: 36.522, lng: -4.6 }),
      130_000,
    );
    expect(controller.getTrack(PEER_ID)?.recoveryTransition).not.toBeNull();

    controller.tick(132_000);
    expect(controller.getTrack(PEER_ID)?.recoveryTransition).toBeNull();
    expect(controller.getTrack(PEER_ID)?.connectivityState).toBe("online");
  });

  it("nudges overlapping peer GeoJSON coordinates without moving self or internal track", () => {
    const controller = new TelemetryMapController({
      selfMemberId: SELF_ID,
      routePolyline: route,
      scheduleFrame: (cb) => cb(),
    });

    controller.ingestFrame(
      makeFrame({ member_id: SELF_ID, seq: 1, lat: 36.505, lng: -4.6, progress_s_m: 500 }),
      1000,
    );
    controller.ingestFrame(
      makeFrame({ member_id: PEER_ID, seq: 1, lat: 36.505, lng: -4.6, progress_s_m: 505 }),
      1000,
    );

    const layers = controller.tick(1000);
    const selfCoords = layers.self.features[0]!.geometry.coordinates;
    const peerCoords = layers.peers.features[0]!.geometry.coordinates;
    const peerTrack = controller.getTrack(PEER_ID)!;

    expect(selfCoords).toEqual([-4.6, 36.505]);
    expect(peerCoords[0] !== -4.6 || peerCoords[1] !== 36.505).toBe(true);
    expect(peerTrack.displayLng).toBe(-4.6);
    expect(peerTrack.displayLat).toBe(36.505);
  });

  it("interpolates self marker smoothly between nearby GPS frames", () => {
    const controller = new TelemetryMapController({
      selfMemberId: SELF_ID,
      routePolyline: route,
      scheduleFrame: (cb) => cb(),
    });

    controller.ingestFrame(
      makeFrame({ member_id: SELF_ID, seq: 1, lat: 36.505, lng: -4.6, progress_s_m: 500 }),
      1_000,
    );
    controller.ingestFrame(
      makeFrame({ member_id: SELF_ID, seq: 2, lat: 36.5055, lng: -4.6, progress_s_m: 555 }),
      1_800,
    );

    const mid = controller.tick(2_200);
    const midLat = mid.self.features[0]!.geometry.coordinates[1];
    expect(midLat).toBeGreaterThan(36.505);
    expect(midLat).toBeLessThan(36.5055);

    const done = controller.tick(2_700);
    expect(done.self.features[0]!.geometry.coordinates[1]).toBeCloseTo(36.5055, 6);
    expect(controller.getTrack(SELF_ID)?.recoveryTransition).toBeNull();
  });

  it("excludes selfMemberId from distance lagging alerts and alerts when a peer falls behind leader", () => {
    let lastAlert: unknown = undefined;
    const controller = new TelemetryMapController({
      selfMemberId: SELF_ID,
      laggingThresholdKm: 1,
      routePolyline: route,
      onLaggingAlertChange: (alert) => {
        lastAlert = alert;
      },
      scheduleFrame: (cb) => cb(),
    });

    controller.setMemberDirectory([
      {
        memberId: SELF_ID,
        displayName: "Fran",
        role: "leader",
        isCopilot: false,
        isHiddenOnMap: false,
        markerColor: "#1E88E5",
      },
      {
        memberId: PEER_ID,
        displayName: "Ana",
        role: "member",
        isCopilot: false,
        isHiddenOnMap: false,
        markerColor: "#43A047",
      },
    ]);

    // Fran (self/leader) stopped for 2 minutes with Ana close behind -> no alert
    controller.ingestFrame(makeFrame({ member_id: SELF_ID, seq: 1, speed_kmh: 0, progress_s_m: 1_500 }), 0);
    controller.ingestFrame(makeFrame({ member_id: PEER_ID, seq: 1, speed_kmh: 60, progress_s_m: 1_000 }), 0);
    controller.tick(120_000);
    expect(lastAlert).toBeNull();

    // Ana (peer) falls > 1 km behind leader -> Fran sees Ana's distance alert
    controller.ingestFrame(makeFrame({ member_id: PEER_ID, seq: 2, speed_kmh: 0, progress_s_m: 200 }), 120_000);
    controller.tick(240_000);
    expect(lastAlert).toMatchObject({
      memberId: PEER_ID,
      displayName: "Ana",
      reason: "distance",
    });
  });

  it("suppresses redundant tick emissions when unchanged and reports active animation state", () => {
    const onRender = vi.fn();
    const subscriber = vi.fn();
    const controller = new TelemetryMapController({
      selfMemberId: SELF_ID,
      routePolyline: route,
      onRenderLayers: onRender,
      scheduleFrame: (cb) => cb(),
    });
    const unsub = controller.subscribeRenderLayers(subscriber);

    expect(controller.hasActiveAnimations(1000)).toBe(false);
    expect(controller.hasRemoteTracks()).toBe(false);

    controller.ingestFrame(
      makeFrame({ member_id: SELF_ID, seq: 1, lat: 36.505, lng: -4.6, progress_s_m: 500 }),
      1000,
    );
    expect(onRender).toHaveBeenCalledTimes(1);
    expect(subscriber).toHaveBeenCalledTimes(1);
    expect(controller.hasActiveAnimations(1000)).toBe(false);

    // Repeated idle ticks with no change must not emit again.
    controller.tick(1250);
    controller.tick(1500);
    expect(onRender).toHaveBeenCalledTimes(1);
    expect(subscriber).toHaveBeenCalledTimes(1);

    // A second nearby frame starts self interpolation (active animation).
    controller.ingestFrame(
      makeFrame({ member_id: SELF_ID, seq: 2, lat: 36.5055, lng: -4.6, progress_s_m: 555 }),
      2000,
    );
    expect(controller.hasActiveAnimations(2100)).toBe(true);
    controller.tick(2250);
    expect(subscriber).toHaveBeenCalledTimes(3);

    // Completing interpolation returns controller to idle.
    controller.tick(4000);
    expect(controller.hasActiveAnimations(4000)).toBe(false);

    unsub();
    controller.clear();
    expect(subscriber).toHaveBeenCalledTimes(4); // stopped receiving after unsubscribe
  });

  it("returns the cached layer reference on clean idle ticks and avoids redundant lagging alerts", () => {
    const onLagging = vi.fn();
    const controller = new TelemetryMapController({
      selfMemberId: SELF_ID,
      routePolyline: route,
      onLaggingAlertChange: onLagging,
      scheduleFrame: (cb) => cb(),
    });

    controller.ingestFrame(
      makeFrame({ member_id: SELF_ID, seq: 1, lat: 36.505, lng: -4.6, progress_s_m: 500 }),
      1000,
    );
    expect(onLagging).toHaveBeenCalledTimes(1);
    expect(onLagging).toHaveBeenCalledWith(null);

    const first = controller.tick(1250);
    const second = controller.tick(1500);
    expect(second).toBe(first);
    expect(onLagging).toHaveBeenCalledTimes(1);
  });
});
