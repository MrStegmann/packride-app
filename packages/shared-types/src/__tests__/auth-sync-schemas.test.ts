import { describe, expect, it } from "vitest";
import {
  AccountDeleteResponseSchema,
  AuthStateSchema,
  OutboxEntityTypeSchema,
  OutboxEventDTOSchema,
  OutboxOperationSchema,
  OutboxStatusSchema,
  ProfileDTOSchema,
  TripLogDTOSchema,
  VehicleProfileDTOSchema,
  VehicleSourceSchema,
} from "../index.ts";

const VALID_UUID_1 = "11111111-1111-4111-8111-111111111111";
const VALID_UUID_2 = "22222222-2222-4222-8222-222222222222";
const VALID_TS = "2026-12-30T14:30:00.000Z";

describe("auth schemas", () => {
  it("validates all AuthState values", () => {
    expect(AuthStateSchema.options).toEqual([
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
    expect(AuthStateSchema.safeParse("UnknownState").success).toBe(false);
  });

  it("validates ProfileDTOSchema and applies defaults", () => {
    const parsed = ProfileDTOSchema.parse({
      id: VALID_UUID_1,
      created_at: VALID_TS,
      updated_at: VALID_TS,
    });
    expect(parsed.display_name).toBeNull();
    expect(parsed.is_anonymous).toBe(true);

    expect(
      ProfileDTOSchema.safeParse({
        id: "not-a-uuid",
        created_at: VALID_TS,
        updated_at: VALID_TS,
      }).success,
    ).toBe(false);

    expect(
      ProfileDTOSchema.safeParse({
        id: VALID_UUID_1,
        display_name: "a".repeat(81),
        created_at: VALID_TS,
        updated_at: VALID_TS,
      }).success,
    ).toBe(false);
  });

  it("validates OutboxEventDTOSchema and enum values", () => {
    expect(OutboxEntityTypeSchema.options).toEqual([
      "profile",
      "vehicle",
      "trip_log",
    ]);
    expect(OutboxOperationSchema.options).toEqual(["upsert", "delete"]);
    expect(OutboxStatusSchema.options).toEqual([
      "pending",
      "retrying",
      "paused",
      "failed",
    ]);

    const parsed = OutboxEventDTOSchema.parse({
      id: VALID_UUID_1,
      entity_type: "vehicle",
      entity_id: VALID_UUID_2,
      operation: "upsert",
      created_at: VALID_TS,
      updated_at: VALID_TS,
    });
    expect(parsed.payload).toEqual({});
    expect(parsed.status).toBe("pending");
    expect(parsed.attempts).toBe(0);
    expect(parsed.next_retry_at).toBeNull();
    expect(parsed.last_error_code).toBeNull();

    expect(
      OutboxEventDTOSchema.safeParse({
        id: VALID_UUID_1,
        entity_type: "vehicle",
        entity_id: VALID_UUID_2,
        operation: "upsert",
        attempts: 6,
        created_at: VALID_TS,
        updated_at: VALID_TS,
      }).success,
    ).toBe(false);
  });

  it("validates AccountDeleteResponseSchema", () => {
    const parsed = AccountDeleteResponseSchema.parse({
      deleted: true,
      anonymized_trip_logs: 3,
      completed_at: VALID_TS,
    });
    expect(parsed.already_deleted).toBe(false);

    expect(
      AccountDeleteResponseSchema.safeParse({
        deleted: false,
        anonymized_trip_logs: 0,
        completed_at: VALID_TS,
      }).success,
    ).toBe(false);

    expect(
      AccountDeleteResponseSchema.safeParse({
        deleted: true,
        anonymized_trip_logs: -1,
        completed_at: VALID_TS,
      }).success,
    ).toBe(false);
  });
});

describe("vehicle schema", () => {
  it("validates VehicleProfileDTOSchema including nullable owner_id for LocalOnly", () => {
    expect(VehicleSourceSchema.options).toEqual(["catalog", "manual"]);

    const parsed = VehicleProfileDTOSchema.parse({
      id: VALID_UUID_1,
      owner_id: null,
      source: "catalog",
      model_name: "Yamaha MT-07",
      fuel_type: "gasolina_95",
      tank_capacity_l: 14,
      avg_consumption_l_100km: 4.2,
      initial_fuel_pct: 80,
      updated_at: VALID_TS,
    });
    expect(parsed.is_active).toBe(true);
    expect(parsed.owner_id).toBeNull();

    expect(
      VehicleProfileDTOSchema.safeParse({
        id: VALID_UUID_1,
        owner_id: VALID_UUID_2,
        source: "manual",
        model_name: "",
        fuel_type: "gasolina_95",
        tank_capacity_l: 14,
        avg_consumption_l_100km: 4.2,
        initial_fuel_pct: 80,
        updated_at: VALID_TS,
      }).success,
    ).toBe(false);

    expect(
      VehicleProfileDTOSchema.safeParse({
        id: VALID_UUID_1,
        owner_id: VALID_UUID_2,
        source: "manual",
        model_name: "Honda CB500X",
        fuel_type: "gasolina_95",
        tank_capacity_l: 0,
        avg_consumption_l_100km: 3.6,
        initial_fuel_pct: 101,
        updated_at: VALID_TS,
      }).success,
    ).toBe(false);
  });
});

describe("trip log schema", () => {
  it("validates TripLogDTOSchema including anonymized null user_id", () => {
    const parsed = TripLogDTOSchema.parse({
      id: VALID_UUID_1,
      completed_at: VALID_TS,
      updated_at: VALID_TS,
    });
    expect(parsed.group_id).toBeNull();
    expect(parsed.user_id).toBeNull();
    expect(parsed.display_name).toBe("");
    expect(parsed.title).toBeNull();
    expect(parsed.summary).toEqual({});

    expect(
      TripLogDTOSchema.safeParse({
        id: VALID_UUID_1,
        title: "x".repeat(121),
        completed_at: VALID_TS,
        updated_at: VALID_TS,
      }).success,
    ).toBe(false);
  });
});
