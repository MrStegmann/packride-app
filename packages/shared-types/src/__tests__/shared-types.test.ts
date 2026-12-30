import { describe, expect, it } from "vitest";
import {
  ClaimStatusSchema,
  createErrorResponse,
  ERROR_HTTP_STATUS,
  ErrorCodeSchema,
  ErrorResponseSchema,
  FuelTypeSchema,
  getErrorHttpStatus,
  IsoUtcTimestampSchema,
  MARKER_COLOR_PALETTE,
  MarkerColorHexSchema,
  MarkerColorIdSchema,
  MemberRoleSchema,
  PoiCategorySchema,
  ProposalStatusSchema,
  Top3LayoutSchema,
  TripStatusSchema,
  UuidV4Schema,
  VoiceIntentSchema,
  VoteValueSchema,
  type ErrorCode,
} from "../index.ts";

describe("global conventions", () => {
  it("accepts valid RFC 4122 UUID v4 strings", () => {
    expect(
      UuidV4Schema.safeParse("550e8400-e29b-41d4-a716-446655440000").success,
    ).toBe(true);
    expect(
      UuidV4Schema.safeParse("9B1DEB4D-3B7D-4BAD-9BDD-2B0D7B3DCB6D").success,
    ).toBe(true);
  });

  it("rejects non-v4 UUIDs and invalid strings", () => {
    const invalidUuids = [
      "",
      "not-a-uuid",
      "550e8400-e29b-11d4-a716-446655440000", // v1
      "550e8400-e29b-31d4-a716-446655440000", // v3
      "550e8400-e29b-51d4-a716-446655440000", // v5
      "550e8400-e29b-41d4-7716-446655440000", // invalid variant
      null,
      undefined,
    ];
    for (const candidate of invalidUuids) {
      expect(UuidV4Schema.safeParse(candidate).success).toBe(false);
    }
  });

  it("accepts strict ISO-8601 UTC timestamps ending in Z or +00:00", () => {
    expect(IsoUtcTimestampSchema.safeParse("2026-12-30T12:00:00Z").success).toBe(
      true,
    );
    expect(
      IsoUtcTimestampSchema.safeParse("2026-12-30T12:00:00.123Z").success,
    ).toBe(true);
    expect(
      IsoUtcTimestampSchema.safeParse("2026-12-30T12:00:00+00:00").success,
    ).toBe(true);
    expect(
      IsoUtcTimestampSchema.safeParse("2026-12-30T12:00:00.123456+00:00").success,
    ).toBe(true);
  });

  it("rejects local timestamps, non-UTC offsets, and impossible calendar dates", () => {
    const invalidTimestamps = [
      "",
      "2026-12-30T12:00:00", // missing timezone
      "2026-12-30T12:00:00+02:00", // non-UTC offset
      "2026-12-30T12:00:00-01:00", // non-UTC offset
      "2026-02-30T12:00:00Z", // invalid calendar date
      "2026-13-01T00:00:00Z", // invalid month
      "2026-12-30 12:00:00Z", // space separator
      1735560000000,
    ];
    for (const candidate of invalidTimestamps) {
      expect(IsoUtcTimestampSchema.safeParse(candidate).success).toBe(false);
    }
  });
});

