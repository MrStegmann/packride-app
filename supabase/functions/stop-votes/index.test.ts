import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  ROUTE_RECALC_FAILED_MESSAGE,
  type StopProposalDTO,
  type StopVoteDTO,
  type VoteTallyDTO,
} from "@packride/shared-types";
import {
  buildDefaultDeps,
  createStopVotesHandler,
  type StopVotesDeps,
} from "./index.ts";
import { createSafeLogger } from "../_shared/safe-logger.ts";

const GROUP_ID = "660e8400-e29b-41d4-a716-446655440001";
const ROUTE_ID = "550e8400-e29b-41d4-a716-446655440000";
const MEMBER_ID = "770e8400-e29b-41d4-a716-446655440002";
const USER_ID = "880e8400-e29b-41d4-a716-446655440003";
const PROPOSAL_ID = "990e8400-e29b-41d4-a716-446655440004";
const IDEMP_KEY = "aa0e8400-e29b-41d4-a716-446655440005";
const VOTE_ID = "bb0e8400-e29b-41d4-a716-446655440010";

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

function makeVote(overrides: Partial<StopVoteDTO> = {}): StopVoteDTO {
  return {
    id: VOTE_ID,
    proposal_id: PROPOSAL_ID,
    group_id: GROUP_ID,
    member_id: MEMBER_ID,
    user_id: USER_ID,
    vote: "yes",
    is_leader_vote: false,
    created_at: "2027-01-02T15:00:02.000Z",
    updated_at: "2027-01-02T15:00:02.000Z",
    ...overrides,
  };
}

function makeTally(overrides: Partial<VoteTallyDTO> = {}): VoteTallyDTO {
  return {
    yes_count: 1,
    no_count: 0,
    eligible_voters_count: 4,
    required_for_consensus: 3,
    leader_vote: null,
    ...overrides,
  };
}

function makeBaseDeps(overrides: Partial<StopVotesDeps> = {}): StopVotesDeps {
  const silentLogger = createSafeLogger({ log: () => {} });
  return {
    verifyUserJwt: async (token) => (token === "valid-jwt" ? USER_ID : null),
    castStopVote: async () => ({
      outcome: "voted",
      vote: makeVote(),
      proposal: makeProposal(),
      tally: makeTally(),
    }),
    getRouteById: async () => ({
      id: ROUTE_ID,
      origin: { lat: 36.5, lng: -4.6, label: "Origin" },
      destination: { lat: 36.8, lng: -4.4, label: "Destination" },
      waypoints: [],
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
      polyline: "poly_ok",
      distance_m: 15000,
      eta_sec: 1200,
      provider: "valhalla",
      degraded: false,
      unapplied_exclusions: [],
    }),
    logger: silentLogger,
    ...overrides,
  };
}

