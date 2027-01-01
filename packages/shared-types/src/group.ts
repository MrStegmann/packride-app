import { z } from "zod";
import { IsoUtcTimestampSchema, UuidV4Schema } from "./conventions.ts";
import {
  ClaimStatusSchema,
  GroupStatusSchema,
  MarkerColorHexSchema,
  MemberRoleSchema,
  PoiCategorySchema,
} from "./enums.ts";

export const DEFAULT_GROUP_SETTINGS = {
  stop_frequency_km: 100,
  auto_suggest_fuel_on_limit: true,
  snooze_interval_km: 15,
  snooze_interval_min: 15,
  max_snoozes: 3,
  lagging_threshold_km: 2,
  lagging_threshold_min: 2,
  off_route_leader_alert_km: 3,
  vote_timeout_sec: 10,
  peer_marker_opacity: 0.75,
  default_poi_categories: ["fuel", "rest_area"] as const,
} as const;

export const GroupSettingsDTOSchema = z.object({
  stop_frequency_km: z.number().int().positive().default(DEFAULT_GROUP_SETTINGS.stop_frequency_km),
  auto_suggest_fuel_on_limit: z
    .boolean()
    .default(DEFAULT_GROUP_SETTINGS.auto_suggest_fuel_on_limit),
  snooze_interval_km: z
    .number()
    .int()
    .positive()
    .default(DEFAULT_GROUP_SETTINGS.snooze_interval_km),
  snooze_interval_min: z
    .number()
    .int()
    .positive()
    .default(DEFAULT_GROUP_SETTINGS.snooze_interval_min),
  max_snoozes: z.number().int().min(0).default(DEFAULT_GROUP_SETTINGS.max_snoozes),
  lagging_threshold_km: z
    .number()
    .positive()
    .default(DEFAULT_GROUP_SETTINGS.lagging_threshold_km),
  lagging_threshold_min: z
    .number()
    .positive()
    .default(DEFAULT_GROUP_SETTINGS.lagging_threshold_min),
  off_route_leader_alert_km: z
    .number()
    .positive()
    .default(DEFAULT_GROUP_SETTINGS.off_route_leader_alert_km),
  vote_timeout_sec: z.number().int().positive().default(DEFAULT_GROUP_SETTINGS.vote_timeout_sec),
  peer_marker_opacity: z
    .number()
    .min(0.2)
    .max(1)
    .default(DEFAULT_GROUP_SETTINGS.peer_marker_opacity),
  default_poi_categories: z
    .array(PoiCategorySchema)
    .default([...DEFAULT_GROUP_SETTINGS.default_poi_categories]),
});

export type GroupSettingsDTO = z.infer<typeof GroupSettingsDTOSchema>;

export const BudgetNoteSchema = z
  .string()
  .max(60, "Budget note must be 60 characters or fewer.")
  .nullable();

export const GroupDTOSchema = z.object({
  id: UuidV4Schema,
  name: z.string().trim().min(1).max(80),
  status: GroupStatusSchema,
  created_by: UuidV4Schema,
  leader_id: UuidV4Schema,
  budget_note: BudgetNoteSchema.default(null),
  settings: GroupSettingsDTOSchema.default({}),
  created_at: IsoUtcTimestampSchema,
  updated_at: IsoUtcTimestampSchema,
});

export type GroupDTO = z.infer<typeof GroupDTOSchema>;

export const GroupMemberDTOSchema = z.object({
  id: UuidV4Schema,
  group_id: UuidV4Schema,
  user_id: UuidV4Schema.nullable(),
  vehicle_id: UuidV4Schema.nullable(),
  display_name: z.string().trim().min(1).max(80),
  role: MemberRoleSchema,
  claim_status: ClaimStatusSchema,
  is_copilot: z.boolean(),
  marker_color: MarkerColorHexSchema,
  is_hidden_on_map: z.boolean(),
  joined_at: IsoUtcTimestampSchema,
  updated_at: IsoUtcTimestampSchema,
});

