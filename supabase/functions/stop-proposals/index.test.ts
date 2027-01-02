import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  ROUTE_RECALC_FAILED_MESSAGE,
  type StopProposalDTO,
} from "@packride/shared-types";
import {
  buildDefaultDeps,
  createStopProposalsHandler,
  type StopProposalsDeps,
} from "./index.ts";
import { createSafeLogger } from "../_shared/safe-logger.ts";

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
    status: "pending",
    recalc_status: "not_applicable",
    waypoint_inserted: false,
    created_at: "2027-01-02T15:00:00.000Z",
    expires_at: "2027-01-02T15:00:10.000Z",
    closed_at: null,
    updated_at: "2027-01-02T15:00:00.000Z",
    ...overrides,
  };
}

function validCreateBody() {
  return {
    group_id: GROUP_ID,
    route_id: ROUTE_ID,
    category: "fuel",
    poi_id: "osm:node/123456789",
    lat: 36.6012,
    lng: -4.5311,
    label: "Repsol KM 18",
    exit_s_m: 14500,
    detour_distance_m: 420,
    detour_duration_sec: 65,
  };
}

function makeBaseDeps(
  overrides: Partial<StopProposalsDeps> = {},
): StopProposalsDeps {
  const silentLogger = createSafeLogger({ log: () => {} });
  return {
    verifyUserJwt: async (token) => (token === "valid-jwt" ? USER_ID : null),
    checkRateLimit: async () => ({
      allowed: true,
      current_count: 1,
      limit: 3,
      retry_after_sec: 45,
    }),
    createProposal: async () => ({
      proposal: makeProposal(),
      replayed: false,
    }),
    resolveExpiredProposal: async () => ({
      proposal: makeProposal(),
      resolved_now: false,
    }),
    getProposalById: async () => makeProposal(),
    isClaimedGroupMember: async () => true,
    getRouteById: async () => ({
      id: ROUTE_ID,
      origin: { lat: 36.5, lng: -4.6, label: "Origin" },
      destination: { lat: 36.8, lng: -4.4, label: "Destination" },
      waypoints: [],
      options: { avoid_tolls: false, avoid_highways: false },
    }),
    applyRecalculatedRoute: async () =>
      makeProposal({
        status: "approved",
        waypoint_inserted: true,
        recalc_status: "ok",
      }),
    markRecalcFailed: async () =>
      makeProposal({
        status: "approved",
        waypoint_inserted: true,
        recalc_status: "failed",
      }),
    computeRoute: async () => ({
      polyline: "encoded_poly",
      distance_m: 25000,
      eta_sec: 1800,
      provider: "valhalla",
      degraded: false,
      unapplied_exclusions: [],
    }),
    scheduleExpiration: () => {},
    logger: silentLogger,
    ...overrides,
  };
}

