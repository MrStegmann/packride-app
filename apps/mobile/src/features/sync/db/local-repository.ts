import {
  GroupDTOSchema,
  GroupLobbyMemberDTOSchema,
  OutboxEventDTOSchema,
  ProfileDTOSchema,
  TripLogDTOSchema,
  VehicleProfileDTOSchema,
  type GroupDTO,
  type GroupLobbyMemberDTO,
  type OutboxEventDTO,
  type ProfileDTO,
  type TripLogDTO,
  type VehicleProfileDTO,
} from "@packride/shared-types";
import { SQLITE_SCHEMA_STATEMENTS } from "./sqlite-schema.ts";

export interface SqliteExecutor {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, params?: unknown[]): Promise<unknown>;
  getAllAsync<T>(sql: string, params?: unknown[]): Promise<T[]>;
  getFirstAsync<T>(sql: string, params?: unknown[]): Promise<T | null>;
  withTransactionAsync(task: () => Promise<void>): Promise<void>;
}

interface RawProfileRow {
  id: string;
  display_name: string | null;
  is_anonymous: number;
  created_at: string;
  updated_at: string;
}

interface RawVehicleRow {
  id: string;
  owner_id: string | null;
  is_active: number;
  source: string;
  model_name: string;
  fuel_type: string;
  tank_capacity_l: number;
  avg_consumption_l_100km: number;
  initial_fuel_pct: number;
  updated_at: string;
}

interface RawTripLogRow {
  id: string;
  group_id: string | null;
  user_id: string | null;
  display_name: string;
  title: string | null;
  summary: string;
  completed_at: string;
  updated_at: string;
}

interface RawOutboxRow {
  id: string;
  entity_type: string;
  entity_id: string;
  operation: string;
  payload: string;
  status: string;
  attempts: number;
  next_retry_at: string | null;
  last_error_code: string | null;
  created_at: string;
  updated_at: string;
}

interface RawGroupRow {
  id: string;
  name: string;
  status: string;
  created_by: string;
  leader_id: string;
  budget_note: string | null;
  settings: string;
  created_at: string;
  updated_at: string;
}

interface RawGroupMemberRow {
  id: string;
  group_id: string;
  user_id: string | null;
  vehicle_id: string | null;
  display_name: string;
  role: string;
  claim_status: string;
  is_copilot: number;
  marker_color: string;
  is_hidden_on_map: number;
  joined_at: string;
  updated_at: string;
  vehicle_model_name: string | null;
  avg_consumption_l_100km: number | null;
  tank_capacity_l: number | null;
  initial_fuel_pct: number | null;
}

function mapProfile(row: RawProfileRow): ProfileDTO {
  return ProfileDTOSchema.parse({
    id: row.id,
    display_name: row.display_name,
    is_anonymous: row.is_anonymous === 1,
    created_at: row.created_at,
    updated_at: row.updated_at,
  });
}

function mapVehicle(row: RawVehicleRow): VehicleProfileDTO {
  return VehicleProfileDTOSchema.parse({
    id: row.id,
    owner_id: row.owner_id,
    is_active: row.is_active === 1,
    source: row.source,
    model_name: row.model_name,
    fuel_type: row.fuel_type,
    tank_capacity_l: row.tank_capacity_l,
    avg_consumption_l_100km: row.avg_consumption_l_100km,
    initial_fuel_pct: row.initial_fuel_pct,
    updated_at: row.updated_at,
  });
}

function mapTripLog(row: RawTripLogRow): TripLogDTO {
  return TripLogDTOSchema.parse({
    id: row.id,
    group_id: row.group_id,
    user_id: row.user_id,
    display_name: row.display_name,
    title: row.title,
    summary: JSON.parse(row.summary) as Record<string, unknown>,
    completed_at: row.completed_at,
    updated_at: row.updated_at,
  });
}

function mapOutboxEvent(row: RawOutboxRow): OutboxEventDTO {
  return OutboxEventDTOSchema.parse({
    id: row.id,
    entity_type: row.entity_type,
    entity_id: row.entity_id,
    operation: row.operation,
    payload: JSON.parse(row.payload) as Record<string, unknown>,
    status: row.status,
    attempts: row.attempts,
    next_retry_at: row.next_retry_at,
    last_error_code: row.last_error_code,
    created_at: row.created_at,
    updated_at: row.updated_at,
  });
}

