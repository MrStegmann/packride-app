import { z } from "zod";
import { IsoUtcTimestampSchema, UuidV4Schema } from "./conventions.ts";

export const TELEMETRY_EVENT = "telemetry_frame" as const;

export const TELEMETRY_DEFAULTS = {
  cityIntervalMs: 2_000,
  highwayIntervalMs: 5_000,
  stoppedIntervalMs: 30_000,
  highwaySpeedThresholdKmh: 80,
  drivingStartSpeedKmh: 15,
  drivingStartHoldMs: 5_000,
  drivingStopSpeedKmh: 5,
  drivingStopHoldMs: 10_000,
  cameraPitchDeg: 50,
  cameraRecenterTimeoutMs: 10_000,
  deadReckoningStartMs: 15_000,
  deadReckoningMaxMs: 120_000,
  deadReckoningRecoveryMs: 1_200,
  speedWarningDeltaKmh: 5,
  defaultPeerOpacity: 0.75,
  offRouteThresholdM: 25,
} as const;

export const TelemetryFrameDTOSchema = z.object({
  member_id: UuidV4Schema,
  seq: z.number().int().positive(),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  heading_deg: z.number().finite().min(0).max(360),
  speed_kmh: z.number().finite().min(0).max(350),
  progress_s_m: z.number().finite().min(0),
  is_driving: z.boolean(),
  is_off_route: z.boolean(),
  is_estimated_dead_reckoning: z.boolean(),
  estimated_range_km: z.number().finite().min(0).nullable().optional(),
  ts: IsoUtcTimestampSchema,
});

export type TelemetryFrameDTO = z.infer<typeof TelemetryFrameDTOSchema>;

export function buildTelemetryChannelName(groupId: string): string {
  const validId = UuidV4Schema.parse(groupId);
  return `group:${validId}:telemetry`;
}
