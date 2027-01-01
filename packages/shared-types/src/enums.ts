import { z } from "zod";

export const PoiCategorySchema = z.enum([
  "fuel",
  "rest_area",
  "lodging",
  "restaurant",
  "tourism",
]);
export type PoiCategory = z.infer<typeof PoiCategorySchema>;

export const MemberRoleSchema = z.enum(["leader", "member"]);
export type MemberRole = z.infer<typeof MemberRoleSchema>;

export const ClaimStatusSchema = z.enum(["unclaimed", "claimed"]);
export type ClaimStatus = z.infer<typeof ClaimStatusSchema>;

export const FuelTypeSchema = z.enum([
  "gasolina_95",
  "gasolina_98",
  "diesel",
  "electrico",
]);
export type FuelType = z.infer<typeof FuelTypeSchema>;

export const CombustionFuelTypeSchema = z.enum([
  "gasolina_95",
  "gasolina_98",
  "diesel",
]);
export type CombustionFuelType = z.infer<typeof CombustionFuelTypeSchema>;

export const V1_UI_FUEL_TYPES = [
  "gasolina_95",
  "gasolina_98",
  "diesel",
] as const;

export const MARKER_COLOR_PALETTE = {
  color_1: "#E53935",
  color_2: "#1E88E5",
  color_3: "#43A047",
  color_4: "#FB8C00",
  color_5: "#8E24AA",
  color_6: "#00ACC1",
  color_7: "#FDD835",
  color_8: "#D81B60",
  color_9: "#546E7A",
} as const;

export const MarkerColorIdSchema = z.enum([
  "color_1",
  "color_2",
  "color_3",
  "color_4",
  "color_5",
  "color_6",
  "color_7",
  "color_8",
  "color_9",
]);
export type MarkerColorId = z.infer<typeof MarkerColorIdSchema>;

export const MarkerColorHexSchema = z.enum([
  "#E53935",
  "#1E88E5",
  "#43A047",
  "#FB8C00",
  "#8E24AA",
  "#00ACC1",
  "#FDD835",
  "#D81B60",
  "#546E7A",
]);
export type MarkerColorHex = z.infer<typeof MarkerColorHexSchema>;

export const Top3LayoutSchema = z.enum(["separated", "unified"]);
export type Top3Layout = z.infer<typeof Top3LayoutSchema>;

export const TripStatusSchema = z.enum(["planning", "driving", "completed"]);
export type TripStatus = z.infer<typeof TripStatusSchema>;

export const GroupStatusSchema = z.enum(["planning", "driving", "archived"]);
export type GroupStatus = z.infer<typeof GroupStatusSchema>;

export const ProposalStatusSchema = z.enum([
  "pending",
  "approved",
  "rejected",
  "expired_approved",
  "expired_rejected",
]);
export type ProposalStatus = z.infer<typeof ProposalStatusSchema>;

export const VoteValueSchema = z.enum(["yes", "no"]);
export type VoteValue = z.infer<typeof VoteValueSchema>;

export const VoiceIntentSchema = z.enum([
  "PROPOSE_FUEL",
  "PROPOSE_REST",
  "PROPOSE_RESTAURANT",
  "VOTE_YES",
  "VOTE_NO",
  "SNOOZE_REMINDER",
  "QUERY_FUEL_AUTONOMY",
  "QUERY_LEADER_DISTANCE",
  "QUERY_ETA",
]);
export type VoiceIntent = z.infer<typeof VoiceIntentSchema>;
