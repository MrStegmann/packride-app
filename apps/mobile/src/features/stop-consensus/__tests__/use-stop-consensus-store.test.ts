import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ROUTE_RECALC_FAILED_MESSAGE,
  type StopProposalDTO,
  type StopVoteDTO,
  type VoteTallyDTO,
} from "@packride/shared-types";
import {
  StopConsensusApiError,
  type StopConsensusClient,
} from "../services/stop-consensus-client.ts";
import { useStopConsensusStore } from "../store/use-stop-consensus-store.ts";

const GROUP_ID = "660e8400-e29b-41d4-a716-446655440001";
const ROUTE_ID = "550e8400-e29b-41d4-a716-446655440000";
const MEMBER_ID = "770e8400-e29b-41d4-a716-446655440002";
const USER_ID = "880e8400-e29b-41d4-a716-446655440003";
const PROPOSAL_ID = "990e8400-e29b-41d4-a716-446655440004";
const PROPOSAL_ID_2 = "990e8400-e29b-41d4-a716-446655440099";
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

function makeVote(overrides: Partial<StopVoteDTO> = {}): StopVoteDTO {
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
    ...overrides,
  };
}

function makeTally(overrides: Partial<VoteTallyDTO> = {}): VoteTallyDTO {
  return {
    yes_count: 3,
    no_count: 1,
    eligible_voters_count: 4,
    required_for_consensus: 3,
    leader_vote: "no",
    ...overrides,
  };
}

function makeMockClient(
  overrides: Partial<StopConsensusClient> = {},
): StopConsensusClient {
  return {
    proposeStop: vi.fn(async () => ({
      proposal: makeProposal(),
      replayed: false,
    })),
    castVote: vi.fn(async () => ({
      vote: makeVote(),
      proposal: makeProposal({ status: "approved", recalc_status: "pending" }),
      tally: makeTally(),
    })),
    resolveExpiredProposal: vi.fn(async () => ({
      proposal: makeProposal({
        status: "expired_approved",
        recalc_status: "failed",
      }),
      route_recalc_message: ROUTE_RECALC_FAILED_MESSAGE,
    })),
    retryRouteRecalc: vi.fn(async () => ({
      proposal: makeProposal({ status: "approved", recalc_status: "ok" }),
      recalc_status: "ok" as const,
    })),
    ...overrides,
  };
}

