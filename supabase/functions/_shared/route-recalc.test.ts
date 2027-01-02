import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  ROUTE_RECALC_FAILED_MESSAGE,
  type StopProposalDTO,
} from "@packride/shared-types";
import {
  recalculateRouteAfterApproval,
  type ComputedRouteResult,
  type GroupRouteRecalcSnapshot,
} from "./route-recalc.ts";
import { createSafeLogger } from "./safe-logger.ts";

const GROUP_ID = "660e8400-e29b-41d4-a716-446655440001";
const ROUTE_ID = "550e8400-e29b-41d4-a716-446655440000";
const MEMBER_ID = "770e8400-e29b-41d4-a716-446655440002";
const USER_ID = "880e8400-e29b-41d4-a716-446655440003";
const PROPOSAL_ID = "990e8400-e29b-41d4-a716-446655440004";
const IDEMP_KEY = "aa0e8400-e29b-41d4-a716-446655440005";

function makeProposal(overrides: Partial<StopProposalDTO> = {}): StopProposalDTO {
  return {
    id: PROPOSAL_ID,
    group_id: GROUP_ID,
    route_id: ROUTE_ID,
    proposed_by_member_id: MEMBER_ID,
    proposed_by_user_id: USER_ID,
    idempotency_key: IDEMP_KEY,
    category: "fuel",
    poi_id: "osm:node/123456789",
    label: "Repsol KM 18",
    lat: 36.6012,
    lng: -4.5311,
    exit_s_m: 14500,
    detour_distance_m: 420,
    detour_duration_sec: 65,
    eligible_voters_count: 4,
    status: "approved",
    recalc_status: "pending",
    waypoint_inserted: true,
    created_at: "2027-01-02T15:00:00.000Z",
    expires_at: "2027-01-02T15:00:10.000Z",
    closed_at: "2027-01-02T15:00:05.000Z",
    updated_at: "2027-01-02T15:00:05.000Z",
    ...overrides,
  };
}

function makeRoute(
  overrides: Partial<GroupRouteRecalcSnapshot> = {},
): GroupRouteRecalcSnapshot {
  return {
    id: ROUTE_ID,
    origin: { lat: 36.5, lng: -4.6, label: "Origin" },
    destination: { lat: 36.8, lng: -4.4, label: "Destination" },
    waypoints: [
      {
        id: "wp-2",
        order: 2,
        lat: 36.7,
        lng: -4.45,
        label: "Second",
        category: "rest_area",
        exit_s_m: 20000,
      },
      {
        id: "wp-1",
        order: 1,
        lat: 36.6,
        lng: -4.53,
        label: "First",
        category: "fuel",
        exit_s_m: 10000,
      },
    ],
    options: { avoid_tolls: true, avoid_highways: true },
    ...overrides,
  };
}

Deno.test("route-recalc: uses Valhalla provider and sorts waypoints by order", async () => {
  const silentLogger = createSafeLogger({ log: () => {} });
  let capturedBody: { locations?: Array<{ lat: number; lon: number }> } = {};
  let appliedProvider = "";

  const outcome = await recalculateRouteAfterApproval(makeProposal(), {
    getRouteById: async () => makeRoute(),
    applyRecalculatedRoute: async (_id, res) => {
      appliedProvider = res.provider;
      assertEquals(res.distance_m, 32500);
      assertEquals(res.eta_sec, 1980);
      assertEquals(res.degraded, false);
      assertEquals(res.unapplied_exclusions, []);
      return makeProposal({ recalc_status: "ok" });
    },
    markRecalcFailed: async () => makeProposal({ recalc_status: "failed" }),
    valhallaBaseUrl: "https://valhalla.test/",
    osrmBaseUrl: "https://osrm.test/",
    fetchImpl: async (url, init) => {
      assertEquals(String(url), "https://valhalla.test/route");
      capturedBody = JSON.parse(String(init?.body));
      return new Response(
        JSON.stringify({
          trip: {
            summary: { length: 32.5, time: 1980 },
            legs: [{ shape: "valhalla_poly_123" }],
          },
        }),
        { status: 200 },
      );
    },
    logger: silentLogger,
  });

  assertEquals(outcome.recalc_status, "ok");
  assertEquals(appliedProvider, "valhalla");
  assertEquals(capturedBody.locations?.length, 4);
  assertEquals(capturedBody.locations?.[1]?.lat, 36.6);
  assertEquals(capturedBody.locations?.[2]?.lat, 36.7);
});

