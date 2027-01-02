import { describe, expect, it } from "vitest";
import {
  CastStopVoteRequestSchema,
  CastStopVoteResponseSchema,
  CreateStopProposalRequestSchema,
  CreateStopProposalResponseSchema,
  ROUTE_RECALC_FAILED_MESSAGE,
  ResolveExpiredProposalRequestSchema,
  RetryProposalRecalcRequestSchema,
  SAFE_EXPIRY_CATEGORIES,
  StopProposalDTOSchema,
  StopVoteDTOSchema,
  VoteTallyDTOSchema,
} from "../index.ts";

const UUID_1 = "550e8400-e29b-41d4-a716-446655440000";
const UUID_2 = "660e8400-e29b-41d4-a716-446655440001";
const UUID_3 = "770e8400-e29b-41d4-a716-446655440002";
const UUID_4 = "880e8400-e29b-41d4-a716-446655440003";
const UUID_5 = "990e8400-e29b-41d4-a716-446655440004";
const UUID_6 = "aa0e8400-e29b-41d4-a716-446655440005";

const validProposal = {
  id: UUID_5,
  group_id: UUID_2,
  route_id: UUID_1,
  proposed_by_member_id: UUID_3,
  proposed_by_user_id: UUID_4,
  idempotency_key: UUID_6,
  category: "fuel" as const,
  poi_id: "osm:node/123456789",
  label: "Repsol KM 18",
  lat: 36.6012,
  lng: -4.5311,
  exit_s_m: 14500,
  detour_distance_m: 420,
  detour_duration_sec: 65,
  eligible_voters_count: 4,
  status: "pending" as const,
  recalc_status: "not_applicable" as const,
  waypoint_inserted: false,
  created_at: "2027-01-02T15:00:00.000Z",
  expires_at: "2027-01-02T15:00:10.000Z",
  closed_at: null,
  updated_at: "2027-01-02T15:00:00.000Z",
};

const validVote = {
  id: "bb0e8400-e29b-41d4-a716-446655440010",
  proposal_id: UUID_5,
  group_id: UUID_2,
  member_id: UUID_3,
  user_id: UUID_4,
  vote: "yes" as const,
  is_leader_vote: false,
  created_at: "2027-01-02T15:00:02.000Z",
  updated_at: "2027-01-02T15:00:02.000Z",
};

describe("consensus schemas (FEAT-008)", () => {
  it("exports expected constants", () => {
    expect(SAFE_EXPIRY_CATEGORIES).toEqual(["fuel", "rest_area"]);
    expect(ROUTE_RECALC_FAILED_MESSAGE).toBe(
      "No se pudo recalcular la ruta. Manteniendo ruta actual.",
    );
  });

  it("validates a valid CreateStopProposalRequest and StopProposalDTO", () => {
    const req = {
      group_id: UUID_2,
      route_id: UUID_1,
      category: "fuel",
      poi_id: "osm:node/123456789",
      lat: 36.6012,
      lng: -4.5311,
      label: "Repsol KM 18",
      exit_s_m: 14500,
      detour_distance_m: 420,
      detour_duration_sec: 65,
    };
    expect(CreateStopProposalRequestSchema.parse(req)).toEqual(req);
    expect(StopProposalDTOSchema.parse(validProposal)).toEqual(validProposal);
    expect(
      CreateStopProposalResponseSchema.parse({
        proposal: validProposal,
        replayed: false,
      }).replayed,
    ).toBe(false);
  });

  it("rejects invalid categories, out-of-range coordinates, and negative detours", () => {
    const base = {
      group_id: UUID_2,
      route_id: UUID_1,
      category: "fuel",
      poi_id: "osm:node/1",
      lat: 36.6,
      lng: -4.5,
      label: "Stop",
      exit_s_m: 100,
      detour_distance_m: 50,
      detour_duration_sec: 10,
    };

    expect(
      CreateStopProposalRequestSchema.safeParse({ ...base, category: "bar" })
        .success,
    ).toBe(false);
    expect(
      CreateStopProposalRequestSchema.safeParse({ ...base, lat: 91 }).success,
    ).toBe(false);
    expect(
      CreateStopProposalRequestSchema.safeParse({ ...base, lng: -181 }).success,
    ).toBe(false);
    expect(
      CreateStopProposalRequestSchema.safeParse({
        ...base,
        exit_s_m: -1,
      }).success,
    ).toBe(false);
    expect(
      CreateStopProposalRequestSchema.safeParse({
        ...base,
        detour_distance_m: -10,
      }).success,
    ).toBe(false);
    expect(
      CreateStopProposalRequestSchema.safeParse({
        ...base,
        detour_duration_sec: -5,
      }).success,
    ).toBe(false);
  });

  it("enforces UUID v4 and ISO UTC timestamp conventions", () => {
    expect(
      StopProposalDTOSchema.safeParse({
        ...validProposal,
        id: "550e8400-e29b-11d4-a716-446655440000", // UUID v1
      }).success,
    ).toBe(false);
    expect(
      StopProposalDTOSchema.safeParse({
        ...validProposal,
        created_at: "2027-01-02T15:00:00+02:00", // non-UTC offset
      }).success,
    ).toBe(false);
    expect(
      StopProposalDTOSchema.safeParse({
        ...validProposal,
        eligible_voters_count: 0,
      }).success,
    ).toBe(false);
  });

  it("validates vote, tally, resolve_expired, and retry_recalc schemas", () => {
    expect(
      CastStopVoteRequestSchema.parse({ proposal_id: UUID_5, vote: "yes" }),
    ).toEqual({ proposal_id: UUID_5, vote: "yes" });
    expect(
      CastStopVoteRequestSchema.safeParse({
        proposal_id: UUID_5,
        vote: "abstain",
      }).success,
    ).toBe(false);

    expect(StopVoteDTOSchema.parse(validVote)).toEqual(validVote);

    const tally = {
      yes_count: 3,
      no_count: 1,
      eligible_voters_count: 4,
      required_for_consensus: 3,
      leader_vote: "no" as const,
    };
    expect(VoteTallyDTOSchema.parse(tally)).toEqual(tally);

    expect(
      CastStopVoteResponseSchema.parse({
        vote: validVote,
        proposal: { ...validProposal, status: "approved", recalc_status: "failed" },
        tally,
        route_recalc_message: ROUTE_RECALC_FAILED_MESSAGE,
      }).route_recalc_message,
    ).toBe(ROUTE_RECALC_FAILED_MESSAGE);

    expect(
      ResolveExpiredProposalRequestSchema.parse({
        action: "resolve_expired",
        proposal_id: UUID_5,
      }).action,
    ).toBe("resolve_expired");
    expect(
      RetryProposalRecalcRequestSchema.parse({
        action: "retry_recalc",
        proposal_id: UUID_5,
      }).action,
    ).toBe("retry_recalc");
  });
});
