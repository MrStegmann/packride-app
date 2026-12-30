import { describe, expect, it } from "vitest";
import {
  buildTelemetryChannelName,
  DEFAULT_GROUP_SETTINGS,
  GroupSettingsDTOSchema,
  TELEMETRY_DEFAULTS,
  TELEMETRY_EVENT,
  TelemetryFrameDTOSchema,
} from "../index.ts";

const VALID_UUID = "880e8400-e29b-41d4-a716-446655440003";
const VALID_TS = "2026-12-30T12:05:10.250Z";

function createValidFrame(overrides: Record<string, unknown> = {}) {
  return {
    member_id: VALID_UUID,
    seq: 1,
    lat: 36.5512,
    lng: -4.611,
    heading_deg: 42.5,
    speed_kmh: 78.4,
    progress_s_m: 1420.5,
    is_driving: true,
    is_off_route: false,
    is_estimated_dead_reckoning: false,
    estimated_range_km: 185,
    ts: VALID_TS,
    ...overrides,
  };
}

describe("TelemetryFrameDTOSchema", () => {
  it("accepts a valid telemetry frame", () => {
    const parsed = TelemetryFrameDTOSchema.safeParse(createValidFrame());
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.member_id).toBe(VALID_UUID);
      expect(parsed.data.seq).toBe(1);
    }
  });

  it("allows estimated_range_km to be null or omitted", () => {
    expect(
      TelemetryFrameDTOSchema.safeParse(createValidFrame({ estimated_range_km: null })).success,
    ).toBe(true);
    const frameWithoutRange = createValidFrame();
    delete (frameWithoutRange as Record<string, unknown>).estimated_range_km;
    expect(TelemetryFrameDTOSchema.safeParse(frameWithoutRange).success).toBe(true);
  });

  it("rejects non-positive seq, invalid coordinates, speed, heading, and non-UTC timestamp", () => {
    expect(TelemetryFrameDTOSchema.safeParse(createValidFrame({ seq: 0 })).success).toBe(false);
    expect(TelemetryFrameDTOSchema.safeParse(createValidFrame({ seq: -5 })).success).toBe(false);
    expect(TelemetryFrameDTOSchema.safeParse(createValidFrame({ seq: 1.5 })).success).toBe(false);
    expect(TelemetryFrameDTOSchema.safeParse(createValidFrame({ lat: 91 })).success).toBe(false);
    expect(TelemetryFrameDTOSchema.safeParse(createValidFrame({ lng: -181 })).success).toBe(false);
    expect(TelemetryFrameDTOSchema.safeParse(createValidFrame({ heading_deg: 361 })).success).toBe(false);
    expect(TelemetryFrameDTOSchema.safeParse(createValidFrame({ speed_kmh: -1 })).success).toBe(false);
    expect(TelemetryFrameDTOSchema.safeParse(createValidFrame({ speed_kmh: 400 })).success).toBe(false);
    expect(TelemetryFrameDTOSchema.safeParse(createValidFrame({ progress_s_m: -10 })).success).toBe(false);
    expect(TelemetryFrameDTOSchema.safeParse(createValidFrame({ member_id: "not-a-uuid" })).success).toBe(false);
    expect(TelemetryFrameDTOSchema.safeParse(createValidFrame({ ts: "2026-12-30 12:00:00" })).success).toBe(false);
  });

  it("exposes expected telemetry constants and channel builder", () => {
    expect(TELEMETRY_EVENT).toBe("telemetry_frame");
    expect(TELEMETRY_DEFAULTS.cityIntervalMs).toBe(2000);
    expect(TELEMETRY_DEFAULTS.highwayIntervalMs).toBe(5000);
    expect(TELEMETRY_DEFAULTS.stoppedIntervalMs).toBe(30000);
    expect(TELEMETRY_DEFAULTS.cameraPitchDeg).toBe(50);
    expect(TELEMETRY_DEFAULTS.defaultPeerOpacity).toBe(0.75);
    expect(buildTelemetryChannelName(VALID_UUID)).toBe(`group:${VALID_UUID}:telemetry`);
    expect(() => buildTelemetryChannelName("invalid")).toThrow();
  });
});

describe("GroupSettingsDTOSchema.peer_marker_opacity", () => {
  it("defaults peer_marker_opacity to 0.75 for backward compatibility", () => {
    expect(DEFAULT_GROUP_SETTINGS.peer_marker_opacity).toBe(0.75);
    const parsed = GroupSettingsDTOSchema.parse({});
    expect(parsed.peer_marker_opacity).toBe(0.75);
    expect(parsed.lagging_threshold_km).toBe(2);
    expect(parsed.lagging_threshold_min).toBe(2);
  });

  it("validates peer_marker_opacity bounds [0.2, 1]", () => {
    expect(GroupSettingsDTOSchema.safeParse({ peer_marker_opacity: 0.2 }).success).toBe(true);
    expect(GroupSettingsDTOSchema.safeParse({ peer_marker_opacity: 1 }).success).toBe(true);
    expect(GroupSettingsDTOSchema.safeParse({ peer_marker_opacity: 0.19 }).success).toBe(false);
    expect(GroupSettingsDTOSchema.safeParse({ peer_marker_opacity: 1.01 }).success).toBe(false);
  });
});
