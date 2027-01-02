import { describe, expect, it } from "vitest";
import { DEFAULT_GROUP_SETTINGS, type GroupDTO, type GroupLobbyMemberDTO } from "@packride/shared-types";
import { LocalRepository, type SqliteExecutor } from "../db/local-repository.ts";

function createFakeSqliteExecutor(): {
  executor: SqliteExecutor;
  getMaxConcurrentTx: () => number;
} {
  let activeTx = 0;
  let maxConcurrentTx = 0;
  let inTransaction = false;

  const execSql = async (sql: string) => {
    await Promise.resolve();
    if (sql === "BEGIN") {
      if (inTransaction) {
        throw new Error("cannot start a transaction within a transaction");
      }
      inTransaction = true;
    } else if (sql === "COMMIT") {
      if (!inTransaction) {
        throw new Error("cannot commit - no transaction is active");
      }
      inTransaction = false;
    } else if (sql === "ROLLBACK") {
      if (!inTransaction) {
        throw new Error("cannot rollback - no transaction is active");
      }
      inTransaction = false;
    }
  };

  const executor: SqliteExecutor = {
    execAsync: execSql,
    async runAsync() {
      await new Promise((resolve) => setTimeout(resolve, 5));
    },
    async getAllAsync<T>() {
      return [] as T[];
    },
    async getFirstAsync<T>() {
      return null as T | null;
    },
    async withTransactionAsync(task) {
      activeTx += 1;
      maxConcurrentTx = Math.max(maxConcurrentTx, activeTx);
      try {
        await execSql("BEGIN");
        await task();
        await execSql("COMMIT");
      } catch (e) {
        await execSql("ROLLBACK");
        throw e;
      } finally {
        activeTx -= 1;
      }
    },
  };

  return {
    executor,
    getMaxConcurrentTx: () => maxConcurrentTx,
  };
}

const SAMPLE_GROUP: GroupDTO = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Ruta Sierra",
  status: "planning",
  created_by: "22222222-2222-4222-8222-222222222222",
  leader_id: "22222222-2222-4222-8222-222222222222",
  budget_note: null,
  settings: {
    ...DEFAULT_GROUP_SETTINGS,
    default_poi_categories: [...DEFAULT_GROUP_SETTINGS.default_poi_categories],
  },
  created_at: "2026-12-31T10:00:00.000Z",
  updated_at: "2026-12-31T10:00:00.000Z",
};

const SAMPLE_MEMBER: GroupLobbyMemberDTO = {
  id: "33333333-3333-4333-8333-333333333333",
  group_id: SAMPLE_GROUP.id,
  user_id: SAMPLE_GROUP.leader_id,
  vehicle_id: null,
  display_name: "Piloto",
  role: "leader",
  claim_status: "claimed",
  is_copilot: false,
  marker_color: "#E53935",
  is_hidden_on_map: false,
  joined_at: "2026-12-31T10:00:00.000Z",
  updated_at: "2026-12-31T10:00:00.000Z",
  vehicle_model_name: null,
  avg_consumption_l_100km: null,
  tank_capacity_l: null,
  initial_fuel_pct: null,
};