export type GroupMemberDTO = z.infer<typeof GroupMemberDTOSchema>;

export const GroupLobbyMemberDTOSchema = GroupMemberDTOSchema.extend({
  vehicle_model_name: z.string().nullable().default(null),
  avg_consumption_l_100km: z.number().positive().nullable().default(null),
  tank_capacity_l: z.number().positive().nullable().default(null),
  initial_fuel_pct: z.number().min(0).max(100).nullable().default(null),
});

export type GroupLobbyMemberDTO = z.infer<typeof GroupLobbyMemberDTOSchema>;

export const UnclaimedSeatPreviewSchema = z.object({
  id: UuidV4Schema,
  display_name: z.string().trim().min(1).max(80),
  marker_color: MarkerColorHexSchema,
  is_copilot: z.boolean().default(false),
});

export type UnclaimedSeatPreview = z.infer<typeof UnclaimedSeatPreviewSchema>;

export const GroupInvitationPreviewDTOSchema = z.object({
  group_id: UuidV4Schema,
  name: z.string().trim().min(1).max(80),
  status: GroupStatusSchema,
  leader_display_name: z.string().trim().min(1).max(80),
  unclaimed_seats: z.array(UnclaimedSeatPreviewSchema),
  is_already_member: z.boolean(),
});

export type GroupInvitationPreviewDTO = z.infer<typeof GroupInvitationPreviewDTOSchema>;

export const ParsedGroupInviteSchema = z.object({
  group_id: UuidV4Schema,
  source: z.enum(["custom_scheme", "universal_link"]),
  normalized_url: z.string().min(1),
});

export type ParsedGroupInvite = z.infer<typeof ParsedGroupInviteSchema>;

export type ParseGroupInviteResult =
  | { ok: true; invite: ParsedGroupInvite }
  | { ok: false; code: "VALIDATION_ERROR"; message: string };

/**
 * Strict allowlist validator for official PackRide invitation URLs (CONST-SEC-006, Q1).
 * Accepted formats:
 *   - `packride://join/{uuid-v4}`
 *   - `https://packride.app/join/{uuid-v4}`
 */
export function parseGroupInviteUrl(raw: string): ParseGroupInviteResult {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return {
      ok: false,
      code: "VALIDATION_ERROR",
      message: "La URL de invitación está vacía.",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      code: "VALIDATION_ERROR",
      message: "El enlace de invitación no tiene un formato válido.",
    };
  }

  if (parsed.protocol === "packride:") {
    if (parsed.hostname.toLowerCase() !== "join") {
      return {
        ok: false,
        code: "VALIDATION_ERROR",
        message: "El enlace de invitación no corresponde a una sala válida.",
      };
    }

    const match = /^\/([^/]+)$/.exec(parsed.pathname);
    if (!match) {
      return {
        ok: false,
        code: "VALIDATION_ERROR",
        message: "El enlace de invitación contiene una ruta no válida.",
      };
    }

    const idCheck = UuidV4Schema.safeParse(match[1]);
    if (!idCheck.success) {
      return {
        ok: false,
        code: "VALIDATION_ERROR",
        message: "El identificador del grupo no es un UUID v4 válido.",
      };
    }

    return {
      ok: true,
      invite: {
        group_id: idCheck.data,
        source: "custom_scheme",
        normalized_url: `packride://join/${idCheck.data}`,
      },
    };
  }

  if (parsed.protocol === "https:") {
    if (parsed.hostname.toLowerCase() !== "packride.app") {
      return {
        ok: false,
        code: "VALIDATION_ERROR",
        message: "El dominio del enlace de invitación no está permitido.",
      };
    }

    const match = /^\/join\/([^/]+)$/.exec(parsed.pathname);
    if (!match) {
      return {
        ok: false,
        code: "VALIDATION_ERROR",
        message: "La ruta del enlace de invitación no es válida.",
      };
    }

    const idCheck = UuidV4Schema.safeParse(match[1]);
    if (!idCheck.success) {
      return {
        ok: false,
        code: "VALIDATION_ERROR",
        message: "El identificador del grupo no es un UUID v4 válido.",
      };
    }

    return {
      ok: true,
      invite: {
        group_id: idCheck.data,
        source: "universal_link",
        normalized_url: `https://packride.app/join/${idCheck.data}`,
      },
    };
  }

  return {
    ok: false,
    code: "VALIDATION_ERROR",
    message: "El esquema del enlace de invitación no está soportado.",
  };
}

