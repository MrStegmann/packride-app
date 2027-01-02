import { describe, expect, it, vi } from "vitest";
import type { StopProposalDTO, StopVoteDTO } from "@packride/shared-types";

type ChangeHandler = (payload: { new: unknown }) => void;

const registeredHandlers: Array<{
  event: string;
  filter: { event: string; schema: string; table: string; filter: string };
  cb: ChangeHandler;
}> = [];
const mockSubscribe = vi.fn();
const mockRemoveChannel = vi.fn();
const mockChannel = {
  on: vi.fn((event: string, filter: { event: string; schema: string; table: string; filter: string }, cb: ChangeHandler) => {
    registeredHandlers.push({ event, filter, cb });
    return mockChannel;
  }),
  subscribe: mockSubscribe.mockImplementation(() => mockChannel),
};
const mockClient = {
  channel: vi.fn(() => mockChannel),
  removeChannel: mockRemoveChannel,
};

vi.mock("../../auth/services/supabase-client.ts", () => ({
  getSupabaseClient: () => mockClient,
}));

import { createSupabaseStopConsensusRealtimeManager } from "../services/stop-consensus-realtime.ts";

const GROUP_ID = "660e8400-e29b-41d4-a716-446655440001";
const ROUTE_ID = "550e8400-e29b-41d4-a716-446655440000";
const MEMBER_ID = "770e8400-e29b-41d4-a716-446655440002";
const USER_ID = "880e8400-e29b-41d4-a716-446655440003";
const PROPOSAL_ID = "990e8400-e29b-41d4-a716-446655440004";
const IDEMP_KEY = "aa0e8400-e29b-41d4-a716-446655440005";

const validProposal: StopProposalDTO = {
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
};

const validVote: StopVoteDTO = {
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

describe("createSupabaseStopConsensusRealtimeManager", () => {
  it("subscribes to filtered Postgres Changes, validates payloads, and unsubscribes", () => {
    registeredHandlers.length = 0;
    const onProposalChange = vi.fn();
    const onVoteChange = vi.fn();

    const manager = createSupabaseStopConsensusRealtimeManager();
    const sub = manager.subscribe(GROUP_ID, { onProposalChange, onVoteChange });

    expect(mockClient.channel).toHaveBeenCalledWith(`group:${GROUP_ID}:stop-consensus`);
    expect(registeredHandlers).toHaveLength(4);
    expect(mockSubscribe).toHaveBeenCalledTimes(1);

    for (const h of registeredHandlers) {
      expect(h.filter.filter).toBe(`group_id=eq.${GROUP_ID}`);
      if (h.filter.table === "stop_proposals") {
        h.cb({ new: validProposal });
        h.cb({ new: { invalid: true } });
      } else {
        h.cb({ new: validVote });
        h.cb({ new: { invalid: true } });
      }
    }

    expect(onProposalChange).toHaveBeenCalledTimes(2);
    expect(onProposalChange).toHaveBeenCalledWith(validProposal);
    expect(onVoteChange).toHaveBeenCalledTimes(2);
    expect(onVoteChange).toHaveBeenCalledWith(validVote);

    sub.unsubscribe();
    expect(mockRemoveChannel).toHaveBeenCalledWith(mockChannel);
  });
});
