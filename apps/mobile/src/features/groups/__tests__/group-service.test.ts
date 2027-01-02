import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.fn();
const fromMock = vi.fn();
const getUserMock = vi.fn();

vi.mock("../../auth/services/supabase-client.ts", () => ({
  getSupabaseClient: () => ({
    functions: {
      invoke: invokeMock,
    },
    from: fromMock,
    auth: {
      getUser: getUserMock,
    },
  }),
}));

import {
  createSupabaseGroupService,
  GroupServiceError,
  parseNormalizedError,
} from "../services/group-service.ts";

const GROUP_ID = "11111111-1111-4111-8111-111111111111";
const SEAT_ID = "22222222-2222-4222-8222-222222222222";

describe("group-service error normalization (FEAT-003)", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    fromMock.mockReset();
    getUserMock.mockReset();
  });

  it("passes through normalized ErrorResponse payloads", () => {
    const err = parseNormalizedError({
      error: {
        code: "COPILOT_LIMIT_REACHED",
        message: "Ya existe un copiloto.",
        details: { vehicle_id: "abc" },
      },
    });
    expect(err.code).toBe("COPILOT_LIMIT_REACHED");
    expect(err.message).toBe("Ya existe un copiloto.");
  });

  it("maps raw postgres errors to normalized error codes", () => {
    expect(parseNormalizedError({ code: "23505", message: "duplicate key" }).code).toBe(
      "COPILOT_LIMIT_REACHED",
    );
    expect(
      parseNormalizedError({ message: "LEADER_CHANGE_BLOCKED_DRIVING: blocked" }).code,
    ).toBe("LEADER_CHANGE_BLOCKED_DRIVING");
    expect(parseNormalizedError({ message: "FORBIDDEN_NOT_LEADER: nope" }).code).toBe(
      "FORBIDDEN_NOT_LEADER",
    );
    expect(parseNormalizedError({ code: "42501", message: "permission denied" }).code).toBe(
      "FORBIDDEN_NOT_LEADER",
    );
    expect(parseNormalizedError({ message: "UNAUTHORIZED: bad jwt" }).code).toBe("UNAUTHORIZED");
    expect(
      parseNormalizedError({
        code: "23503",
        message: 'insert or update on table "group_members" violates foreign key constraint "group_members_vehicle_id_fkey"',
      }),
    ).toMatchObject({
      code: "VALIDATION_ERROR",
      message: "El vehículo seleccionado aún no está sincronizado en el servidor.",
    });
    expect(parseNormalizedError("unknown").code).toBe("VALIDATION_ERROR");
  });

  it("sends preview_invitation action and validates GroupInvitationPreviewDTO response", async () => {
    const validPreview = {
      group_id: GROUP_ID,
      name: "Ruta Sierra Norte",
      status: "planning",
      leader_display_name: "Ana",
      unclaimed_seats: [
        {
          id: SEAT_ID,
          display_name: "Invitado 1",
          marker_color: "#1E88E5",
          is_copilot: true,
        },
      ],
      is_already_member: false,
    };

    invokeMock.mockResolvedValueOnce({ data: validPreview, error: null });
    const service = createSupabaseGroupService();

    const result = await service.previewInvitation(GROUP_ID);

    expect(invokeMock).toHaveBeenCalledWith("group-manage", {
      body: {
        action: "preview_invitation",
        group_id: GROUP_ID,
      },
    });
    expect(result).toEqual(validPreview);
  });

  it("rejects previewInvitation responses that fail GroupInvitationPreviewDTOSchema", async () => {
    invokeMock.mockResolvedValueOnce({
      data: {
        group_id: "not-a-uuid",
        name: "Ruta Inválida",
      },
      error: null,
    });
    const service = createSupabaseGroupService();

    await expect(service.previewInvitation(GROUP_ID)).rejects.toThrow();
  });

  it("throws normalized GroupServiceError when previewInvitation returns an error context", async () => {
    invokeMock.mockResolvedValueOnce({
      data: null,
      error: {
        context: {
          json: async () => ({
            error: {
              code: "UNAUTHORIZED",
              message: "Sesión requerida.",
              details: {},
            },
          }),
        },
      },
    });
    const service = createSupabaseGroupService();

    await expect(service.previewInvitation(GROUP_ID)).rejects.toMatchObject({
      name: "GroupServiceError",
      code: "UNAUTHORIZED",
      message: "Sesión requerida.",
    });
  });

  it("throws GroupServiceError when previewInvitation returns ErrorResponse in data", async () => {
    invokeMock.mockResolvedValueOnce({
      data: {
        error: {
          code: "VALIDATION_ERROR",
          message: "Grupo no encontrado.",
          details: {},
        },
      },
      error: null,
    });
    const service = createSupabaseGroupService();

    const err = await service.previewInvitation(GROUP_ID).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GroupServiceError);
    expect((err as GroupServiceError).code).toBe("VALIDATION_ERROR");
    expect((err as GroupServiceError).message).toBe("Grupo no encontrado.");
  });

  it("upserts the vehicle and deactivates other active vehicles before updating group_members", async () => {
    const ownerId = "33333333-3333-4333-8333-333333333333";
    const vehicleId = "44444444-4444-4444-8444-444444444444";
    const callOrder: string[] = [];

    const deactivateEq3 = vi.fn().mockImplementation(async () => {
      callOrder.push("deactivate_other_active_vehicles");
      return { error: null };
    });
    const deactivateNeq = vi.fn(() => ({ eq: deactivateEq3 }));
    const deactivateEq1 = vi.fn(() => ({ neq: deactivateNeq }));
    const deactivateUpdate = vi.fn(() => ({ eq: deactivateEq1 }));

    const upsertFn = vi.fn().mockImplementation(async () => {
      callOrder.push("upsert_vehicle");
      return { error: null };
    });

    const singleFn = vi.fn().mockImplementation(async () => {
      callOrder.push("update_group_member");
      return {
        data: {
          id: SEAT_ID,
          group_id: GROUP_ID,
          user_id: ownerId,
          vehicle_id: vehicleId,
          display_name: "Piloto",
          role: "leader",
          claim_status: "claimed",
          is_copilot: false,
          is_hidden_on_map: false,
          marker_color: "#1E88E5",
          joined_at: "2027-01-01T11:30:00.000Z",
          updated_at: "2027-01-01T11:31:00.000Z",
        },
        error: null,
      };
    });
    const selectFn = vi.fn(() => ({ single: singleFn }));
    const memberEq2 = vi.fn(() => ({ select: selectFn }));
    const memberEq1 = vi.fn(() => ({ eq: memberEq2 }));
    const memberUpdate = vi.fn(() => ({ eq: memberEq1 }));

    fromMock.mockImplementation((table: string) => {
      if (table === "vehicles") {
        return {
          update: deactivateUpdate,
          upsert: upsertFn,
        };
      }
      if (table === "group_members") {
        return {
          update: memberUpdate,
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    const service = createSupabaseGroupService();
    const result = await service.setMemberVehicle({
      groupId: GROUP_ID,
      memberId: SEAT_ID,
      vehicleId,
      vehicle: {
        id: vehicleId,
        owner_id: ownerId,
        is_active: true,
        source: "catalog",
        model_name: "Seat Ibiza",
        fuel_type: "gasolina_95",
        tank_capacity_l: 40,
        avg_consumption_l_100km: 5.5,
        initial_fuel_pct: 80,
        updated_at: "2027-01-01T11:30:00.000Z",
      },
    });

    expect(callOrder).toEqual([
      "deactivate_other_active_vehicles",
      "upsert_vehicle",
      "update_group_member",
    ]);
    expect(upsertFn).toHaveBeenCalledWith(
      expect.objectContaining({
        id: vehicleId,
        owner_id: ownerId,
        is_active: true,
        model_name: "Seat Ibiza",
      }),
      { onConflict: "id" },
    );
    expect(result.vehicle_id).toBe(vehicleId);
  });

  it("sends is_copilot when joining a group", async () => {
    invokeMock.mockResolvedValueOnce({
      data: {
        already_member: false,
        member: {
          id: SEAT_ID,
          group_id: GROUP_ID,
          user_id: "33333333-3333-4333-8333-333333333333",
          vehicle_id: null,
          display_name: "Lucía",
          role: "member",
          claim_status: "claimed",
          is_copilot: true,
          is_hidden_on_map: false,
          marker_color: "#1E88E5",
          joined_at: "2027-01-01T11:30:00.000Z",
          updated_at: "2027-01-01T11:31:00.000Z",
        },
      },
      error: null,
    });
    const service = createSupabaseGroupService();

    const result = await service.joinGroup({
      groupId: GROUP_ID,
      displayName: "Lucía",
      claimMemberId: null,
      isCopilot: true,
    });

    expect(invokeMock).toHaveBeenCalledWith("group-manage", {
      body: {
        action: "join_group",
        group_id: GROUP_ID,
        display_name: "Lucía",
        claim_member_id: null,
        vehicle_id: null,
        is_copilot: true,
      },
    });
    expect(result.member.is_copilot).toBe(true);
  });
});
