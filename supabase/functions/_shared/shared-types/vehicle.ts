import { z } from "zod";
import { IsoUtcTimestampSchema, UuidV4Schema } from "./conventions.ts";
import { FuelTypeSchema } from "./enums.ts";

export const VehicleSourceSchema = z.enum(["catalog", "manual"]);
export type VehicleSource = z.infer<typeof VehicleSourceSchema>;

export const VehicleProfileDTOSchema = z.object({
  id: UuidV4Schema,
  owner_id: UuidV4Schema.nullable(),
  is_active: z.boolean().default(true),
  source: VehicleSourceSchema,
  model_name: z.string().min(1, "Model name must not be empty."),
  fuel_type: FuelTypeSchema,
  tank_capacity_l: z.number().positive("Tank capacity must be greater than 0."),
  avg_consumption_l_100km: z
    .number()
    .positive("Average consumption must be greater than 0."),
  initial_fuel_pct: z
    .number()
    .min(0, "Initial fuel percentage must be at least 0.")
    .max(100, "Initial fuel percentage must be at most 100."),
  updated_at: IsoUtcTimestampSchema,
});
export type VehicleProfileDTO = z.infer<typeof VehicleProfileDTOSchema>;