function mapGroup(row: RawGroupRow): GroupDTO {
  return GroupDTOSchema.parse({
    id: row.id,
    name: row.name,
    status: row.status,
    created_by: row.created_by,
    leader_id: row.leader_id,
    budget_note: row.budget_note,
    settings: JSON.parse(row.settings) as Record<string, unknown>,
    created_at: row.created_at,
    updated_at: row.updated_at,
  });
}

function mapGroupLobbyMember(row: RawGroupMemberRow): GroupLobbyMemberDTO {
  return GroupLobbyMemberDTOSchema.parse({
    id: row.id,
    group_id: row.group_id,
    user_id: row.user_id,
    vehicle_id: row.vehicle_id,
    display_name: row.display_name,
    role: row.role,
    claim_status: row.claim_status,
    is_copilot: row.is_copilot === 1,
    marker_color: row.marker_color,
    is_hidden_on_map: row.is_hidden_on_map === 1,
    joined_at: row.joined_at,
    updated_at: row.updated_at,
    vehicle_model_name: row.vehicle_model_name,
    avg_consumption_l_100km: row.avg_consumption_l_100km,
    tank_capacity_l: row.tank_capacity_l,
    initial_fuel_pct: row.initial_fuel_pct,
  });
}

export class LocalRepository {
  private readonly db: SqliteExecutor;
  private txQueue: Promise<void> = Promise.resolve();

  constructor(db: SqliteExecutor) {
    this.db = db;
  }

