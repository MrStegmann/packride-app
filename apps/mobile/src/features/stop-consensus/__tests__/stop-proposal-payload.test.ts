import { describe, expect, it } from "vitest";
import { CreateStopProposalRequestSchema, UuidV4Schema } from "@packride/shared-types";
import {
  buildStopProposalFromPoi,
  buildStopProposalFromRoutePoint,
  estimateExitSM,
  formatProposalErrorMessage,
  generateIdempotencyKey,
} from "../services/stop-proposal-payload.ts";

const GROUP_ID = "660e8400-e29b-41d4-a716-446655440001";
const ROUTE_ID = "550e8400-e29b-41d4-a716-446655440000";

describe("stop-proposal-payload", () => {
  it("generates valid UUID v4 idempotency keys", () => {
    const key = generateIdempotencyKey();
    expect(UuidV4Schema.safeParse(key).success).toBe(true);
  });

  it("estimates exit_s_m from nearest polyline vertex and falls back when empty", () => {
    const polyline = [
      { lat: 36.5, lng: -4.5 },
      { lat: 36.6, lng: -4.5 },
      { lat: 36.7, lng: -4.5 },
    ];
    const cum = [0, 11100, 22200];

    expect(estimateExitSM(36.601, -4.501, polyline, cum, 500)).toBe(11100);
    expect(estimateExitSM(36.601, -4.501, [], [], 500)).toBe(500);
    expect(estimateExitSM(36.601, -4.501, [], [], -20)).toBe(0);
  });

  it("builds a schema-valid proposal from a PoiDTO", () => {
    const payload = buildStopProposalFromPoi({
      groupId: GROUP_ID,
      routeId: ROUTE_ID,
      poi: {
        id: "osm:node/12345",
        category: "fuel",
        name: "Repsol KM 18",
        lat: 36.6012,
        lng: -4.5311,
        exit_s_m: 14500,
        detour_distance_m: 420.4,
        detour_duration_sec: 64.9,
        oneway_opposite: false,
        fuel_prices: null,
      },
    });

    const parsed = CreateStopProposalRequestSchema.safeParse(payload);
    expect(parsed.success).toBe(true);
    expect(payload.detour_distance_m).toBe(420);
    expect(payload.detour_duration_sec).toBe(65);
    expect(payload.exit_s_m).toBe(14500);
  });

  it("builds a schema-valid proposal from a manual RoutePoint (leader add-stop)", () => {
    const polyline = [
      { lat: 36.5, lng: -4.5 },
      { lat: 36.6, lng: -4.5 },
    ];
    const cum = [0, 12000];

    const payload = buildStopProposalFromRoutePoint({
      groupId: GROUP_ID,
      routeId: ROUTE_ID,
      point: {
        lat: 36.599,
        lng: -4.501,
        label: "Mirador del Puerto",
      },
      polyline,
      cumulativeDistances: cum,
      fallbackExitSM: 1000,
    });

    const parsed = CreateStopProposalRequestSchema.safeParse(payload);
    expect(parsed.success).toBe(true);
    expect(payload.category).toBe("rest_area");
    expect(payload.poi_id).toBe("manual:36.59900,-4.50100");
    expect(payload.exit_s_m).toBe(12000);
    expect(payload.detour_distance_m).toBe(0);
    expect(payload.detour_duration_sec).toBe(0);
  });

  it("formats known consensus error codes in Spanish", () => {
    expect(formatProposalErrorMessage("RATE_LIMITED", "fallback")).toContain("3 propuestas");
    expect(formatProposalErrorMessage("INVALID_ROUTE_TRANSITION", "fallback")).toContain("60 segundos");
    expect(formatProposalErrorMessage("FORBIDDEN_COPILOT_VOTE", "fallback")).toContain("copilotos");
    expect(formatProposalErrorMessage("PROPOSAL_ALREADY_CLOSED", "fallback")).toContain("cerrada");
    expect(formatProposalErrorMessage("OTHER", "Mensaje custom")).toBe("Mensaje custom");
  });
});
