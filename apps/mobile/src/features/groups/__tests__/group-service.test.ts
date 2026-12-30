import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.fn();

vi.mock("../../auth/services/supabase-client.ts", () => ({
  getSupabaseClient: () => ({
    functions: {
      invoke: invokeMock,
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
});