  /**
   * Serializes SQLite transactions on the single connection so concurrent calls
   * (e.g. `loadGroups` + `refreshLobby` + realtime events) cannot interleave
   * `BEGIN` / `COMMIT` / `ROLLBACK` in `expo-sqlite`'s `withTransactionAsync`.
   */
  private runInTransaction(task: () => Promise<void>): Promise<void> {
    const execute = () => this.db.withTransactionAsync(task);
    const next = this.txQueue.then(execute, execute);
    this.txQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async initialize(): Promise<void> {
    for (const statement of SQLITE_SCHEMA_STATEMENTS) {
      await this.db.execAsync(statement);
    }
  }

  // --- Profile cache ---

  async getProfile(id: string): Promise<ProfileDTO | null> {
    const row = await this.db.getFirstAsync<RawProfileRow>(
      "SELECT * FROM profiles_cache WHERE id = ?",
      [id],
    );
    return row ? mapProfile(row) : null;
  }

  async upsertProfile(profile: ProfileDTO): Promise<void> {
    const valid = ProfileDTOSchema.parse(profile);
    await this.db.runAsync(
      `INSERT INTO profiles_cache (id, display_name, is_anonymous, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         display_name = excluded.display_name,
         is_anonymous = excluded.is_anonymous,
         updated_at = excluded.updated_at`,
      [
        valid.id,
        valid.display_name,
        valid.is_anonymous ? 1 : 0,
        valid.created_at,
        valid.updated_at,
      ],
    );
  }

  // --- Vehicles ---

  async listVehicles(): Promise<VehicleProfileDTO[]> {
    const rows = await this.db.getAllAsync<RawVehicleRow>(
      "SELECT * FROM vehicles ORDER BY updated_at DESC",
    );
    return rows.map(mapVehicle);
  }

  async upsertVehicle(vehicle: VehicleProfileDTO): Promise<void> {
    const valid = VehicleProfileDTOSchema.parse(vehicle);
    await this.db.runAsync(
      `INSERT INTO vehicles (
        id, owner_id, is_active, source, model_name, fuel_type,
        tank_capacity_l, avg_consumption_l_100km, initial_fuel_pct, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        owner_id = excluded.owner_id,
        is_active = excluded.is_active,
        source = excluded.source,
        model_name = excluded.model_name,
        fuel_type = excluded.fuel_type,
        tank_capacity_l = excluded.tank_capacity_l,
        avg_consumption_l_100km = excluded.avg_consumption_l_100km,
        initial_fuel_pct = excluded.initial_fuel_pct,
        updated_at = excluded.updated_at`,
      [
        valid.id,
        valid.owner_id,
        valid.is_active ? 1 : 0,
        valid.source,
        valid.model_name,
        valid.fuel_type,
        valid.tank_capacity_l,
        valid.avg_consumption_l_100km,
        valid.initial_fuel_pct,
        valid.updated_at,
      ],
    );
  }

  async deleteVehicle(id: string): Promise<void> {
    await this.db.runAsync("DELETE FROM vehicles WHERE id = ?", [id]);
  }

  async replaceVehicles(vehicles: VehicleProfileDTO[]): Promise<void> {
    await this.runInTransaction(async () => {
      await this.db.runAsync("DELETE FROM vehicles");
      for (const vehicle of vehicles) {
        await this.upsertVehicle(vehicle);
      }
    });
  }

  // --- Trip logs ---

  async listTripLogs(): Promise<TripLogDTO[]> {
    const rows = await this.db.getAllAsync<RawTripLogRow>(
      "SELECT * FROM trip_logs ORDER BY completed_at DESC",
    );
    return rows.map(mapTripLog);
  }

  async upsertTripLog(log: TripLogDTO): Promise<void> {
    const valid = TripLogDTOSchema.parse(log);
    await this.db.runAsync(
      `INSERT INTO trip_logs (
        id, group_id, user_id, display_name, title, summary, completed_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        group_id = excluded.group_id,
        user_id = excluded.user_id,
        display_name = excluded.display_name,
        title = excluded.title,
        summary = excluded.summary,
        completed_at = excluded.completed_at,
        updated_at = excluded.updated_at`,
      [
        valid.id,
        valid.group_id,
        valid.user_id,
        valid.display_name,
        valid.title,
        JSON.stringify(valid.summary),
        valid.completed_at,
        valid.updated_at,
      ],
    );
  }

  async replaceTripLogs(logs: TripLogDTO[]): Promise<void> {
    await this.runInTransaction(async () => {
      await this.db.runAsync("DELETE FROM trip_logs");
      for (const log of logs) {
        await this.upsertTripLog(log);
      }
    });
  }

  // --- LocalOnly -> Anonymous backfill ---

  /**
   * Atomically assigns `uid` to all personal rows created offline in `LocalOnly`
   * mode (`owner_id IS NULL` / `user_id IS NULL`) without duplicating or overwriting.
   */
  async backfillOwnerId(uid: string): Promise<void> {
    await this.runInTransaction(async () => {
      await this.db.runAsync(
        "UPDATE vehicles SET owner_id = ? WHERE owner_id IS NULL",
        [uid],
      );
      await this.db.runAsync(
        "UPDATE trip_logs SET user_id = ? WHERE user_id IS NULL AND display_name != 'Usuario eliminado'",
        [uid],
      );
    });
  }

  async hasLocalDomainData(): Promise<boolean> {
    const vehicles = await this.listVehicles();
    if (vehicles.length > 0) {
      return true;
    }
    const tripLogs = await this.listTripLogs();
    return tripLogs.length > 0;
  }

  // --- Outbox queue ---

  async enqueueOutboxEvent(event: OutboxEventDTO): Promise<void> {
    const valid = OutboxEventDTOSchema.parse(event);
    await this.db.runAsync(
      `INSERT INTO outbox (
        id, entity_type, entity_id, operation, payload, status,
        attempts, next_retry_at, last_error_code, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        payload = excluded.payload,
        status = excluded.status,
        attempts = excluded.attempts,
        next_retry_at = excluded.next_retry_at,
        last_error_code = excluded.last_error_code,
        updated_at = excluded.updated_at`,
      [
        valid.id,
        valid.entity_type,
        valid.entity_id,
        valid.operation,
        JSON.stringify(valid.payload),
        valid.status,
        valid.attempts,
        valid.next_retry_at,
        valid.last_error_code,
        valid.created_at,
        valid.updated_at,
      ],
    );
  }

  async listOutboxEvents(): Promise<OutboxEventDTO[]> {
    const rows = await this.db.getAllAsync<RawOutboxRow>(
      "SELECT * FROM outbox ORDER BY created_at ASC, rowid ASC",
    );
    return rows.map(mapOutboxEvent);
  }

  async updateOutboxEvent(event: OutboxEventDTO): Promise<void> {
    await this.enqueueOutboxEvent(event);
  }

  async removeOutboxEvent(id: string): Promise<void> {
    await this.db.runAsync("DELETE FROM outbox WHERE id = ?", [id]);
  }

  async clearPersonalData(): Promise<void> {
    await this.runInTransaction(async () => {
      await this.db.runAsync("DELETE FROM outbox");
      await this.db.runAsync("DELETE FROM group_members_cache");
      await this.db.runAsync("DELETE FROM groups_cache");
      await this.db.runAsync("DELETE FROM trip_logs");
      await this.db.runAsync("DELETE FROM vehicles");
      await this.db.runAsync("DELETE FROM profiles_cache");
    });
  }

  // --- Groups & Lobby cache (FEAT-003) ---

  async listCachedGroups(): Promise<GroupDTO[]> {
    const rows = await this.db.getAllAsync<RawGroupRow>(
      "SELECT * FROM groups_cache ORDER BY updated_at DESC",
    );
    return rows.map(mapGroup);
  }

  async upsertCachedGroup(group: GroupDTO): Promise<void> {
    const valid = GroupDTOSchema.parse(group);
    await this.db.runAsync(
      `INSERT INTO groups_cache (
        id, name, status, created_by, leader_id, budget_note, settings, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        status = excluded.status,
        leader_id = excluded.leader_id,
        budget_note = excluded.budget_note,
        settings = excluded.settings,
        updated_at = excluded.updated_at`,
      [
        valid.id,
        valid.name,
        valid.status,
        valid.created_by,
        valid.leader_id,
        valid.budget_note,
        JSON.stringify(valid.settings),
        valid.created_at,
        valid.updated_at,
      ],
    );
  }

  async replaceCachedGroups(groups: GroupDTO[]): Promise<void> {
    await this.runInTransaction(async () => {
      await this.db.runAsync("DELETE FROM groups_cache");
      for (const group of groups) {
        await this.upsertCachedGroup(group);
      }
    });
  }

  async removeCachedGroup(groupId: string): Promise<void> {
    await this.runInTransaction(async () => {
      await this.db.runAsync("DELETE FROM group_members_cache WHERE group_id = ?", [groupId]);
      await this.db.runAsync("DELETE FROM groups_cache WHERE id = ?", [groupId]);
    });
  }

  async listCachedLobbyMembers(groupId: string): Promise<GroupLobbyMemberDTO[]> {
    const rows = await this.db.getAllAsync<RawGroupMemberRow>(
      "SELECT * FROM group_members_cache WHERE group_id = ? ORDER BY role DESC, joined_at ASC",
      [groupId],
    );
    return rows.map(mapGroupLobbyMember);
  }

  async upsertCachedLobbyMember(member: GroupLobbyMemberDTO): Promise<void> {
    const valid = GroupLobbyMemberDTOSchema.parse(member);
    await this.db.runAsync(
      `INSERT INTO group_members_cache (
        id, group_id, user_id, vehicle_id, display_name, role, claim_status,
        is_copilot, marker_color, is_hidden_on_map, joined_at, updated_at,
        vehicle_model_name, avg_consumption_l_100km, tank_capacity_l, initial_fuel_pct
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        user_id = excluded.user_id,
        vehicle_id = excluded.vehicle_id,
        display_name = excluded.display_name,
        role = excluded.role,
        claim_status = excluded.claim_status,
        is_copilot = excluded.is_copilot,
        marker_color = excluded.marker_color,
        is_hidden_on_map = excluded.is_hidden_on_map,
        updated_at = excluded.updated_at,
        vehicle_model_name = excluded.vehicle_model_name,
        avg_consumption_l_100km = excluded.avg_consumption_l_100km,
        tank_capacity_l = excluded.tank_capacity_l,
        initial_fuel_pct = excluded.initial_fuel_pct`,
      [
        valid.id,
        valid.group_id,
        valid.user_id,
        valid.vehicle_id,
        valid.display_name,
        valid.role,
        valid.claim_status,
        valid.is_copilot ? 1 : 0,
        valid.marker_color,
        valid.is_hidden_on_map ? 1 : 0,
        valid.joined_at,
        valid.updated_at,
        valid.vehicle_model_name,
        valid.avg_consumption_l_100km,
        valid.tank_capacity_l,
        valid.initial_fuel_pct,
      ],
    );
  }

  async replaceGroupSnapshot(group: GroupDTO, members: GroupLobbyMemberDTO[]): Promise<void> {
    await this.runInTransaction(async () => {
      await this.upsertCachedGroup(group);
      await this.db.runAsync("DELETE FROM group_members_cache WHERE group_id = ?", [group.id]);
      for (const member of members) {
        await this.upsertCachedLobbyMember(member);
      }
    });
  }

  async removeCachedMember(memberId: string): Promise<void> {
    await this.db.runAsync("DELETE FROM group_members_cache WHERE id = ?", [memberId]);
  }
}
