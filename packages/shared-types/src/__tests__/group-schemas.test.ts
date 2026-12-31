import { describe, expect, it } from "vitest";
import {
  DEFAULT_GROUP_SETTINGS,
  ERROR_HTTP_STATUS,
  ErrorCodeSchema,
  GroupDTOSchema,
  GroupInvitationPreviewDTOSchema,
  GroupLobbyMemberDTOSchema,
  GroupMemberDTOSchema,
  GroupSettingsDTOSchema,
  GroupStatusSchema,
  buildGroupCustomSchemeUrl,
  buildGroupInviteUrl,
  parseGroupInviteUrl,
} from "../index.ts";

const VALID_UUID = "550e8400-e29b-41d4-a716-446655440000";
const VALID_UUID_2 = "6ba7b810-9dad-41d1-80b4-00c04fd430c8";
const NOW = "2026-12-30T12:00:00.000Z";

describe("Group schemas & error codes (FEAT-003)", () => {
  it("registers COPILOT_LIMIT_REACHED with HTTP 409", () => {
    expect(ERROR_HTTP_STATUS.COPILOT_LIMIT_REACHED).toBe(409);
    expect(ErrorCodeSchema.parse("COPILOT_LIMIT_REACHED")).toBe("COPILOT_LIMIT_REACHED");
  });

  it("validates GroupStatusSchema", () => {
    expect(GroupStatusSchema.parse("planning")).toBe("planning");
    expect(GroupStatusSchema.parse("driving")).toBe("driving");
    expect(GroupStatusSchema.parse("archived")).toBe("archived");
    expect(GroupStatusSchema.safeParse("completed").success).toBe(false);
  });

  it("applies v1 defaults for GroupSettingsDTOSchema", () => {
    const parsed = GroupSettingsDTOSchema.parse({});
    expect(parsed).toEqual({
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
      default_poi_categories: ["fuel", "rest_area"],
    });
    expect(DEFAULT_GROUP_SETTINGS.stop_frequency_km).toBe(100);
  });

  it("enforces budget_note max 60 characters on GroupDTOSchema", () => {
    const valid = GroupDTOSchema.safeParse({
      id: VALID_UUID,
      name: "Ruta Pirineos",
      status: "planning",
      created_by: VALID_UUID_2,
      leader_id: VALID_UUID_2,
      budget_note: "50 €/día aprox.",
      created_at: NOW,
      updated_at: NOW,
    });
    expect(valid.success).toBe(true);

    const tooLong = GroupDTOSchema.safeParse({
      id: VALID_UUID,
      name: "Ruta Pirineos",
      status: "planning",
      created_by: VALID_UUID_2,
      leader_id: VALID_UUID_2,
      budget_note: "a".repeat(61),
      created_at: NOW,
      updated_at: NOW,
    });
    expect(tooLong.success).toBe(false);
  });

  it("validates GroupMemberDTOSchema and GroupLobbyMemberDTOSchema", () => {
    const member = GroupMemberDTOSchema.parse({
      id: VALID_UUID,
      group_id: VALID_UUID_2,
      user_id: null,
      vehicle_id: null,
      display_name: "Marcos",
      role: "member",
      claim_status: "unclaimed",
      is_copilot: false,
      marker_color: "#1E88E5",
      is_hidden_on_map: false,
      joined_at: NOW,
      updated_at: NOW,
    });
    expect(member.claim_status).toBe("unclaimed");

    const lobbyMember = GroupLobbyMemberDTOSchema.parse(member);
    expect(lobbyMember.avg_consumption_l_100km).toBeNull();
  });

  it("validates GroupInvitationPreviewDTOSchema", () => {
    const preview = GroupInvitationPreviewDTOSchema.parse({
      group_id: VALID_UUID,
      name: "Ruta Norte",
      status: "planning",
      leader_display_name: "Alex",
      unclaimed_seats: [
        { id: VALID_UUID_2, display_name: "Marcos", marker_color: "#1E88E5" },
      ],
      is_already_member: false,
    });
    expect(preview.unclaimed_seats).toHaveLength(1);
  });
});

describe("parseGroupInviteUrl allowlist (CONST-SEC-006, Q1)", () => {
  it("accepts valid custom scheme packride://join/{uuid-v4}", () => {
    const url = buildGroupCustomSchemeUrl(VALID_UUID);
    const result = parseGroupInviteUrl(url);
    expect(result).toEqual({
      ok: true,
      invite: {
        group_id: VALID_UUID,
        source: "custom_scheme",
        normalized_url: `packride://join/${VALID_UUID}`,
      },
    });
  });

  it("accepts valid Universal Link https://packride.app/join/{uuid-v4}", () => {
    const url = buildGroupInviteUrl(VALID_UUID);
    const result = parseGroupInviteUrl(url);
    expect(result).toEqual({
      ok: true,
      invite: {
        group_id: VALID_UUID,
        source: "universal_link",
        normalized_url: `https://packride.app/join/${VALID_UUID}`,
      },
    });
  });

  it("rejects http, unknown hosts, non-UUID-v4, and extra path segments", () => {
    expect(parseGroupInviteUrl(`http://packride.app/join/${VALID_UUID}`).ok).toBe(false);
    expect(parseGroupInviteUrl(`https://evil.com/join/${VALID_UUID}`).ok).toBe(false);
    expect(parseGroupInviteUrl(`https://packride.app.evil.com/join/${VALID_UUID}`).ok).toBe(
      false,
    );
    expect(parseGroupInviteUrl("https://packride.app/join/not-a-uuid").ok).toBe(false);
    expect(parseGroupInviteUrl(`https://packride.app/join/${VALID_UUID}/extra`).ok).toBe(false);
    expect(parseGroupInviteUrl(`packride://join/${VALID_UUID}/extra`).ok).toBe(false);
    expect(parseGroupInviteUrl("javascript:alert(1)").ok).toBe(false);
    expect(parseGroupInviteUrl("").ok).toBe(false);
  });
});
