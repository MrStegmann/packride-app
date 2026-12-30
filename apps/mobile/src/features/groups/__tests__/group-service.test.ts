import { describe, expect, it, vi } from "vitest";

vi.mock("../../auth/services/supabase-client.ts", () => ({
  getSupabaseClient: () => ({}),
}));

import { parseNormalizedError } from "../services/group-service.ts";

describe("group-service error normalization (FEAT-003)", () => {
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
});