function postJson(
  body: unknown,
  headers: Record<string, string> = {},
): Request {
  return new Request("https://example.test/functions/v1/stop-proposals", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer valid-jwt",
      "Idempotency-Key": IDEMP_KEY,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

Deno.test("stop-proposals: OPTIONS returns CORS ok", async () => {
  const handler = createStopProposalsHandler(makeBaseDeps());
  const res = await handler(
    new Request("https://example.test/functions/v1/stop-proposals", {
      method: "OPTIONS",
    }),
  );
  assertEquals(res.status, 200);
});

Deno.test("stop-proposals: creates proposal (201) and schedules expiration", async () => {
  let scheduled = false;
  const handler = createStopProposalsHandler(
    makeBaseDeps({
      scheduleExpiration: () => {
        scheduled = true;
      },
    }),
  );

  const res = await handler(postJson(validCreateBody()));
  assertEquals(res.status, 201);
  const data = await res.json();
  assertEquals(data.replayed, false);
  assertEquals(data.proposal.id, PROPOSAL_ID);
  assertEquals(scheduled, true);
});

Deno.test("stop-proposals: replays Idempotency-Key (200 replayed: true)", async () => {
  let scheduled = false;
  const handler = createStopProposalsHandler(
    makeBaseDeps({
      createProposal: async () => ({
        proposal: makeProposal(),
        replayed: true,
      }),
      scheduleExpiration: () => {
        scheduled = true;
      },
    }),
  );

  const res = await handler(postJson(validCreateBody()));
  assertEquals(res.status, 200);
  const data = await res.json();
  assertEquals(data.replayed, true);
  assertEquals(scheduled, false);
});

Deno.test("stop-proposals: rejects 60s cooldown or pending duplicate (409)", async () => {
  const handler = createStopProposalsHandler(
    makeBaseDeps({
      createProposal: async () => {
        throw new Error(
          "INVALID_ROUTE_TRANSITION: Stop was already proposed in the last 60 seconds.",
        );
      },
    }),
  );

  const res = await handler(postJson(validCreateBody()));
  assertEquals(res.status, 409);
  const data = await res.json();
  assertEquals(data.error.code, "INVALID_ROUTE_TRANSITION");
});

Deno.test("stop-proposals: enforces 3 req/min rate limit (429 + Retry-After)", async () => {
  const handler = createStopProposalsHandler(
    makeBaseDeps({
      checkRateLimit: async () => ({
        allowed: false,
        current_count: 4,
        limit: 3,
        retry_after_sec: 32,
      }),
    }),
  );

  const res = await handler(postJson(validCreateBody()));
  assertEquals(res.status, 429);
  assertEquals(res.headers.get("Retry-After"), "32");
  const data = await res.json();
  assertEquals(data.error.code, "RATE_LIMITED");
});

Deno.test("stop-proposals: rejects missing/invalid Idempotency-Key (422)", async () => {
  const handler = createStopProposalsHandler(makeBaseDeps());
  const res = await handler(
    postJson(validCreateBody(), { "Idempotency-Key": "not-a-uuid" }),
  );
  assertEquals(res.status, 422);
  const data = await res.json();
  assertEquals(data.error.code, "VALIDATION_ERROR");
});

Deno.test("stop-proposals: rejects unauthenticated (401) and non-member (403)", async () => {
  const handler = createStopProposalsHandler(
    makeBaseDeps({
      createProposal: async () => {
        throw new Error("FORBIDDEN_NOT_LEADER: Not a claimed member.");
      },
    }),
  );

  const noAuth = await handler(postJson(validCreateBody(), { Authorization: "" }));
  assertEquals(noAuth.status, 401);

  const badJwt = await handler(
    postJson(validCreateBody(), { Authorization: "Bearer bad" }),
  );
  assertEquals(badJwt.status, 401);

  const nonMember = await handler(postJson(validCreateBody()));
  assertEquals(nonMember.status, 403);
  assertEquals((await nonMember.json()).error.code, "FORBIDDEN_NOT_LEADER");
});

Deno.test("stop-proposals: resolve_expired enforces membership and resolves by category", async () => {
  const nonMemberHandler = createStopProposalsHandler(
    makeBaseDeps({
      isClaimedGroupMember: async () => false,
    }),
  );
  const res403 = await nonMemberHandler(
    postJson({ action: "resolve_expired", proposal_id: PROPOSAL_ID }),
  );
  assertEquals(res403.status, 403);
  assertEquals((await res403.json()).error.code, "FORBIDDEN_NOT_LEADER");

  // Still pending (now < expires_at)
  const pendingHandler = createStopProposalsHandler(makeBaseDeps());
  const resPending = await pendingHandler(
    postJson({ action: "resolve_expired", proposal_id: PROPOSAL_ID }),
  );
  assertEquals(resPending.status, 200);
  assertEquals((await resPending.json()).proposal.status, "pending");

  // Fuel -> expired_approved triggers post-commit recalc
  let recalcCalled = false;
  const fuelHandler = createStopProposalsHandler(
    makeBaseDeps({
      resolveExpiredProposal: async () => ({
        proposal: makeProposal({
          category: "fuel",
          status: "expired_approved",
          waypoint_inserted: true,
          recalc_status: "pending",
          closed_at: "2027-01-02T15:00:10.000Z",
        }),
        resolved_now: true,
      }),
      applyRecalculatedRoute: async () => {
        recalcCalled = true;
        return makeProposal({
          category: "fuel",
          status: "expired_approved",
          waypoint_inserted: true,
          recalc_status: "ok",
          closed_at: "2027-01-02T15:00:10.000Z",
        });
      },
    }),
  );
  const resFuel = await fuelHandler(
    postJson({ action: "resolve_expired", proposal_id: PROPOSAL_ID }),
  );
  assertEquals(resFuel.status, 200);
  const fuelData = await resFuel.json();
  assertEquals(fuelData.proposal.status, "expired_approved");
  assertEquals(fuelData.proposal.recalc_status, "ok");
  assertEquals(recalcCalled, true);

  // Restaurant -> expired_rejected does NOT trigger recalc
  let restaurantRecalc = false;
  const restHandler = createStopProposalsHandler(
    makeBaseDeps({
      resolveExpiredProposal: async () => ({
        proposal: makeProposal({
          category: "restaurant",
          status: "expired_rejected",
          waypoint_inserted: false,
          recalc_status: "not_applicable",
          closed_at: "2027-01-02T15:00:10.000Z",
        }),
        resolved_now: true,
      }),
      applyRecalculatedRoute: async () => {
        restaurantRecalc = true;
        return makeProposal();
      },
    }),
  );
  const resRest = await restHandler(
    postJson({ action: "resolve_expired", proposal_id: PROPOSAL_ID }),
  );
  assertEquals(resRest.status, 200);
  assertEquals((await resRest.json()).proposal.status, "expired_rejected");
  assertEquals(restaurantRecalc, false);
});

Deno.test("stop-proposals: retry_recalc handles auth, non-approved 409, failure and recovery", async () => {
  const nonMember = createStopProposalsHandler(
    makeBaseDeps({ isClaimedGroupMember: async () => false }),
  );
  assertEquals(
    (await nonMember(postJson({ action: "retry_recalc", proposal_id: PROPOSAL_ID })))
      .status,
    403,
  );

  const rejectedProposal = createStopProposalsHandler(
    makeBaseDeps({
      getProposalById: async () => makeProposal({ status: "rejected" }),
    }),
  );
  const res409 = await rejectedProposal(
    postJson({ action: "retry_recalc", proposal_id: PROPOSAL_ID }),
  );
  assertEquals(res409.status, 409);
  assertEquals((await res409.json()).error.code, "INVALID_ROUTE_TRANSITION");

  // Upstream 502 failure keeps approved + returns ROUTE_RECALC_FAILED_MESSAGE
  const failHandler = createStopProposalsHandler(
    makeBaseDeps({
      getProposalById: async () =>
        makeProposal({
          status: "approved",
          waypoint_inserted: true,
          recalc_status: "failed",
        }),
      computeRoute: async () => {
        throw new Error("UPSTREAM_ROUTING_ERROR");
      },
    }),
  );
  const resFail = await failHandler(
    postJson({ action: "retry_recalc", proposal_id: PROPOSAL_ID }),
  );
  assertEquals(resFail.status, 200);
  const failData = await resFail.json();
  assertEquals(failData.recalc_status, "failed");
  assertEquals(failData.proposal.status, "approved");
  assertEquals(failData.route_recalc_message, ROUTE_RECALC_FAILED_MESSAGE);

  // Subsequent retry succeeds
  const okHandler = createStopProposalsHandler(
    makeBaseDeps({
      getProposalById: async () =>
        makeProposal({
          status: "approved",
          waypoint_inserted: true,
          recalc_status: "failed",
        }),
    }),
  );
  const resOk = await okHandler(
    postJson({ action: "retry_recalc", proposal_id: PROPOSAL_ID }),
  );
  assertEquals(resOk.status, 200);
  const okData = await resOk.json();
  assertEquals(okData.recalc_status, "ok");
  assertEquals(okData.proposal.recalc_status, "ok");
});

Deno.test("stop-proposals: defaultScheduleExpiration uses EdgeRuntime.waitUntil and resolves expired proposal", async () => {
  const originalEdgeRuntime = (globalThis as Record<string, unknown>).EdgeRuntime;
  let capturedPromise: Promise<unknown> | null = null;
  (globalThis as Record<string, unknown>).EdgeRuntime = {
    waitUntil(p: Promise<unknown>) {
      capturedPromise = p;
    },
  };

  let resolveCalled = false;
  let recalcCalled = false;
  const expiresAtMs = Date.parse("2027-01-02T15:00:10.000Z");

  try {
    const handler = createStopProposalsHandler(
      makeBaseDeps({
        scheduleExpiration: undefined,
        nowMs: () => expiresAtMs, // delayMs = 0 for deterministic immediate timer
        resolveExpiredProposal: async () => {
          resolveCalled = true;
          return {
            proposal: makeProposal({
              category: "fuel",
              status: "expired_approved",
              waypoint_inserted: true,
              recalc_status: "pending",
              closed_at: "2027-01-02T15:00:10.000Z",
            }),
            resolved_now: true,
          };
        },
        applyRecalculatedRoute: async () => {
          recalcCalled = true;
          return makeProposal({
            category: "fuel",
            status: "expired_approved",
            waypoint_inserted: true,
            recalc_status: "ok",
            closed_at: "2027-01-02T15:00:10.000Z",
          });
        },
      }),
    );

    const res = await handler(postJson(validCreateBody()));
    assertEquals(res.status, 201);
    assertEquals(capturedPromise !== null, true);
    await capturedPromise;
    assertEquals(resolveCalled, true);
    assertEquals(recalcCalled, true);
  } finally {
    if (originalEdgeRuntime === undefined) {
      delete (globalThis as Record<string, unknown>).EdgeRuntime;
    } else {
      (globalThis as Record<string, unknown>).EdgeRuntime = originalEdgeRuntime;
    }
  }
});

Deno.test("stop-proposals: defaultScheduleExpiration swallows timer errors safely", async () => {
  const originalEdgeRuntime = (globalThis as Record<string, unknown>).EdgeRuntime;
  let capturedPromise: Promise<unknown> | null = null;
  (globalThis as Record<string, unknown>).EdgeRuntime = {
    waitUntil(p: Promise<unknown>) {
      capturedPromise = p;
    },
  };

  const expiresAtMs = Date.parse("2027-01-02T15:00:10.000Z");

  try {
    const handler = createStopProposalsHandler(
      makeBaseDeps({
        scheduleExpiration: undefined,
        nowMs: () => expiresAtMs,
        resolveExpiredProposal: async () => {
          throw new Error("TRANSIENT_RPC_ERROR");
        },
      }),
    );

    const res = await handler(postJson(validCreateBody()));
    assertEquals(res.status, 201);
    await capturedPromise;
  } finally {
    if (originalEdgeRuntime === undefined) {
      delete (globalThis as Record<string, unknown>).EdgeRuntime;
    } else {
      (globalThis as Record<string, unknown>).EdgeRuntime = originalEdgeRuntime;
    }
  }
});

Deno.test("stop-proposals: covers method, JSON, schema validation, missing proposal, rate limit on retry, and RPC error mapping", async () => {
  const handler = createStopProposalsHandler(makeBaseDeps());

  // Non-POST
  const getRes = await handler(
    new Request("https://example.test/functions/v1/stop-proposals", {
      method: "GET",
    }),
  );
  assertEquals(getRes.status, 422);

  // Invalid JSON
  const badJsonRes = await handler(
    new Request("https://example.test/functions/v1/stop-proposals", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer valid-jwt",
      },
      body: "{not-json",
    }),
  );
  assertEquals(badJsonRes.status, 422);

  // Invalid create body
  const badCreate = await handler(postJson({ group_id: "invalid" }));
  assertEquals(badCreate.status, 422);

  // Invalid resolve_expired payload
  const badResolve = await handler(
    postJson({ action: "resolve_expired", proposal_id: "not-a-uuid" }),
  );
  assertEquals(badResolve.status, 422);

  // Invalid retry_recalc payload
  const badRetry = await handler(
    postJson({ action: "retry_recalc", proposal_id: "not-a-uuid" }),
  );
  assertEquals(badRetry.status, 422);

  // Proposal not found for resolve_expired and retry_recalc
  const missingHandler = createStopProposalsHandler(
    makeBaseDeps({ getProposalById: async () => null }),
  );
  assertEquals(
    (await missingHandler(postJson({ action: "resolve_expired", proposal_id: PROPOSAL_ID }))).status,
    422,
  );
  assertEquals(
    (await missingHandler(postJson({ action: "retry_recalc", proposal_id: PROPOSAL_ID }))).status,
    422,
  );

  // Rate limited retry_recalc
  const rlRetryHandler = createStopProposalsHandler(
    makeBaseDeps({
      checkRateLimit: async () => ({
        allowed: false,
        current_count: 4,
        limit: 3,
        retry_after_sec: 15,
      }),
    }),
  );
  const rlRetryRes = await rlRetryHandler(
    postJson({ action: "retry_recalc", proposal_id: PROPOSAL_ID }),
  );
  assertEquals(rlRetryRes.status, 429);
  assertEquals(rlRetryRes.headers.get("Retry-After"), "15");

  // resolve_expired RPC error (exact prefix without colon)
  const rpcPrefixHandler = createStopProposalsHandler(
    makeBaseDeps({
      resolveExpiredProposal: async () => {
        throw new Error("PROPOSAL_ALREADY_CLOSED");
      },
    }),
  );
  const rpcPrefixRes = await rpcPrefixHandler(
    postJson({ action: "resolve_expired", proposal_id: PROPOSAL_ID }),
  );
  assertEquals(rpcPrefixRes.status, 409);

  // createProposal unknown error object with message
  const rpcObjHandler = createStopProposalsHandler(
    makeBaseDeps({
      createProposal: async () => {
        throw { message: "some unexpected db fault" };
      },
    }),
  );
  const rpcObjRes = await rpcObjHandler(postJson(validCreateBody()));
  assertEquals(rpcObjRes.status, 422);

  // createProposal non-object unknown error
  const rpcUnknownHandler = createStopProposalsHandler(
    makeBaseDeps({
      createProposal: async () => {
        throw "boom";
      },
    }),
  );
  const rpcUnknownRes = await rpcUnknownHandler(postJson(validCreateBody()));
  assertEquals(rpcUnknownRes.status, 422);
});

