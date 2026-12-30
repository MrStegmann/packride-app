import { describe, expect, it } from "vitest";
import type { TripLogDTO, VehicleProfileDTO } from "@packride/shared-types";
import { resolveLoginConflict } from "../services/conflict-resolver.ts";

const OWNER_ID = "11111111-1111-4111-8111-111111111111";

function makeVehicle(
  id: string,
  modelName: string,
  updatedAt: string,
  isActive = true,
): VehicleProfileDTO {
  return {
    id,
    owner_id: OWNER_ID,
    is_active: isActive,
    source: "catalog",
    model_name: modelName,
    fuel_type: "gasolina_95",
    tank_capacity_l: 14,
    avg_consumption_l_100km: 4.2,
    initial_fuel_pct: 80,
    updated_at: updatedAt,
  };
}

function makeTripLog(
  id: string,
  title: string,
  updatedAt: string,
): TripLogDTO {
  return {
    id,
    group_id: null,
    user_id: OWNER_ID,
    display_name: "Rider",
    title,
    summary: {},
    completed_at: updatedAt,
    updated_at: updatedAt,
  };
}

let seq = 0;
const deterministicId = () => {
  seq += 1;
  return `99999999-9999-4999-8999-${String(seq).padStart(12, "0")}`;
};

describe("resolveLoginConflict", () => {
  const sharedVId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
  const localOnlyVId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
  const remoteOnlyVId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
  const sharedLogId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
  const localLogId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
  const remoteLogId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3";

  const local = {
    vehicles: [
      makeVehicle(sharedVId, "Local Newer", "2026-12-30T14:00:00.000Z", true),
      makeVehicle(localOnlyVId, "Local Only", "2026-12-30T11:00:00.000Z", false),
    ],
    tripLogs: [
      makeTripLog(sharedLogId, "Shared Tie Local", "2026-12-30T12:00:00.000Z"),
      makeTripLog(localLogId, "Local Log", "2026-12-30T10:00:00.000Z"),
    ],
  };

  const remote = {
    vehicles: [
      makeVehicle(sharedVId, "Remote Older", "2026-12-30T12:00:00.000Z", true),
      makeVehicle(remoteOnlyVId, "Remote Only", "2026-12-30T15:00:00.000Z", false),
    ],
    tripLogs: [
      makeTripLog(sharedLogId, "Shared Tie Remote", "2026-12-30T12:00:00.000Z"),
      makeTripLog(remoteLogId, "Remote Log", "2026-12-30T09:00:00.000Z"),
    ],
  };

  it("restore_cloud replaces local with remote and enqueues nothing", () => {
    const res = resolveLoginConflict(local, remote, "restore_cloud");
    expect(res.vehicles).toEqual(remote.vehicles);
    expect(res.tripLogs).toEqual(remote.tripLogs);
    expect(res.outboxEvents).toEqual([]);
  });

  it("merge applies LWW per entity, unions trip_logs, breaks ties toward remote, and enforces single active vehicle", () => {
    const res = resolveLoginConflict(local, remote, "merge", {
      targetOwnerId: OWNER_ID,
      nowIso: "2026-12-30T16:00:00.000Z",
      generateId: deterministicId,
    });

    expect(res.vehicles).toHaveLength(3);
    expect(res.vehicles.find((v) => v.id === sharedVId)?.model_name).toBe("Local Newer");
    expect(res.vehicles.find((v) => v.id === localOnlyVId)?.model_name).toBe("Local Only");
    expect(res.vehicles.find((v) => v.id === remoteOnlyVId)?.model_name).toBe("Remote Only");

    // Single active vehicle invariant (GAP-05): newest updated_at is remoteOnlyVId (15:00)
    const activeVehicles = res.vehicles.filter((v) => v.is_active);
    expect(activeVehicles).toHaveLength(1);
    expect(activeVehicles[0]?.id).toBe(remoteOnlyVId);

    // Trip logs unioned without duplicates; tie favors remote
    expect(res.tripLogs).toHaveLength(3);
    expect(res.tripLogs.find((t) => t.id === sharedLogId)?.title).toBe("Shared Tie Remote");

    // Outbox backs up all merged entities; inactive vehicle upserts precede active one
    expect(res.outboxEvents).toHaveLength(6);
    expect(res.outboxEvents.every((e) => e.operation === "upsert")).toBe(true);
    const mergedVehicleOps = res.outboxEvents
      .filter((e) => e.entity_type === "vehicle")
      .map((e) => `${e.operation}:${String(e.payload.is_active)}`);
    expect(mergedVehicleOps).toEqual([
      "upsert:false",
      "upsert:false",
      "upsert:true",
    ]);
    for (let i = 1; i < res.outboxEvents.length; i += 1) {
      expect(Date.parse(res.outboxEvents[i]!.created_at)).toBeGreaterThan(
        Date.parse(res.outboxEvents[i - 1]!.created_at),
      );
    }
  });

  it("keep_local retains local rows and enqueues deletes for remote-only records", () => {
    const res = resolveLoginConflict(local, remote, "keep_local", {
      targetOwnerId: OWNER_ID,
      nowIso: "2026-12-30T16:00:00.000Z",
      generateId: deterministicId,
    });

    expect(res.vehicles).toEqual(local.vehicles);
    expect(res.tripLogs).toEqual(local.tripLogs);

    const deleteEvents = res.outboxEvents.filter((e) => e.operation === "delete");
    expect(deleteEvents).toHaveLength(2);
    expect(deleteEvents.map((e) => e.entity_id).sort()).toEqual(
      [remoteLogId, remoteOnlyVId].sort(),
    );

    // Vehicle outbox ordering: delete -> inactive upsert -> active upsert
    const keepLocalVehicleOps = res.outboxEvents
      .filter((e) => e.entity_type === "vehicle")
      .map((e) =>
        e.operation === "delete"
          ? "delete"
          : `upsert:${String(e.payload.is_active)}`,
      );
    expect(keepLocalVehicleOps).toEqual([
      "delete",
      "upsert:false",
      "upsert:true",
    ]);
    for (let i = 1; i < res.outboxEvents.length; i += 1) {
      expect(Date.parse(res.outboxEvents[i]!.created_at)).toBeGreaterThan(
        Date.parse(res.outboxEvents[i - 1]!.created_at),
      );
    }
  });

  it("cancel returns local data untouched with empty outbox", () => {
    const res = resolveLoginConflict(local, remote, "cancel");
    expect(res.vehicles).toEqual(local.vehicles);
    expect(res.tripLogs).toEqual(local.tripLogs);
    expect(res.outboxEvents).toEqual([]);
  });
});
