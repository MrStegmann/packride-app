import { z } from "zod";
import { IsoUtcTimestampSchema, UuidV4Schema } from "./conventions.ts";

export const TripLogDTOSchema = z.object({
  id: UuidV4Schema,
  group_id: UuidV4Schema.nullable().default(null),
  user_id: UuidV4Schema.nullable().default(null),
  display_name: z.string().max(80).default(""),
  title: z.string().max(120).nullable().default(null),
  summary: z.record(z.string(), z.unknown()).default({}),
  completed_at: IsoUtcTimestampSchema,
  updated_at: IsoUtcTimestampSchema,
});
export type TripLogDTO = z.infer<typeof TripLogDTOSchema>;
