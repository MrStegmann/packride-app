import {
  BudgetNoteSchema,
  CreateGroupRequestSchema,
  CreateGroupResponseSchema,
  ErrorResponseSchema,
  GroupDTOSchema,
  GroupInvitationPreviewDTOSchema,
  GroupLobbyMemberDTOSchema,
  GroupMemberDTOSchema,
  GroupSettingsDTOSchema,
  JoinGroupRequestSchema,
  JoinGroupResponseSchema,
  LeaveGroupRequestSchema,
  LeaveGroupResponseSchema,
  PreviewInvitationRequestSchema,
  SetMemberCopilotRequestSchema,
  SetMemberCopilotResponseSchema,
  TransferLeaderRequestSchema,
  TransferLeaderResponseSchema,
  type CreateGroupResponse,
  type ErrorCode,
  type GroupDTO,
  type GroupInvitationPreviewDTO,
  type GroupLobbyMemberDTO,
  type GroupMemberDTO,
  type GroupSettingsDTO,
  type JoinGroupResponse,
  type LeaveGroupResponse,
  type MarkerColorHex,
  type SetMemberCopilotResponse,
  type TransferLeaderResponse,
  type VehicleProfileDTO,
} from "@packride/shared-types";
import { getSupabaseClient } from "../../auth/services/supabase-client.ts";

export interface NormalizedGroupError {
  code: ErrorCode;
  message: string;
  details: Record<string, unknown>;
}

export class GroupServiceError extends Error {
  readonly code: ErrorCode;
  readonly details: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "GroupServiceError";
    this.code = code;
    this.details = details;
  }
}

export interface GroupService {
  listGroups(): Promise<GroupDTO[]>;
  getLobbyMembers(groupId: string): Promise<GroupLobbyMemberDTO[]>;
  createGroup(input: {
    name: string;
    leaderDisplayName: string;
    vehicleId?: string | null;
    budgetNote?: string | null;
  }): Promise<CreateGroupResponse>;
  previewInvitation(groupId: string): Promise<GroupInvitationPreviewDTO>;
  joinGroup(input: {
    groupId: string;
    displayName: string;
    claimMemberId?: string | null;
    vehicleId?: string | null;
    isCopilot?: boolean | null;
  }): Promise<JoinGroupResponse>;
  transferLeader(input: {
    groupId: string;
    newLeaderMemberId: string;
  }): Promise<TransferLeaderResponse>;
  setMemberCopilot(input: {
    groupId: string;
    memberId: string;
    vehicleId?: string | null;
    isCopilot: boolean;
  }): Promise<SetMemberCopilotResponse>;
  setMemberVehicle(input: {
    groupId: string;
    memberId: string;
    vehicleId: string | null;
    vehicle?: VehicleProfileDTO | null;
  }): Promise<GroupMemberDTO>;
  leaveGroup(groupId: string): Promise<LeaveGroupResponse>;
  updateGroup(
    groupId: string,
    patch: { name?: string; settings?: GroupSettingsDTO; budget_note?: string | null },
  ): Promise<GroupDTO>;
  addUnclaimedSeat(input: {
    groupId: string;
    displayName: string;
    markerColor: MarkerColorHex;
    isCopilot?: boolean;
  }): Promise<GroupMemberDTO>;
  deleteUnclaimedSeat(memberId: string): Promise<void>;
}

export function parseNormalizedError(raw: unknown): NormalizedGroupError {
  const parsed = ErrorResponseSchema.safeParse(raw);
  if (parsed.success) {
    return parsed.data.error;
  }

  if (typeof raw === "object" && raw !== null) {
    const record = raw as Record<string, unknown>;
    const message = typeof record.message === "string" ? record.message : "";
    const code = typeof record.code === "string" ? record.code : "";

    if (message.includes("COPILOT_LIMIT_REACHED") || code === "23505") {
      return {
        code: "COPILOT_LIMIT_REACHED",
        message: "Ya existe un copiloto vinculado a este vehículo en el grupo.",
        details: {},
      };
    }
    if (message.includes("LEADER_CHANGE_BLOCKED_DRIVING")) {
      return {
        code: "LEADER_CHANGE_BLOCKED_DRIVING",
        message: "No se permiten cambios de rol o liderazgo con el grupo en movimiento.",
        details: {},
      };
    }
    if (message.includes("FORBIDDEN_NOT_LEADER") || code === "42501") {
      return {
        code: "FORBIDDEN_NOT_LEADER",
        message: "Solo el líder del grupo puede realizar esta acción.",
        details: {},
      };
    }
    if (message.includes("UNAUTHORIZED")) {
      return {
        code: "UNAUTHORIZED",
        message: "Se requiere autenticación válida.",
        details: {},
      };
    }
    if (
      code === "23503" ||
      message.includes("group_members_vehicle_id_fkey")
    ) {
      return {
        code: "VALIDATION_ERROR",
        message: "El vehículo seleccionado aún no está sincronizado en el servidor.",
        details: {},
      };
    }
  }

  return {
    code: "VALIDATION_ERROR",
    message: "No se pudo completar la operación del grupo.",
    details: {},
  };
}

