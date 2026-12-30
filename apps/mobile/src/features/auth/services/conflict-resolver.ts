import type {
  OutboxEventDTO,
  TripLogDTO,
  VehicleProfileDTO,
} from "@packride/shared-types";
import { pickLatestLww } from "../../sync/engine/sync-engine.ts";

export type ConflictChoice = "restore_cloud" | "merge" | "keep_local" | "cancel";

export interface DomainSnapshot {
  vehicles: VehicleProfileDTO[];
  tripLogs: TripLogDTO[];
}

export interface ResolveConflictOptions {
  targetOwnerId?: string;
  nowIso?: string;
  generateId?: () => string;
}

export interface ResolvedConflictResult {
  vehicles: VehicleProfileDTO[];
  tripLogs: TripLogDTO[];
  outboxEvents: OutboxEventDTO[];
}

function defaultGenerateId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Enforces GAP-05 invariant: at most/exactly one active vehicle in v1 when vehicles exist.
 * Selects the vehicle with the newest UTC `updated_at` (deterministic tie-breaker by `id`).
 */
function normalizeSingleActiveVehicle(
  vehicles: VehicleProfileDTO[],
): VehicleProfileDTO[] {
  if (vehicles.length === 0) {
    return [];
  }

  const sorted = [...vehicles].sort((a, b) => {
    const diff = Date.parse(b.updated_at) - Date.parse(a.updated_at);
    if (diff !== 0) {
      return diff;
    }
    return a.id.localeCompare(b.id);
  });

  const activeId = sorted[0]?.id;
  return vehicles.map((v) => ({
    ...v,
    is_active: v.id === activeId,
  }));
}

function applyOwnerId(
  vehicles: VehicleProfileDTO[],
  tripLogs: TripLogDTO[],
  ownerId?: string,
): { vehicles: VehicleProfileDTO[]; tripLogs: TripLogDTO[] } {
  if (!ownerId) {
    return { vehicles, tripLogs };
  }
  return {
    vehicles: vehicles.map((v) => ({ ...v, owner_id: ownerId })),
    tripLogs: tripLogs.map((log) => ({
      ...log,
      user_id: log.display_name === "Usuario eliminado" ? null : ownerId,
    })),
  };
}

function createOutboxEvent(
  generateId: () => string,
  nowIso: string,
  entityType: OutboxEventDTO["entity_type"],
  entityId: string,
  operation: OutboxEventDTO["operation"],
  payload: Record<string, unknown>,
): OutboxEventDTO {
  return {
    id: generateId(),
    entity_type: entityType,
    entity_id: entityId,
    operation,
    payload,
    status: "pending",
    attempts: 0,
    next_retry_at: null,
    last_error_code: null,
    created_at: nowIso,
    updated_at: nowIso,
  };
}

/**
 * Pure deterministic conflict resolver for Log In with existing local data
 * per `contracts/local-storage-and-sync.md`.
 */
export function resolveLoginConflict(
  local: DomainSnapshot,
  remote: DomainSnapshot,
  choice: ConflictChoice,
  options: ResolveConflictOptions = {},
): ResolvedConflictResult {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const baseMs = Date.parse(nowIso);
  let eventOffsetMs = 0;
  const nextEventIso = () => new Date(baseMs + eventOffsetMs++).toISOString();
  const generateId = options.generateId ?? defaultGenerateId;

  if (choice === "cancel") {
    return {
      vehicles: local.vehicles,
      tripLogs: local.tripLogs,
      outboxEvents: [],
    };
  }

  if (choice === "restore_cloud") {
    const hasActiveRemote = remote.vehicles.some((v) => v.is_active);
    const vehicles = hasActiveRemote
      ? remote.vehicles
      : normalizeSingleActiveVehicle(remote.vehicles);
    return {
      vehicles,
      tripLogs: remote.tripLogs,
      outboxEvents: [],
    };
  }

  if (choice === "keep_local") {
    const owned = applyOwnerId(local.vehicles, local.tripLogs, options.targetOwnerId);
    const outboxEvents: OutboxEventDTO[] = [];

    const localVehicleIds = new Set(owned.vehicles.map((v) => v.id));
    const localTripLogIds = new Set(owned.tripLogs.map((t) => t.id));

    // Order vehicle mutations so delete -> inactive upsert -> active upsert,
    // avoiding unique index violations on vehicles_one_active_per_owner_idx.
    for (const rv of remote.vehicles) {
      if (!localVehicleIds.has(rv.id)) {
        outboxEvents.push(
          createOutboxEvent(generateId, nextEventIso(), "vehicle", rv.id, "delete", { id: rv.id }),
        );
      }
    }
    const orderedLocalVehicles = [
      ...owned.vehicles.filter((v) => !v.is_active),
      ...owned.vehicles.filter((v) => v.is_active),
    ];
    for (const v of orderedLocalVehicles) {
      outboxEvents.push(
        createOutboxEvent(generateId, nextEventIso(), "vehicle", v.id, "upsert", { ...v }),
      );
    }

    for (const log of owned.tripLogs) {
      outboxEvents.push(
        createOutboxEvent(generateId, nextEventIso(), "trip_log", log.id, "upsert", { ...log }),
      );
    }
    for (const rlog of remote.tripLogs) {
      if (!localTripLogIds.has(rlog.id)) {
        outboxEvents.push(
          createOutboxEvent(generateId, nextEventIso(), "trip_log", rlog.id, "delete", {
            id: rlog.id,
          }),
        );
      }
    }

    return {
      vehicles: owned.vehicles,
      tripLogs: owned.tripLogs,
      outboxEvents,
    };
  }

  // choice === "merge": LWW per vehicle id + union trip_logs without duplicates.
  const vehicleMap = new Map<string, VehicleProfileDTO>();
  for (const rv of remote.vehicles) {
    vehicleMap.set(rv.id, rv);
  }
  for (const lv of local.vehicles) {
    const existing = vehicleMap.get(lv.id);
    vehicleMap.set(lv.id, existing ? pickLatestLww(lv, existing) : lv);
  }

  const tripLogMap = new Map<string, TripLogDTO>();
  for (const rlog of remote.tripLogs) {
    tripLogMap.set(rlog.id, rlog);
  }
  for (const llog of local.tripLogs) {
    const existing = tripLogMap.get(llog.id);
    tripLogMap.set(llog.id, existing ? pickLatestLww(llog, existing) : llog);
  }

  const mergedVehicles = normalizeSingleActiveVehicle([...vehicleMap.values()]);
  const mergedTripLogs = [...tripLogMap.values()];
  const owned = applyOwnerId(mergedVehicles, mergedTripLogs, options.targetOwnerId);

  // Inactive vehicle upserts must precede the active vehicle upsert on FIFO sync
  // to avoid unique index violations on vehicles_one_active_per_owner_idx.
  const orderedMergedVehicles = [
    ...owned.vehicles.filter((v) => !v.is_active),
    ...owned.vehicles.filter((v) => v.is_active),
  ];

  const outboxEvents: OutboxEventDTO[] = [
    ...orderedMergedVehicles.map((v) =>
      createOutboxEvent(generateId, nextEventIso(), "vehicle", v.id, "upsert", { ...v }),
    ),
    ...owned.tripLogs.map((log) =>
      createOutboxEvent(generateId, nextEventIso(), "trip_log", log.id, "upsert", { ...log }),
    ),
  ];

  return {
    vehicles: owned.vehicles,
    tripLogs: owned.tripLogs,
    outboxEvents,
  };
}