describe("useStopConsensusStore", () => {
  beforeEach(() => {
    useStopConsensusStore.getState().reset();
  });

  it("applies Realtime proposal and vote events and resets votes on new proposal", () => {
    const store = useStopConsensusStore.getState();
    store.applyProposalEvent(makeProposal());
    store.applyVoteEvent(makeVote());
    expect(useStopConsensusStore.getState().activeProposal?.id).toBe(PROPOSAL_ID);
    expect(
      useStopConsensusStore.getState().votesByMember[MEMBER_ID]?.vote,
    ).toBe("yes");

    // Ignores vote belonging to a different proposal
    store.applyVoteEvent(makeVote({ proposal_id: PROPOSAL_ID_2 }));
    expect(Object.keys(useStopConsensusStore.getState().votesByMember)).toHaveLength(1);

    // Switches proposal and clears votes & tally
    store.applyProposalEvent(makeProposal({ id: PROPOSAL_ID_2 }));
    expect(useStopConsensusStore.getState().activeProposal?.id).toBe(PROPOSAL_ID_2);
    expect(useStopConsensusStore.getState().votesByMember).toEqual({});
    expect(useStopConsensusStore.getState().tally).toBeNull();
  });

  it("sets recalcErrorMessage when an approved proposal has recalc_status = failed", () => {
    const store = useStopConsensusStore.getState();
    store.applyProposalEvent(
      makeProposal({ status: "approved", recalc_status: "failed" }),
    );
    expect(useStopConsensusStore.getState().recalcErrorMessage).toBe(
      ROUTE_RECALC_FAILED_MESSAGE,
    );
  });

  it("handles proposeStop success and normalized API error", async () => {
    const client = makeMockClient();
    const res = await useStopConsensusStore.getState().proposeStop(
      client,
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
    expect(res?.id).toBe(PROPOSAL_ID);
    expect(useStopConsensusStore.getState().isSubmitting).toBe(false);

    const errClient = makeMockClient({
      proposeStop: vi.fn(async () => {
        throw new StopConsensusApiError(
          "RATE_LIMITED",
          "Too many proposals",
          429,
          {},
          30,
        );
      }),
    });
    const failed = await useStopConsensusStore.getState().proposeStop(
      errClient,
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
    expect(failed).toBeNull();
    expect(useStopConsensusStore.getState().lastError?.code).toBe("RATE_LIMITED");
  });

  it("handles castVote, resolveExpiredProposal, retryRouteRecalc, and reset", async () => {
    const client = makeMockClient();
    const voted = await useStopConsensusStore
      .getState()
      .castVote(client, PROPOSAL_ID, "yes");
    expect(voted).toBe(true);
    expect(useStopConsensusStore.getState().tally?.yes_count).toBe(3);

    await useStopConsensusStore
      .getState()
      .resolveExpiredProposal(client, PROPOSAL_ID);
    expect(useStopConsensusStore.getState().recalcErrorMessage).toBe(
      ROUTE_RECALC_FAILED_MESSAGE,
    );

    const retryStatus = await useStopConsensusStore
      .getState()
      .retryRouteRecalc(client, PROPOSAL_ID);
    expect(retryStatus).toBe("ok");
    expect(useStopConsensusStore.getState().recalcErrorMessage).toBeNull();

    useStopConsensusStore.getState().reset();
    expect(useStopConsensusStore.getState().activeProposal).toBeNull();
    expect(useStopConsensusStore.getState().tally).toBeNull();
  });

  it("covers replayed proposals, vote events with no active proposal, and error branches", async () => {
    // applyVoteEvent before activeProposal exists
    useStopConsensusStore.getState().applyVoteEvent(makeVote());
    expect(
      useStopConsensusStore.getState().votesByMember[MEMBER_ID]?.vote,
    ).toBe("yes");

    // Replayed proposal keeps existing votesByMember
    const replayClient = makeMockClient({
      proposeStop: vi.fn(async () => ({
        proposal: makeProposal(),
        replayed: true,
      })),
    });
    await useStopConsensusStore.getState().proposeStop(
      replayClient,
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
    expect(Object.keys(useStopConsensusStore.getState().votesByMember)).toHaveLength(1);

    // Error normalizer: plain Error & non-Error
    const errClient = makeMockClient({
      castVote: vi.fn(async () => {
        throw new Error("Network failed");
      }),
      resolveExpiredProposal: vi.fn(async () => {
        throw "weird failure";
      }),
      retryRouteRecalc: vi.fn(async () => {
        throw new Error("Retry failed");
      }),
    });

    expect(
      await useStopConsensusStore.getState().castVote(errClient, PROPOSAL_ID, "no"),
    ).toBe(false);
    expect(useStopConsensusStore.getState().lastError?.code).toBe("UNKNOWN_ERROR");

    expect(
      await useStopConsensusStore
        .getState()
        .resolveExpiredProposal(errClient, PROPOSAL_ID),
    ).toBeNull();
    expect(useStopConsensusStore.getState().lastError?.message).toBe(
      "Unexpected error.",
    );

    expect(
      await useStopConsensusStore
        .getState()
        .retryRouteRecalc(errClient, PROPOSAL_ID),
    ).toBeNull();

    // retryRouteRecalc returning failed sets recalcErrorMessage
    const failedRecalcClient = makeMockClient({
      retryRouteRecalc: vi.fn(async () => ({
        proposal: makeProposal({ status: "approved", recalc_status: "failed" }),
        recalc_status: "failed" as const,
      })),
    });
    const status = await useStopConsensusStore
      .getState()
      .retryRouteRecalc(failedRecalcClient, PROPOSAL_ID);
    expect(status).toBe("failed");
    expect(useStopConsensusStore.getState().recalcErrorMessage).toBe(
      ROUTE_RECALC_FAILED_MESSAGE,
    );
  });
});