describe("error catalog and envelope", () => {
  const expectedStatuses: Record<ErrorCode, number> = {
    UNAUTHORIZED: 401,
    FORBIDDEN_NOT_LEADER: 403,
    FORBIDDEN_COPILOT_VOTE: 403,
    LEADER_CHANGE_BLOCKED_DRIVING: 409,
    COPILOT_LIMIT_REACHED: 409,
    PROPOSAL_ALREADY_CLOSED: 409,
    INVALID_ROUTE_TRANSITION: 409,
    VALIDATION_ERROR: 422,
    GEO_OUT_OF_COVERAGE: 422,
    RATE_LIMITED: 429,
    UPSTREAM_ROUTING_ERROR: 502,
    UPSTREAM_TIMEOUT: 504,
  };

  it("exposes exactly the 12 canonical error codes and HTTP status mappings", () => {
    const codes = ErrorCodeSchema.options;
    expect(codes).toHaveLength(12);
    expect(Object.keys(ERROR_HTTP_STATUS).sort()).toEqual(
      Object.keys(expectedStatuses).sort(),
    );
    for (const code of codes) {
      expect(getErrorHttpStatus(code)).toBe(expectedStatuses[code]);
    }
  });

  it("creates normalized error envelopes with default and explicit details", () => {
    const defaultEnvelope = createErrorResponse(
      "VALIDATION_ERROR",
      "Payload inválido.",
    );
    expect(defaultEnvelope).toEqual({
      error: {
        code: "VALIDATION_ERROR",
        message: "Payload inválido.",
        details: {},
      },
    });

    const withDetails = createErrorResponse(
      "GEO_OUT_OF_COVERAGE",
      "Coordenadas fuera de cobertura de España.",
      { corridor: "Fuengirola-Malaga", lat: 36.54, lng: -4.62 },
    );
    expect(ErrorResponseSchema.safeParse(withDetails).success).toBe(true);
    expect(withDetails.error.details).toEqual({
      corridor: "Fuengirola-Malaga",
      lat: 36.54,
      lng: -4.62,
    });
  });

  it("rejects malformed error envelopes", () => {
    expect(
      ErrorResponseSchema.safeParse({
        error: { code: "UNKNOWN_CODE", message: "Invalid", details: {} },
      }).success,
    ).toBe(false);
    expect(
      ErrorResponseSchema.safeParse({
        error: { code: "UNAUTHORIZED", message: "", details: {} },
      }).success,
    ).toBe(false);
    expect(ErrorResponseSchema.safeParse({ code: "UNAUTHORIZED" }).success).toBe(
      false,
    );
  });
});

describe("domain enums and marker color palette", () => {
  it("validates all 9 enum schemas with exact contract values", () => {
    expect(PoiCategorySchema.options).toEqual([
      "fuel",
      "rest_area",
      "lodging",
      "restaurant",
      "tourism",
    ]);
    expect(MemberRoleSchema.options).toEqual(["leader", "member"]);
    expect(ClaimStatusSchema.options).toEqual(["unclaimed", "claimed"]);
    expect(FuelTypeSchema.options).toEqual([
      "gasolina_95",
      "gasolina_98",
      "diesel",
      "electrico",
    ]);
    expect(Top3LayoutSchema.options).toEqual(["separated", "unified"]);
    expect(TripStatusSchema.options).toEqual([
      "planning",
      "driving",
      "completed",
    ]);
    expect(ProposalStatusSchema.options).toEqual([
      "pending",
      "approved",
      "rejected",
      "expired_approved",
      "expired_rejected",
    ]);
    expect(VoteValueSchema.options).toEqual(["yes", "no"]);
    expect(VoiceIntentSchema.options).toEqual([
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

    expect(FuelTypeSchema.safeParse("gasolina_95").success).toBe(true);
    expect(FuelTypeSchema.safeParse("glp").success).toBe(false);
    expect(PoiCategorySchema.safeParse("fuel").success).toBe(true);
    expect(PoiCategorySchema.safeParse("parking").success).toBe(false);
  });

  it("validates MARKER_COLOR_PALETTE ids and hex values", () => {
    const ids = MarkerColorIdSchema.options;
    const hexes = MarkerColorHexSchema.options;
    expect(ids).toHaveLength(9);
    expect(hexes).toHaveLength(9);

    for (const id of ids) {
      expect(MarkerColorHexSchema.safeParse(MARKER_COLOR_PALETTE[id]).success).toBe(
        true,
      );
    }
    expect(MarkerColorIdSchema.safeParse("color_10").success).toBe(false);
    expect(MarkerColorHexSchema.safeParse("#000000").success).toBe(false);
  });
});