export function buildGroupInviteUrl(groupId: string): string {
  const validId = UuidV4Schema.parse(groupId);
  return `https://packride.app/join/${validId}`;
}

export function buildGroupCustomSchemeUrl(groupId: string): string {
  const validId = UuidV4Schema.parse(groupId);
  return `packride://join/${validId}`;
}

// ---------------------------------------------------------------------------
// Edge Function `group-manage` discriminated-union request/response schemas
// ---------------------------------------------------------------------------

export const CreateGroupRequestSchema = z.object({
  action: z.literal("create_group"),
  name: z.string().trim().min(1).max(80),
  leader_display_name: z.string().trim().min(1).max(80),
  vehicle_id: UuidV4Schema.nullable().optional().default(null),
  budget_note: BudgetNoteSchema.optional().default(null),
});

export const PreviewInvitationRequestSchema = z.object({
  action: z.literal("preview_invitation"),
  group_id: UuidV4Schema,
});

export const JoinGroupRequestSchema = z.object({
  action: z.literal("join_group"),
  group_id: UuidV4Schema,
  display_name: z.string().trim().min(1).max(80),
  claim_member_id: UuidV4Schema.nullable().optional().default(null),
  vehicle_id: UuidV4Schema.nullable().optional().default(null),
  is_copilot: z.boolean().nullable().optional().default(null),
});

export const TransferLeaderRequestSchema = z.object({
  action: z.literal("transfer_leader"),
  group_id: UuidV4Schema,
  new_leader_member_id: UuidV4Schema,
});

export const SetMemberCopilotRequestSchema = z.object({
  action: z.literal("set_member_copilot"),
  group_id: UuidV4Schema,
  member_id: UuidV4Schema,
  vehicle_id: UuidV4Schema.nullable().optional().default(null),
  is_copilot: z.boolean(),
});

export const LeaveGroupRequestSchema = z.object({
  action: z.literal("leave_group"),
  group_id: UuidV4Schema,
});

export const GroupManageRequestSchema = z.discriminatedUnion("action", [
  CreateGroupRequestSchema,
  PreviewInvitationRequestSchema,
  JoinGroupRequestSchema,
  TransferLeaderRequestSchema,
  SetMemberCopilotRequestSchema,
  LeaveGroupRequestSchema,
]);

export type GroupManageRequest = z.infer<typeof GroupManageRequestSchema>;

export const CreateGroupResponseSchema = z.object({
  group: GroupDTOSchema,
  member: GroupMemberDTOSchema,
});

export const JoinGroupResponseSchema = z.object({
  already_member: z.boolean(),
  member: GroupMemberDTOSchema,
});

export const TransferLeaderResponseSchema = z.object({
  group_id: UuidV4Schema,
  previous_leader_id: UuidV4Schema,
  leader_id: UuidV4Schema,
});

export const SetMemberCopilotResponseSchema = z.object({
  member: GroupMemberDTOSchema,
});

export const LeaveGroupResponseSchema = z.object({
  group_status: GroupStatusSchema,
  new_leader_id: UuidV4Schema.nullable(),
  archived: z.boolean(),
});

export type CreateGroupResponse = z.infer<typeof CreateGroupResponseSchema>;
export type JoinGroupResponse = z.infer<typeof JoinGroupResponseSchema>;
export type TransferLeaderResponse = z.infer<typeof TransferLeaderResponseSchema>;
export type SetMemberCopilotResponse = z.infer<typeof SetMemberCopilotResponseSchema>;
export type LeaveGroupResponse = z.infer<typeof LeaveGroupResponseSchema>;