Deno.test("stop-proposals: buildDefaultDeps wires Supabase RPC and query adapters", async () => {
  const proposal = makeProposal();
  const fakeAdmin = {
    auth: {
      getUser: async (token: string) =>
        token === "ok"
          ? { data: { user: { id: USER_ID } }, error: null }
          : { data: { user: null }, error: new Error("invalid") },
    },
    rpc: async (fn: string) => {
      if (fn === "check_and_increment_proxy_rate_limit") {
        return {
          data: { allowed: true, current_count: 1, limit: 3, retry_after_sec: 40 },
          error: null,
        };
      }
      if (fn === "create_stop_proposal") {
        return { data: { proposal, replayed: false }, error: null };
      }
      if (fn === "resolve_expired_stop_proposal") {
        return { data: { proposal, resolved_now: false }, error: null };
      }
      return { data: proposal, error: null };
    },
    from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        limit: () => chain,
        maybeSingle: async () => {
          if (table === "stop_proposals") return { data: proposal, error: null };
          if (table === "group_members") return { data: { id: MEMBER_ID }, error: null };
          return { data: { id: ROUTE_ID }, error: null };
        },
      };
      return chain;
    },
  };

  const deps = buildDefaultDeps(
    fakeAdmin as unknown as Parameters<typeof buildDefaultDeps>[0],
  );
  assertEquals(await deps.verifyUserJwt("ok"), USER_ID);
  assertEquals(await deps.verifyUserJwt("bad"), null);
  assertEquals(
    (await deps.checkRateLimit(USER_ID, "stop_proposals", 3)).allowed,
    true,
  );
  assertEquals(
    (
      await deps.createProposal({
        ...validCreateBody(),
        user_id: USER_ID,
        idempotency_key: IDEMP_KEY,
      })
    ).replayed,
    false,
  );
  assertEquals((await deps.resolveExpiredProposal(PROPOSAL_ID)).resolved_now, false);
  assertEquals((await deps.getProposalById(PROPOSAL_ID))?.id, PROPOSAL_ID);
  assertEquals(await deps.isClaimedGroupMember(GROUP_ID, USER_ID), true);
  assertEquals((await deps.getRouteById(ROUTE_ID))?.id, ROUTE_ID);
  assertEquals(
    (
      await deps.applyRecalculatedRoute(PROPOSAL_ID, {
        polyline: "p",
        distance_m: 100,
        eta_sec: 10,
        provider: "valhalla",
        degraded: false,
        unapplied_exclusions: [],
      })
    ).id,
    PROPOSAL_ID,
  );
  assertEquals((await deps.markRecalcFailed(PROPOSAL_ID)).id, PROPOSAL_ID);
});