export function createSupabaseGroupService(): GroupService {
  async function invokeManage(body: Record<string, unknown>): Promise<unknown> {
    const client = getSupabaseClient();
    const { data, error } = await client.functions.invoke("group-manage", { body });

    if (error) {
      let payload: unknown = error;
      if (
        typeof error === "object" &&
        error !== null &&
        "context" in error &&
        error.context &&
        typeof (error.context as { json?: () => Promise<unknown> }).json === "function"
      ) {
        try {
          payload = await (error.context as { json: () => Promise<unknown> }).json();
        } catch {
          payload = error;
        }
      }
      const normalized = parseNormalizedError(payload);
      throw new GroupServiceError(normalized.code, normalized.message, normalized.details);
    }

    const maybeErr = ErrorResponseSchema.safeParse(data);
    if (maybeErr.success) {
      throw new GroupServiceError(
        maybeErr.data.error.code,
        maybeErr.data.error.message,
        maybeErr.data.error.details,
      );
    }

    return data;
  }

  return {
    async listGroups(): Promise<GroupDTO[]> {
      const client = getSupabaseClient();
      const { data, error } = await client
        .from("groups")
        .select("*")
        .order("updated_at", { ascending: false });

      if (error) {
        const normalized = parseNormalizedError(error);
        throw new GroupServiceError(normalized.code, normalized.message, normalized.details);
      }

      return (data ?? []).map((row) => GroupDTOSchema.parse(row));
    },

    async getLobbyMembers(groupId: string): Promise<GroupLobbyMemberDTO[]> {
      const client = getSupabaseClient();
      const { data, error } = await client.rpc("get_group_lobby_members", {
        p_group_id: groupId,
      });

      if (error) {
        const normalized = parseNormalizedError(error);
        throw new GroupServiceError(normalized.code, normalized.message, normalized.details);
      }

      const rows = Array.isArray(data) ? data : [];
      return rows.map((row) => GroupLobbyMemberDTOSchema.parse(row));
    },

    async createGroup(input) {
      const req = CreateGroupRequestSchema.parse({
        action: "create_group",
        name: input.name,
        leader_display_name: input.leaderDisplayName,
        vehicle_id: input.vehicleId ?? null,
        budget_note: input.budgetNote ?? null,
      });
      const data = await invokeManage(req);
      return CreateGroupResponseSchema.parse(data);
    },

    async previewInvitation(groupId: string) {
      const req = PreviewInvitationRequestSchema.parse({
        action: "preview_invitation",
        group_id: groupId,
      });
      const data = await invokeManage(req);
      return GroupInvitationPreviewDTOSchema.parse(data);
    },

    async joinGroup(input) {
      const req = JoinGroupRequestSchema.parse({
        action: "join_group",
        group_id: input.groupId,
        display_name: input.displayName,
        claim_member_id: input.claimMemberId ?? null,
        vehicle_id: input.vehicleId ?? null,
        is_copilot: input.isCopilot ?? null,
      });
      const data = await invokeManage(req);
      return JoinGroupResponseSchema.parse(data);
    },

    async transferLeader(input) {
      const req = TransferLeaderRequestSchema.parse({
        action: "transfer_leader",
        group_id: input.groupId,
        new_leader_member_id: input.newLeaderMemberId,
      });
      const data = await invokeManage(req);
      return TransferLeaderResponseSchema.parse(data);
    },

    async setMemberCopilot(input) {
      const req = SetMemberCopilotRequestSchema.parse({
        action: "set_member_copilot",
        group_id: input.groupId,
        member_id: input.memberId,
        vehicle_id: input.vehicleId ?? null,
        is_copilot: input.isCopilot,
      });
      const data = await invokeManage(req);
      return SetMemberCopilotResponseSchema.parse(data);
    },

    async setMemberVehicle(input) {
      const client = getSupabaseClient();

      if (input.vehicleId !== null && input.vehicle) {
        let ownerId = input.vehicle.owner_id;
        if (!ownerId) {
          const { data: userData } = await client.auth.getUser();
          ownerId = userData.user?.id ?? null;
        }

        if (ownerId) {
          if (input.vehicle.is_active) {
            const { error: deactivateError } = await client
              .from("vehicles")
              .update({ is_active: false })
              .eq("owner_id", ownerId)
              .neq("id", input.vehicle.id)
              .eq("is_active", true);

            if (deactivateError) {
              const normalized = parseNormalizedError(deactivateError);
              throw new GroupServiceError(
                normalized.code,
                normalized.message,
                normalized.details,
              );
            }
          }

          const { error: upsertError } = await client
            .from("vehicles")
            .upsert(
              {
                id: input.vehicle.id,
                owner_id: ownerId,
                is_active: input.vehicle.is_active,
                source: input.vehicle.source,
                model_name: input.vehicle.model_name,
                fuel_type: input.vehicle.fuel_type,
                tank_capacity_l: input.vehicle.tank_capacity_l,
                avg_consumption_l_100km: input.vehicle.avg_consumption_l_100km,
                initial_fuel_pct: input.vehicle.initial_fuel_pct,
                updated_at: input.vehicle.updated_at,
              },
              { onConflict: "id" },
            );

          if (upsertError) {
            const normalized = parseNormalizedError(upsertError);
            throw new GroupServiceError(
              normalized.code,
              normalized.message,
              normalized.details,
            );
          }
        }
      }

      const { data, error } = await client
        .from("group_members")
        .update({ vehicle_id: input.vehicleId })
        .eq("id", input.memberId)
        .eq("group_id", input.groupId)
        .select("*")
        .single();

      if (error) {
        const normalized = parseNormalizedError(error);
        throw new GroupServiceError(normalized.code, normalized.message, normalized.details);
      }

      return GroupMemberDTOSchema.parse(data);
    },

    async leaveGroup(groupId: string) {
      const req = LeaveGroupRequestSchema.parse({
        action: "leave_group",
        group_id: groupId,
      });
      const data = await invokeManage(req);
      return LeaveGroupResponseSchema.parse(data);
    },

    async updateGroup(groupId, patch) {
      const client = getSupabaseClient();
      const updatePayload: Record<string, unknown> = {};
      if (patch.name !== undefined) {
        updatePayload.name = patch.name.trim();
      }
      if (patch.settings !== undefined) {
        updatePayload.settings = GroupSettingsDTOSchema.parse(patch.settings);
      }
      if (patch.budget_note !== undefined) {
        updatePayload.budget_note = BudgetNoteSchema.parse(patch.budget_note);
      }

      const { data, error } = await client
        .from("groups")
        .update(updatePayload)
        .eq("id", groupId)
        .select("*")
        .single();

      if (error) {
        const normalized = parseNormalizedError(error);
        throw new GroupServiceError(normalized.code, normalized.message, normalized.details);
      }

      return GroupDTOSchema.parse(data);
    },

    async addUnclaimedSeat(input) {
      const client = getSupabaseClient();
      const { data, error } = await client
        .from("group_members")
        .insert({
          group_id: input.groupId,
          display_name: input.displayName.trim(),
          role: "member",
          claim_status: "unclaimed",
          user_id: null,
          is_copilot: input.isCopilot ?? false,
          marker_color: input.markerColor,
        })
        .select("*")
        .single();

      if (error) {
        const normalized = parseNormalizedError(error);
        throw new GroupServiceError(normalized.code, normalized.message, normalized.details);
      }

      return GroupMemberDTOSchema.parse(data);
    },

    async deleteUnclaimedSeat(memberId: string) {
      const client = getSupabaseClient();
      const { error } = await client
        .from("group_members")
        .delete()
        .eq("id", memberId)
        .eq("claim_status", "unclaimed");

      if (error) {
        const normalized = parseNormalizedError(error);
        throw new GroupServiceError(normalized.code, normalized.message, normalized.details);
      }
    },
  };
}
