import { describe, expect, it, vi } from "vitest";
import {
  createStopConsensusClient,
  StopConsensusApiError,
} from "../services/stop-consensus-client.ts";
import type { StopProposalDTO, StopVoteDTO, VoteTallyDTO } from "@packride/shared-types";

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

function makeVote(): StopVoteDTO {
  return {
    id: "bb0e8400-e29b-41d4-a716-446655440010",
    proposal_id: PROPOSAL_ID,
    group_id: GROUP_ID,
    member_id: MEMBER_ID,
    user_id: USER_ID,
    vote: "yes",
    is_leader_vote: false,
    created_at: "2027-01-02T15:00:02.000Z",
    updated_at: "2027-01-02T15:00:02.000Z",
  };
}

function makeTally(): VoteTallyDTO {
  return {
    yes_count: 1,
    no_count: 0,
    eligible_voters_count: 4,
    required_for_consensus: 3,
    leader_vote: null,
  };
}

describe("createStopConsensusClient", () => {
  it("sends proposeStop with Idempotency-Key and Bearer token", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe("https://api.packride.test/functions/v1/stop-proposals");
      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe("Bearer token-123");
      expect(headers["Idempotency-Key"]).toBe(IDEMP_KEY);
      return new Response(
        JSON.stringify({ proposal: makeProposal(), replayed: false }),
        { status: 201 },
      );
    });

    const client = createStopConsensusClient({
      baseUrl: "https://api.packride.test/",
      getAccessToken: async () => "token-123",
      fetchImpl: fetchMock as typeof fetch,
    });

    const res = await client.proposeStop(
      {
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
      },
      IDEMP_KEY,
    );
    expect(res.proposal.id).toBe(PROPOSAL_ID);
    expect(res.replayed).toBe(false);
  });

  it("sends castVote, resolveExpiredProposal, and retryRouteRecalc", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (String(url).endsWith("/stop-votes")) {
        return new Response(
          JSON.stringify({
            vote: makeVote(),
            proposal: makeProposal(),
            tally: makeTally(),
          }),
          { status: 200 },
        );
      }
      if (body.action === "resolve_expired") {
        return new Response(
          JSON.stringify({ proposal: makeProposal({ status: "expired_approved" }) }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          proposal: makeProposal({ status: "approved", recalc_status: "ok" }),
          recalc_status: "ok",
        }),
        { status: 200 },
      );
    });

    const client = createStopConsensusClient({
      baseUrl: "https://api.packride.test",
      getAccessToken: async () => "token-123",
      fetchImpl: fetchMock as typeof fetch,
    });

    const voteRes = await client.castVote({ proposal_id: PROPOSAL_ID, vote: "yes" });
    expect(voteRes.vote.vote).toBe("yes");

    const expRes = await client.resolveExpiredProposal(PROPOSAL_ID);
    expect(expRes.proposal.status).toBe("expired_approved");

    const retryRes = await client.retryRouteRecalc(PROPOSAL_ID);
    expect(retryRes.recalc_status).toBe("ok");
  });

  it("throws UNAUTHORIZED when access token is missing", async () => {
    const client = createStopConsensusClient({
      baseUrl: "https://api.packride.test",
      getAccessToken: async () => null,
    });

    await expect(
      client.castVote({ proposal_id: PROPOSAL_ID, vote: "yes" }),
    ).rejects.toMatchObject({
      name: "StopConsensusApiError",
      code: "UNAUTHORIZED",
      status: 401,
    });
  });

  it("parses structured error envelopes and Retry-After headers", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: {
            code: "RATE_LIMITED",
            message: "Too many requests",
            details: { retry_after_sec: 42 },
          },
        }),
        {
          status: 429,
          headers: { "Retry-After": "42" },
        },
      ),
    );

    const client = createStopConsensusClient({
      baseUrl: "https://api.packride.test",
      getAccessToken: async () => "token-123",
      fetchImpl: fetchMock as typeof fetch,
    });

    try {
      await client.castVote({ proposal_id: PROPOSAL_ID, vote: "yes" });
      expect.unreachable("Should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(StopConsensusApiError);
      const apiErr = err as StopConsensusApiError;
      expect(apiErr.code).toBe("RATE_LIMITED");
      expect(apiErr.status).toBe(429);
      expect(apiErr.retryAfterSec).toBe(42);
      expect(apiErr.details).toEqual({ retry_after_sec: 42 });
    }
  });

  it("falls back to normalized errors for non-JSON HTTP failures", async () => {
    const statuses = [
      { status: 401, expectedCode: "UNAUTHORIZED" },
      { status: 429, expectedCode: "RATE_LIMITED" },
      { status: 502, expectedCode: "VALIDATION_ERROR" },
    ];

    for (const { status, expectedCode } of statuses) {
      const fetchMock = vi.fn(async () => new Response("bad body", { status }));
      const client = createStopConsensusClient({
        baseUrl: "https://api.packride.test",
        getAccessToken: async () => "token-123",
        fetchImpl: fetchMock as typeof fetch,
      });

      await expect(
        client.castVote({ proposal_id: PROPOSAL_ID, vote: "yes" }),
      ).rejects.toMatchObject({
        code: expectedCode,
        status,
      });
    }
  });
});