Deno.test("route-recalc: falls back to OSRM when Valhalla fails and reports unapplied exclusions", async () => {
  const silentLogger = createSafeLogger({ log: () => {} });
  const appliedResults: ComputedRouteResult[] = [];

  const outcome = await recalculateRouteAfterApproval(makeProposal(), {
    getRouteById: async () => makeRoute(),
    applyRecalculatedRoute: async (_id, res) => {
      appliedResults.push(res);
      return makeProposal({ recalc_status: "ok" });
    },
    markRecalcFailed: async () => makeProposal({ recalc_status: "failed" }),
    valhallaBaseUrl: "https://valhalla.test",
    osrmBaseUrl: "https://osrm.test",
    fetchImpl: async (url) => {
      if (String(url).startsWith("https://valhalla.test")) {
        return new Response("Bad Gateway", { status: 502 });
      }
      return new Response(
        JSON.stringify({
          routes: [
            {
              geometry: "osrm_poly_456",
              distance: 34100.4,
              duration: 2100.6,
            },
          ],
        }),
        { status: 200 },
      );
    },
    logger: silentLogger,
  });

  assertEquals(outcome.recalc_status, "ok");
  assertEquals(appliedResults[0]?.provider, "osrm");
  assertEquals(appliedResults[0]?.degraded, true);
  assertEquals(appliedResults[0]?.unapplied_exclusions, [
    "avoid_tolls",
    "avoid_highways",
  ]);
});

Deno.test("route-recalc: handles Valhalla exception, malformed payloads, missing route, and no configured URLs", async () => {
  const silentLogger = createSafeLogger({ log: () => {} });

  // Missing route
  const missingRoute = await recalculateRouteAfterApproval(makeProposal(), {
    getRouteById: async () => null,
    applyRecalculatedRoute: async () => makeProposal({ recalc_status: "ok" }),
    markRecalcFailed: async () => makeProposal({ recalc_status: "failed" }),
    logger: silentLogger,
  });
  assertEquals(missingRoute.recalc_status, "failed");
  assertEquals(missingRoute.route_recalc_message, ROUTE_RECALC_FAILED_MESSAGE);

  // Valhalla throws, OSRM returns malformed body
  const malformed = await recalculateRouteAfterApproval(makeProposal(), {
    getRouteById: async () => makeRoute(),
    applyRecalculatedRoute: async () => makeProposal({ recalc_status: "ok" }),
    markRecalcFailed: async () => makeProposal({ recalc_status: "failed" }),
    valhallaBaseUrl: "https://valhalla.test",
    osrmBaseUrl: "https://osrm.test",
    fetchImpl: async (url) => {
      if (String(url).startsWith("https://valhalla.test")) {
        throw new Error("NETWORK_DOWN");
      }
      return new Response(JSON.stringify({ routes: [] }), { status: 200 });
    },
    logger: silentLogger,
  });
  assertEquals(malformed.recalc_status, "failed");
  assertEquals(malformed.route_recalc_message, ROUTE_RECALC_FAILED_MESSAGE);

  // Valhalla returns malformed JSON, OSRM returns 500
  const valhallaMalformed = await recalculateRouteAfterApproval(makeProposal(), {
    getRouteById: async () => makeRoute({ options: undefined }),
    applyRecalculatedRoute: async () => makeProposal({ recalc_status: "ok" }),
    markRecalcFailed: async () => makeProposal({ recalc_status: "failed" }),
    valhallaBaseUrl: "https://valhalla.test",
    osrmBaseUrl: "https://osrm.test",
    fetchImpl: async (url) => {
      if (String(url).startsWith("https://valhalla.test")) {
        return new Response(JSON.stringify({ trip: { summary: {}, legs: [] } }), {
          status: 200,
        });
      }
      return new Response("err", { status: 500 });
    },
    logger: silentLogger,
  });
  assertEquals(valhallaMalformed.recalc_status, "failed");

  // Neither URL configured
  const noUrls = await recalculateRouteAfterApproval(makeProposal(), {
    getRouteById: async () => makeRoute(),
    applyRecalculatedRoute: async () => makeProposal({ recalc_status: "ok" }),
    markRecalcFailed: async () => makeProposal({ recalc_status: "failed" }),
    valhallaBaseUrl: "",
    osrmBaseUrl: "",
    logger: silentLogger,
  });
  assertEquals(noUrls.recalc_status, "failed");
  assertEquals(noUrls.route_recalc_message, ROUTE_RECALC_FAILED_MESSAGE);
});
