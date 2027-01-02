import {
  RefuelLogLocalSchema,
  type RefuelLogLocal,
} from "@packride/shared-types";

/**
 * Minimal async SQLite executor compatible with `expo-sqlite` and unit-test fakes.
 */
export interface RefuelSqlExecutor {
  runAsync(sql: string, params?: unknown[]): Promise<unknown>;
  getAllAsync<T>(sql: string, params?: unknown[]): Promise<T[]>;
}

interface RefuelLogRow {
  id: string;
  vehicle_id: string | null;
  group_id: string | null;
  is_full_tank: number;
  liters: number | null;
  total_price_eur: number | null;
  station_poi_id: string | null;
  station_name: string | null;
  created_at: string;
}

/**
 * Parses a decimal input accepting both comma (`,`) and dot (`.`).
 */
export function parseDecimalInput(raw: string): number | null {
  const normalized = raw.trim().replace(",", ".");
  if (!normalized) {
    return null;
  }
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

function rowToDto(row: RefuelLogRow): RefuelLogLocal {
  return RefuelLogLocalSchema.parse({
    id: row.id,
    vehicle_id: row.vehicle_id,
    group_id: row.group_id,
    is_full_tank: row.is_full_tank === 1,
    liters: row.liters,
    total_price_eur: row.total_price_eur,
    station_poi_id: row.station_poi_id,
    station_name: row.station_name,
    created_at: row.created_at,
  });
}

/**
 * Local-first SQLite repository for `refuel_logs` (`CONST-ARCH-003`).
 */
export function createRefuelRepository(db: RefuelSqlExecutor) {
  return {
    async save(entry: RefuelLogLocal): Promise<RefuelLogLocal> {
      const validated = RefuelLogLocalSchema.parse(entry);
      await db.runAsync(
        `INSERT INTO refuel_logs (
          id, vehicle_id, group_id, is_full_tank, liters,
          total_price_eur, station_poi_id, station_name, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          vehicle_id = excluded.vehicle_id,
          group_id = excluded.group_id,
          is_full_tank = excluded.is_full_tank,
          liters = excluded.liters,
          total_price_eur = excluded.total_price_eur,
          station_poi_id = excluded.station_poi_id,
          station_name = excluded.station_name,
          created_at = excluded.created_at`,
        [
          validated.id,
          validated.vehicle_id,
          validated.group_id,
          validated.is_full_tank ? 1 : 0,
          validated.liters,
          validated.total_price_eur,
          validated.station_poi_id,
          validated.station_name,
          validated.created_at,
        ],
      );
      return validated;
    },

    async listAll(): Promise<RefuelLogLocal[]> {
      const rows = await db.getAllAsync<RefuelLogRow>(
        `SELECT id, vehicle_id, group_id, is_full_tank, liters,
                total_price_eur, station_poi_id, station_name, created_at
         FROM refuel_logs
         ORDER BY created_at DESC`,
      );
      return rows.map(rowToDto);
    },

    async listByGroup(groupId: string): Promise<RefuelLogLocal[]> {
      const rows = await db.getAllAsync<RefuelLogRow>(
        `SELECT id, vehicle_id, group_id, is_full_tank, liters,
                total_price_eur, station_poi_id, station_name, created_at
         FROM refuel_logs
         WHERE group_id = ?
         ORDER BY created_at DESC`,
        [groupId],
      );
      return rows.map(rowToDto);
    },
  };
}

export type RefuelRepository = ReturnType<typeof createRefuelRepository>;
