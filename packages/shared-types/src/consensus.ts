import { z } from "zod";
import { IsoUtcTimestampSchema, UuidV4Schema } from "./conventions.ts";
import {
  PoiCategorySchema,
  ProposalStatusSchema,
  VoteValueSchema,
} from "./enums.ts";

/**
 * Shared Zod schemas, DTOs & constants for FEAT-008 (`008-stop-consensus-voting`).
 * Source of truth: specs/008-stop-consensus-voting/data-model.md & contracts/edge-functions.md
 */

export const SAFE_EXPIRY_CATEGORIES = ["fuel", "rest_area"] as const;

export const ROUTE_RECALC_FAILED_MESSAGE =
  "No se pudo recalcular la ruta. Manteniendo ruta actual.";

export const ProposalRecalcStatusSchema = z.enum([
  "not_applicable",
  "pending",
  "ok",
  "failed",
]);
export type ProposalRecalcStatus = z.infer<typeof ProposalRecalcStatusSchema>;

/** `public.stop_proposals` row DTO */
export const StopProposalDTOSchema = z.object({
  id: UuidV4Schema,
  group_id: UuidV4Schema,
  route_id: UuidV4Schema,
  proposed_by_member_id: UuidV4Schema,
  proposed_by_user_id: UuidV4Schema,
  idempotency_key: UuidV4Schema,
  category: PoiCategorySchema,
  poi_id: z.string().trim().min(1).max(160),
  label: z.string().trim().min(1).max(160),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  exit_s_m: z.number().finite().min(0),
  detour_distance_m: z.number().int().min(0),
  detour_duration_sec: z.number().int().min(0),
  eligible_voters_count: z.number().int().min(1),
  status: ProposalStatusSchema,
  recalc_status: ProposalRecalcStatusSchema,
  waypoint_inserted: z.boolean(),
  created_at: IsoUtcTimestampSchema,
  expires_at: IsoUtcTimestampSchema,
  closed_at: IsoUtcTimestampSchema.nullable(),
  updated_at: IsoUtcTimestampSchema,
});
export type StopProposalDTO = z.infer<typeof StopProposalDTOSchema>;

/** `public.stop_votes` row DTO */
export const StopVoteDTOSchema = z.object({
  id: UuidV4Schema,
  proposal_id: UuidV4Schema,
  group_id: UuidV4Schema,
  member_id: UuidV4Schema,
  user_id: UuidV4Schema,
  vote: VoteValueSchema,
  is_leader_vote: z.boolean(),
  created_at: IsoUtcTimestampSchema,
  updated_at: IsoUtcTimestampSchema,
});
export type StopVoteDTO = z.infer<typeof StopVoteDTOSchema>;

/** Server-computed vote tally DTO */
export const VoteTallyDTOSchema = z.object({
  yes_count: z.number().int().min(0),
  no_count: z.number().int().min(0),
  eligible_voters_count: z.number().int().min(1),
  required_for_consensus: z.number().int().min(1),
  leader_vote: VoteValueSchema.nullable(),
});
export type VoteTallyDTO = z.infer<typeof VoteTallyDTOSchema>;

/** `POST /functions/v1/stop-proposals` create request body */
export const CreateStopProposalRequestSchema = z.object({
  group_id: UuidV4Schema,
  route_id: UuidV4Schema,
  category: PoiCategorySchema,
  poi_id: z.string().trim().min(1).max(160),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  label: z.string().trim().min(1).max(160),
  exit_s_m: z.number().finite().min(0),
  detour_distance_m: z.number().int().min(0),
  detour_duration_sec: z.number().int().min(0),
});
export type CreateStopProposalRequest = z.infer<
  typeof CreateStopProposalRequestSchema
>;

/** `POST /functions/v1/stop-proposals` create response body */
export const CreateStopProposalResponseSchema = z.object({
  proposal: StopProposalDTOSchema,
  replayed: z.boolean(),
});
export type CreateStopProposalResponse = z.infer<
  typeof CreateStopProposalResponseSchema
>;

/** `POST /functions/v1/stop-proposals` `resolve_expired` nudge request */
export const ResolveExpiredProposalRequestSchema = z.object({
  action: z.literal("resolve_expired"),
  proposal_id: UuidV4Schema,
});
export type ResolveExpiredProposalRequest = z.infer<
  typeof ResolveExpiredProposalRequestSchema
>;

/** `POST /functions/v1/stop-proposals` `retry_recalc` request */
export const RetryProposalRecalcRequestSchema = z.object({
  action: z.literal("retry_recalc"),
  proposal_id: UuidV4Schema,
});
export type RetryProposalRecalcRequest = z.infer<
  typeof RetryProposalRecalcRequestSchema
>;

/** `POST /functions/v1/stop-votes` request body */
export const CastStopVoteRequestSchema = z.object({
  proposal_id: UuidV4Schema,
  vote: VoteValueSchema,
});
export type CastStopVoteRequest = z.infer<typeof CastStopVoteRequestSchema>;
export type VoteInputDTO = CastStopVoteRequest;

/** `POST /functions/v1/stop-votes` response body */
export const CastStopVoteResponseSchema = z.object({
  vote: StopVoteDTOSchema,
  proposal: StopProposalDTOSchema,
  tally: VoteTallyDTOSchema,
  route_recalc_message: z.string().min(1).optional(),
});
export type CastStopVoteResponse = z.infer<typeof CastStopVoteResponseSchema>;

/** `POST /functions/v1/stop-proposals` `resolve_expired` response body */
export const ResolveExpiredProposalResponseSchema = z.object({
  proposal: StopProposalDTOSchema,
  route_recalc_message: z.string().min(1).optional(),
});
export type ResolveExpiredProposalResponse = z.infer<
  typeof ResolveExpiredProposalResponseSchema
>;

/** `POST /functions/v1/stop-proposals` `retry_recalc` response body */
export const RetryProposalRecalcResponseSchema = z.object({
  proposal: StopProposalDTOSchema,
  recalc_status: z.enum(["ok", "failed"]),
  route_recalc_message: z.string().min(1).optional(),
});
export type RetryProposalRecalcResponse = z.infer<
  typeof RetryProposalRecalcResponseSchema
>;
