import { z } from "zod";
import { IsoUtcTimestampSchema, UuidV4Schema } from "./conventions.ts";
import {
  CombustionFuelTypeSchema,
  FuelTypeSchema,
  Top3LayoutSchema,
} from "./enums.ts";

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

export const VehicleCatalogCategorySchema = z.enum([
  "naked",
  "trail",
  "touring",
  "scooter",
  "sport",
]);
export type VehicleCatalogCategory = z.infer<
  typeof VehicleCatalogCategorySchema
>;

export const VehicleCatalogEntrySchema = z.object({
  id: z.string().min(1, "Catalog entry id must not be empty."),
  brand: z.string().min(1, "Brand must not be empty."),
  model_name: z.string().min(1, "Model name must not be empty."),
  fuel_type: CombustionFuelTypeSchema,
  tank_capacity_l: z.number().positive("Tank capacity must be greater than 0."),
  avg_consumption_l_100km: z
    .number()
    .positive("Average consumption must be greater than 0."),
  category: VehicleCatalogCategorySchema,
});
export type VehicleCatalogEntry = z.infer<typeof VehicleCatalogEntrySchema>;

export const SnoozeIntervalMinSchema = z.union([
  z.literal(5),
  z.literal(10),
  z.literal(15),
]);
export type SnoozeIntervalMin = z.infer<typeof SnoozeIntervalMinSchema>;

export const UserPreferencesSchema = z.object({
  peer_map_opacity_pct: z
    .number()
    .int("Peer map opacity must be an integer.")
    .min(25, "Peer map opacity must be at least 25%.")
    .max(100, "Peer map opacity must be at most 100%."),
  top3_layout: Top3LayoutSchema,
  snooze_interval_min: SnoozeIntervalMinSchema,
  voice_enabled: z.boolean(),
  tts_feedback: z.boolean(),
});
export type UserPreferences = z.infer<typeof UserPreferencesSchema>;

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  peer_map_opacity_pct: 75,
  top3_layout: "separated",
  snooze_interval_min: 10,
  voice_enabled: true,
  tts_feedback: true,
};
