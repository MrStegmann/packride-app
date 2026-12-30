import { z } from "zod";
import { IsoUtcTimestampSchema, UuidV4Schema } from "./conventions.ts";

export const AuthStateSchema = z.enum([
  "Init",
  "LocalOnly",
  "AnonReady",
  "Anonymous",
  "Linking",
  "Registered",
  "Restoring",
  "ConflictResolutionModal",
  "Deleting",
  "Deleted",
]);
export type AuthState = z.infer<typeof AuthStateSchema>;

export const ProfileDTOSchema = z.object({
  id: UuidV4Schema,
  display_name: z.string().max(80).nullable().default(null),
  is_anonymous: z.boolean().default(true),
  created_at: IsoUtcTimestampSchema,
  updated_at: IsoUtcTimestampSchema,
});
export type ProfileDTO = z.infer<typeof ProfileDTOSchema>;

export const OutboxEntityTypeSchema = z.enum(["profile", "vehicle", "trip_log"]);
export type OutboxEntityType = z.infer<typeof OutboxEntityTypeSchema>;

export const OutboxOperationSchema = z.enum(["upsert", "delete"]);
export type OutboxOperation = z.infer<typeof OutboxOperationSchema>;

export const OutboxStatusSchema = z.enum([
  "pending",
  "retrying",
  "paused",
  "failed",
]);
export type OutboxStatus = z.infer<typeof OutboxStatusSchema>;

export const OutboxEventDTOSchema = z.object({
  id: UuidV4Schema,
  entity_type: OutboxEntityTypeSchema,
  entity_id: UuidV4Schema,
  operation: OutboxOperationSchema,
  payload: z.record(z.string(), z.unknown()).default({}),
  status: OutboxStatusSchema.default("pending"),
  attempts: z.number().int().min(0).max(5).default(0),
  next_retry_at: IsoUtcTimestampSchema.nullable().default(null),
  last_error_code: z.string().min(1).max(64).nullable().default(null),
  created_at: IsoUtcTimestampSchema,
  updated_at: IsoUtcTimestampSchema,
});
export type OutboxEventDTO = z.infer<typeof OutboxEventDTOSchema>;

export const AccountDeleteResponseSchema = z.object({
  deleted: z.literal(true),
  already_deleted: z.boolean().default(false),
  anonymized_trip_logs: z.number().int().min(0),
  completed_at: IsoUtcTimestampSchema,
});
export type AccountDeleteResponseDTO = z.infer<
  typeof AccountDeleteResponseSchema
>;
