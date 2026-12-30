/**
 * SQLite schema for Local-First persistence (FEAT-002).
 *
 * Matches `data-model.md`:
 * - `vehicles.owner_id` is nullable locally so users can operate in `LocalOnly` offline mode.
 * - `trip_logs.user_id` is nullable locally and after RGPD anonymization.
 * - `outbox` stores pending remote mutations processed FIFO by `SyncEngine`.
 * - No JWTs, refresh tokens, or plaintext passwords are ever stored here.
 */
export const SQLITE_SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS profiles_cache (
    id TEXT PRIMARY KEY NOT NULL,
    display_name TEXT,
    is_anonymous INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS vehicles (
    id TEXT PRIMARY KEY NOT NULL,
    owner_id TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    source TEXT NOT NULL CHECK (source IN ('catalog', 'manual')),
    model_name TEXT NOT NULL,
    fuel_type TEXT NOT NULL CHECK (fuel_type IN ('gasolina_95', 'gasolina_98', 'diesel', 'electrico')),
    tank_capacity_l REAL NOT NULL CHECK (tank_capacity_l > 0),
    avg_consumption_l_100km REAL NOT NULL CHECK (avg_consumption_l_100km > 0),
    initial_fuel_pct REAL NOT NULL CHECK (initial_fuel_pct >= 0 AND initial_fuel_pct <= 100),
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS trip_logs (
    id TEXT PRIMARY KEY NOT NULL,
    group_id TEXT,
    user_id TEXT,
    display_name TEXT NOT NULL DEFAULT '',
    title TEXT,
    summary TEXT NOT NULL DEFAULT '{}',
    completed_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS outbox (
    id TEXT PRIMARY KEY NOT NULL,
    entity_type TEXT NOT NULL CHECK (entity_type IN ('profile', 'vehicle', 'trip_log')),
    entity_id TEXT NOT NULL,
    operation TEXT NOT NULL CHECK (operation IN ('upsert', 'delete')),
    payload TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'retrying', 'paused', 'failed')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0 AND attempts <= 5),
    next_retry_at TEXT,
    last_error_code TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,

  `CREATE INDEX IF NOT EXISTS outbox_status_created_idx ON outbox (status, created_at);`,
];