function postJson(
  body: unknown,
  headers: Record<string, string> = {},
): Request {
  return new Request("https://example.test/functions/v1/stop-votes", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer valid-jwt",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

Deno.test("stop-votes: valid driver vote returns 200 with tally", async () => {
  const handler = createStopVotesHandler(makeBaseDeps());
  const res = await handler(postJson({ proposal_id: PROPOSAL_ID, vote: "yes" }));
  assertEquals(res.status, 200);
  const data = await res.json();
  assertEquals(data.vote.vote, "yes");
  assertEquals(data.tally.eligible_voters_count, 4);
  assertEquals(data.proposal.status, "pending");
});

Deno.test("stop-votes: rejects copilot (403 FORBIDDEN_COPILOT_VOTE) and non-member (403)", async () => {
  const copilotHandler = createStopVotesHandler(
    makeBaseDeps({
      castStopVote: async () => {
        throw new Error("FORBIDDEN_COPILOT_VOTE: Copilots cannot vote.");
      },
    }),
  );
  const resCopilot = await copilotHandler(
    postJson({ proposal_id: PROPOSAL_ID, vote: "yes" }),
  );
  assertEquals(resCopilot.status, 403);
  assertEquals((await resCopilot.json()).error.code, "FORBIDDEN_COPILOT_VOTE");

  const nonMemberHandler = createStopVotesHandler(
    makeBaseDeps({
      castStopVote: async () => {
        throw new Error("FORBIDDEN_NOT_LEADER: Not a member.");
      },
    }),
  );
  const resNonMember = await nonMemberHandler(
    postJson({ proposal_id: PROPOSAL_ID, vote: "yes" }),
  );
  assertEquals(resNonMember.status, 403);
  assertEquals((await resNonMember.json()).error.code, "FORBIDDEN_NOT_LEADER");
});

Deno.test("stop-votes: rejects unauthenticated (401) and invalid payload (422)", async () => {
  const handler = createStopVotesHandler(makeBaseDeps());
  assertEquals(
    (await handler(postJson({ proposal_id: PROPOSAL_ID, vote: "yes" }, { Authorization: "" })))
      .status,
    401,
  );
  assertEquals(
    (await handler(postJson({ proposal_id: PROPOSAL_ID, vote: "maybe" }))).status,
    422,
  );
});

Deno.test("stop-votes: 3-of-4 yes overrides Leader no and triggers post-commit recalc", async () => {
  let recalcCalled = false;
  const handler = createStopVotesHandler(
    makeBaseDeps({
      castStopVote: async () => ({
        outcome: "voted",
        vote: makeVote({ vote: "yes" }),
        proposal: makeProposal({
          status: "approved",
          waypoint_inserted: true,
          recalc_status: "pending",
          closed_at: "2027-01-02T15:00:05.000Z",
        }),
        tally: makeTally({
          yes_count: 3,
          no_count: 1,
          eligible_voters_count: 4,
          required_for_consensus: 3,
          leader_vote: "no",
        }),
      }),
      applyRecalculatedRoute: async () => {
        recalcCalled = true;
        return makeProposal({
          status: "approved",
          waypoint_inserted: true,
          recalc_status: "ok",
          closed_at: "2027-01-02T15:00:05.000Z",
        });
      },
    }),
  );

  const res = await handler(postJson({ proposal_id: PROPOSAL_ID, vote: "yes" }));
  assertEquals(res.status, 200);
  const data = await res.json();
  assertEquals(data.proposal.status, "approved");
  assertEquals(data.proposal.recalc_status, "ok");
  assertEquals(data.tally.leader_vote, "no");
  assertEquals(recalcCalled, true);
});

Deno.test("stop-votes: handles 502 route recalc failure without reopening voting", async () => {
  const handler = createStopVotesHandler(
    makeBaseDeps({
      castStopVote: async () => ({
        outcome: "voted",
        vote: makeVote({ vote: "yes" }),
        proposal: makeProposal({
          status: "approved",
          waypoint_inserted: true,
          recalc_status: "pending",
          closed_at: "2027-01-02T15:00:05.000Z",
        }),
        tally: makeTally({
          yes_count: 3,
          no_count: 0,
          eligible_voters_count: 4,
          required_for_consensus: 3,
        }),
      }),
      computeRoute: async () => {
        throw new Error("UPSTREAM_ROUTING_ERROR");
      },
    }),
  );

  const res = await handler(postJson({ proposal_id: PROPOSAL_ID, vote: "yes" }));
  assertEquals(res.status, 200);
  const data = await res.json();
  assertEquals(data.proposal.status, "approved");
  assertEquals(data.proposal.recalc_status, "failed");
  assertEquals(data.route_recalc_message, ROUTE_RECALC_FAILED_MESSAGE);
});

Deno.test("stop-votes: lazy expired_approved returns 409 and still triggers post-commit recalc", async () => {
  let recalcCalled = false;
  const handler = createStopVotesHandler(
    makeBaseDeps({
      castStopVote: async () => ({
        outcome: "expired_and_closed",
        error_code: "PROPOSAL_ALREADY_CLOSED",
        proposal: makeProposal({
          category: "fuel",
          status: "expired_approved",
          waypoint_inserted: true,
          recalc_status: "pending",
          closed_at: "2027-01-02T15:00:10.000Z",
        }),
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

  const res = await handler(postJson({ proposal_id: PROPOSAL_ID, vote: "no" }));
  assertEquals(res.status, 409);
  const data = await res.json();
  assertEquals(data.error.code, "PROPOSAL_ALREADY_CLOSED");
  assertEquals(recalcCalled, true);
  assertEquals(data.error.details.proposal.recalc_status, "ok");
});

Deno.test("stop-votes: late vote on closed proposal returns 409 PROPOSAL_ALREADY_CLOSED", async () => {
  const handler = createStopVotesHandler(
    makeBaseDeps({
      castStopVote: async () => {
        throw new Error("PROPOSAL_ALREADY_CLOSED: Already closed.");
      },
    }),
  );

  const res = await handler(postJson({ proposal_id: PROPOSAL_ID, vote: "yes" }));
  assertEquals(res.status, 409);
  assertEquals((await res.json()).error.code, "PROPOSAL_ALREADY_CLOSED");
});

Deno.test("stop-votes: 3-of-4 no overrides Leader yes (rejected) without recalculating", async () => {
  let recalcCalled = false;
  const handler = createStopVotesHandler(
    makeBaseDeps({
      castStopVote: async () => ({
        outcome: "voted",
        vote: makeVote({ vote: "no" }),
        proposal: makeProposal({
          status: "rejected",
          waypoint_inserted: false,
          recalc_status: "not_applicable",
          closed_at: "2027-01-02T15:00:05.000Z",
        }),
        tally: makeTally({
          yes_count: 1,
          no_count: 3,
          eligible_voters_count: 4,
          required_for_consensus: 3,
          leader_vote: "yes",
        }),
      }),
      applyRecalculatedRoute: async () => {
        recalcCalled = true;
        return makeProposal();
      },
    }),
  );

  const res = await handler(postJson({ proposal_id: PROPOSAL_ID, vote: "no" }));
  assertEquals(res.status, 200);
  const data = await res.json();
  assertEquals(data.proposal.status, "rejected");
  assertEquals(data.tally.leader_vote, "yes");
  assertEquals(recalcCalled, false);
});

Deno.test("stop-votes: Leader early vote stays pending while >= 75% consensus remains reachable", async () => {
  let recalcCalled = false;
  const handler = createStopVotesHandler(
    makeBaseDeps({
      castStopVote: async () => ({
        outcome: "voted",
        vote: makeVote({ vote: "no", is_leader_vote: true }),
        proposal: makeProposal({ status: "pending" }),
        tally: makeTally({
          yes_count: 0,
          no_count: 1,
          eligible_voters_count: 4,
          required_for_consensus: 3,
          leader_vote: "no",
        }),
      }),
      applyRecalculatedRoute: async () => {
        recalcCalled = true;
        return makeProposal();
      },
    }),
  );

  const res = await handler(postJson({ proposal_id: PROPOSAL_ID, vote: "no" }));
  assertEquals(res.status, 200);
  const data = await res.json();
  assertEquals(data.proposal.status, "pending");
  assertEquals(data.tally.leader_vote, "no");
  assertEquals(recalcCalled, false);
});

Deno.test("stop-votes: split vote resolved by Leader arbiter (approved & rejected)", async () => {
  let approvedRecalc = false;
  const approveHandler = createStopVotesHandler(
    makeBaseDeps({
      castStopVote: async () => ({
        outcome: "voted",
        vote: makeVote({ vote: "yes", is_leader_vote: true }),
        proposal: makeProposal({
          status: "approved",
          waypoint_inserted: true,
          recalc_status: "pending",
          closed_at: "2027-01-02T15:00:08.000Z",
        }),
        tally: makeTally({
          yes_count: 2,
          no_count: 2,
          eligible_voters_count: 4,
          required_for_consensus: 3,
          leader_vote: "yes",
        }),
      }),
      applyRecalculatedRoute: async () => {
        approvedRecalc = true;
        return makeProposal({
          status: "approved",
          waypoint_inserted: true,
          recalc_status: "ok",
          closed_at: "2027-01-02T15:00:08.000Z",
        });
      },
    }),
  );

  const resApproved = await approveHandler(
    postJson({ proposal_id: PROPOSAL_ID, vote: "yes" }),
  );
  assertEquals(resApproved.status, 200);
  assertEquals((await resApproved.json()).proposal.status, "approved");
  assertEquals(approvedRecalc, true);

  let rejectedRecalc = false;
  const rejectHandler = createStopVotesHandler(
    makeBaseDeps({
      castStopVote: async () => ({
        outcome: "voted",
        vote: makeVote({ vote: "no", is_leader_vote: true }),
        proposal: makeProposal({
          status: "rejected",
          waypoint_inserted: false,
          recalc_status: "not_applicable",
          closed_at: "2027-01-02T15:00:08.000Z",
        }),
        tally: makeTally({
          yes_count: 2,
          no_count: 2,
          eligible_voters_count: 4,
          required_for_consensus: 3,
          leader_vote: "no",
        }),
      }),
      applyRecalculatedRoute: async () => {
        rejectedRecalc = true;
        return makeProposal();
      },
    }),
  );

  const resRejected = await rejectHandler(
    postJson({ proposal_id: PROPOSAL_ID, vote: "no" }),
  );
  assertEquals(resRejected.status, 200);
  assertEquals((await resRejected.json()).proposal.status, "rejected");
  assertEquals(rejectedRecalc, false);
});

Deno.test("stop-votes: single-driver group closes immediately on vote", async () => {
  let recalcCalled = false;
  const handler = createStopVotesHandler(
    makeBaseDeps({
      castStopVote: async () => ({
        outcome: "voted",
        vote: makeVote({ vote: "yes", is_leader_vote: true }),
        proposal: makeProposal({
          eligible_voters_count: 1,
          status: "approved",
          waypoint_inserted: true,
          recalc_status: "pending",
          closed_at: "2027-01-02T15:00:01.000Z",
        }),
        tally: makeTally({
          yes_count: 1,
          no_count: 0,
          eligible_voters_count: 1,
          required_for_consensus: 1,
          leader_vote: "yes",
        }),
      }),
      applyRecalculatedRoute: async () => {
        recalcCalled = true;
        return makeProposal({
          eligible_voters_count: 1,
          status: "approved",
          waypoint_inserted: true,
          recalc_status: "ok",
          closed_at: "2027-01-02T15:00:01.000Z",
        });
      },
    }),
  );

  const res = await handler(postJson({ proposal_id: PROPOSAL_ID, vote: "yes" }));
  assertEquals(res.status, 200);
  const data = await res.json();
  assertEquals(data.proposal.status, "approved");
  assertEquals(data.tally.eligible_voters_count, 1);
  assertEquals(data.tally.required_for_consensus, 1);
  assertEquals(recalcCalled, true);
});

Deno.test("stop-votes: covers OPTIONS, non-POST, bad JWT, invalid JSON, lazy expired_rejected, and RPC error mapping", async () => {
  const handler = createStopVotesHandler(makeBaseDeps());

  assertEquals(
    (
      await handler(
        new Request("https://example.test/functions/v1/stop-votes", {
          method: "OPTIONS",
        }),
      )
    ).status,
    200,
  );

  assertEquals(
    (
      await handler(
        new Request("https://example.test/functions/v1/stop-votes", {
          method: "GET",
        }),
      )
    ).status,
    422,
  );

  assertEquals(
    (
      await handler(
        postJson(
          { proposal_id: PROPOSAL_ID, vote: "yes" },
          { Authorization: "Bearer bad-jwt" },
        ),
      )
    ).status,
    401,
  );

  assertEquals(
    (
      await handler(
        new Request("https://example.test/functions/v1/stop-votes", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer valid-jwt",
          },
          body: "{bad-json",
        }),
      )
    ).status,
    422,
  );

  // Lazy expired_rejected returns 409 without recalc
  let recalcCalled = false;
  const expiredRejectedHandler = createStopVotesHandler(
    makeBaseDeps({
      castStopVote: async () => ({
        outcome: "expired_and_closed",
        error_code: "PROPOSAL_ALREADY_CLOSED",
        proposal: makeProposal({
          category: "restaurant",
          status: "expired_rejected",
          waypoint_inserted: false,
          recalc_status: "not_applicable",
          closed_at: "2027-01-02T15:00:10.000Z",
        }),
      }),
      applyRecalculatedRoute: async () => {
        recalcCalled = true;
        return makeProposal();
      },
    }),
  );
  const expRejRes = await expiredRejectedHandler(
    postJson({ proposal_id: PROPOSAL_ID, vote: "yes" }),
  );
  assertEquals(expRejRes.status, 409);
  assertEquals(recalcCalled, false);

  // Exact prefix error (no colon), plain object error, and unknown error
  const exactPrefixHandler = createStopVotesHandler(
    makeBaseDeps({
      castStopVote: async () => {
        throw new Error("PROPOSAL_ALREADY_CLOSED");
      },
    }),
  );
  assertEquals(
    (await exactPrefixHandler(postJson({ proposal_id: PROPOSAL_ID, vote: "yes" })))
      .status,
    409,
  );

  const objErrHandler = createStopVotesHandler(
    makeBaseDeps({
      castStopVote: async () => {
        throw { message: "unmapped db error" };
      },
    }),
  );
  assertEquals(
    (await objErrHandler(postJson({ proposal_id: PROPOSAL_ID, vote: "yes" }))).status,
    422,
  );

  const unknownErrHandler = createStopVotesHandler(
    makeBaseDeps({
      castStopVote: async () => {
        throw 42;
      },
    }),
  );
  assertEquals(
    (await unknownErrHandler(postJson({ proposal_id: PROPOSAL_ID, vote: "yes" })))
      .status,
    422,
  );
});

Deno.test("stop-votes: buildDefaultDeps wires Supabase RPC and query adapters", async () => {
  const proposal = makeProposal();
  const fakeAdmin = {
    auth: {
      getUser: async (token: string) =>
        token === "ok"
          ? { data: { user: { id: USER_ID } }, error: null }
          : { data: { user: null }, error: new Error("invalid") },
    },
    rpc: async (fn: string) => {
      if (fn === "cast_stop_vote") {
        return {
          data: {
            outcome: "voted",
            vote: makeVote(),
            proposal,
            tally: makeTally(),
          },
          error: null,
        };
      }
      return { data: proposal, error: null };
    },
    from: () => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: { id: ROUTE_ID }, error: null }),
      };
      return chain;
    },
  };

  const deps = buildDefaultDeps(
    fakeAdmin as unknown as Parameters<typeof buildDefaultDeps>[0],
  );
  assertEquals(await deps.verifyUserJwt("ok"), USER_ID);
  assertEquals(await deps.verifyUserJwt("bad"), null);
  const voteRes = await deps.castStopVote({
    proposal_id: PROPOSAL_ID,
    user_id: USER_ID,
    vote: "yes",
  });
  assertEquals(voteRes.outcome, "voted");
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