describe("LocalRepository transaction serialization", () => {
  it("serializes concurrent replaceCachedGroups and replaceGroupSnapshot calls", async () => {
    const { executor, getMaxConcurrentTx } = createFakeSqliteExecutor();
    const repo = new LocalRepository(executor);

    await Promise.all([
      repo.replaceCachedGroups([SAMPLE_GROUP]),
      repo.replaceGroupSnapshot(SAMPLE_GROUP, [SAMPLE_MEMBER]),
      repo.replaceCachedGroups([SAMPLE_GROUP]),
    ]);

    expect(getMaxConcurrentTx()).toBe(1);
  });

  it("keeps the queue usable after a transaction fails", async () => {
    const { executor, getMaxConcurrentTx } = createFakeSqliteExecutor();
    const repo = new LocalRepository(executor);

    const invalidGroup = { ...SAMPLE_GROUP, id: "not-a-uuid" } as GroupDTO;

    await expect(repo.replaceCachedGroups([invalidGroup])).rejects.toThrow();
    await expect(
      repo.replaceGroupSnapshot(SAMPLE_GROUP, [SAMPLE_MEMBER]),
    ).resolves.toBeUndefined();

    expect(getMaxConcurrentTx()).toBe(1);
  });

  it("never interleaves standalone reads or writes with an active transaction", async () => {
    let inTransaction = false;
    let interleavedError: Error | null = null;

    const assertNoInterleave = (label: string) => {
      if (inTransaction && !interleavedError) {
        interleavedError = new Error(`database is locked during ${label}`);
      }
    };

    const executor: SqliteExecutor = {
      async execAsync(sql) {
        await Promise.resolve();
        if (sql === "BEGIN") inTransaction = true;
        if (sql === "COMMIT" || sql === "ROLLBACK") inTransaction = false;
      },
      async runAsync(sql) {
        if (!inTransaction && sql.includes("INSERT INTO group_members_cache")) {
          assertNoInterleave("upsertCachedLobbyMember");
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
      },
      async getAllAsync<T>(sql: string) {
        assertNoInterleave(`getAllAsync(${sql})`);
        return [] as T[];
      },
      async getFirstAsync<T>() {
        assertNoInterleave("getFirstAsync");
        return null as T | null;
      },
      async withTransactionAsync(task) {
        inTransaction = true;
        try {
          await task();
        } finally {
          inTransaction = false;
        }
      },
    };

    const repo = new LocalRepository(executor);
    await Promise.all([
      repo.replaceGroupSnapshot(SAMPLE_GROUP, [SAMPLE_MEMBER]),
      repo.listCachedLobbyMembers(SAMPLE_GROUP.id),
      repo.upsertCachedLobbyMember(SAMPLE_MEMBER),
      repo.listCachedGroups(),
    ]);

    expect(interleavedError).toBeNull();
  });

  it("diffs replaceCachedGroups without deleting or reinserting unchanged rows", async () => {
    const rows = new Map<string, string>([
      [SAMPLE_GROUP.id, SAMPLE_GROUP.updated_at],
      ["99999999-9999-4999-8999-999999999999", "2026-12-30T10:00:00.000Z"],
    ]);
    const statements: string[] = [];

    const executor: SqliteExecutor = {
      async execAsync() {},
      async runAsync(sql, params) {
        statements.push(sql.trim().split(/\s+/).slice(0, 3).join(" "));
        if (sql.includes("DELETE FROM groups_cache WHERE id = ?")) {
          rows.delete(String(params?.[0]));
        } else if (sql.includes("INSERT INTO groups_cache")) {
          rows.set(String(params?.[0]), String(params?.[8]));
        }
      },
      async getAllAsync<T>(sql: string) {
        if (sql.includes("SELECT id, updated_at FROM groups_cache")) {
          return Array.from(rows.entries()).map(([id, updated_at]) => ({
            id,
            updated_at,
          })) as T[];
        }
        return [] as T[];
      },
      async getFirstAsync<T>() {
        return null as T | null;
      },
      async withTransactionAsync(task) {
        await task();
      },
    };

    const repo = new LocalRepository(executor);
    // Same group with same updated_at, stale group absent -> only stale row deleted, no INSERT.
    await repo.replaceCachedGroups([SAMPLE_GROUP]);
    expect(statements).toEqual(["DELETE FROM groups_cache"]);
    expect(rows.has(SAMPLE_GROUP.id)).toBe(true);
    expect(rows.has("99999999-9999-4999-8999-999999999999")).toBe(false);

    // Repeating with identical state performs zero writes.
    statements.length = 0;
    await repo.replaceCachedGroups([SAMPLE_GROUP]);
    expect(statements).toEqual([]);

    // Updating updated_at performs a single upsert.
    const updatedGroup: GroupDTO = {
      ...SAMPLE_GROUP,
      updated_at: "2027-01-01T10:00:00.000Z",
    };
    await repo.replaceCachedGroups([updatedGroup]);
    expect(statements).toEqual(["INSERT INTO groups_cache"]);
  });
});
