import { describe, expect, it, vi } from "vitest";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAuthService } from "../services/auth-service.ts";

vi.mock("react-native-mmkv", () => ({
  createMMKV: () => ({
    getString: () => undefined,
    getBoolean: () => undefined,
    set: () => undefined,
    remove: () => true,
  }),
}));

vi.mock("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));

const USER_ID = "22222222-2222-4222-8222-222222222222";
const VEHICLE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const LOG_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";

const VALID_PROFILE = {
  id: USER_ID,
  display_name: "Rider",
  is_anonymous: false,
  created_at: "2026-12-30T10:00:00.000Z",
  updated_at: "2026-12-30T12:00:00.000Z",
};

const VALID_VEHICLE = {
  id: VEHICLE_ID,
  owner_id: USER_ID,
  is_active: true,
  source: "catalog",
  model_name: "Yamaha MT-07",
  fuel_type: "gasolina_95",
  tank_capacity_l: 14,
  avg_consumption_l_100km: 4.2,
  initial_fuel_pct: 80,
  updated_at: "2026-12-30T12:00:00.000Z",
};

const VALID_TRIP_LOG = {
  id: LOG_ID,
  group_id: null,
  user_id: USER_ID,
  display_name: "Rider",
  title: "Ruta sierra",
  summary: {},
  completed_at: "2026-12-30T12:00:00.000Z",
  updated_at: "2026-12-30T12:00:00.000Z",
};

function makeFakeClient(results: {
  profile?: { data: unknown; error: { code?: string; message: string } | null };
  vehicles?: { data: unknown; error: { code?: string; message: string } | null };
  tripLogs?: { data: unknown; error: { code?: string; message: string } | null };
  setSessionError?: { code?: string; message: string } | null;
}) {
  return {
    auth: {
      setSession: vi.fn(async () => ({
        data: { session: null },
        error: results.setSessionError ?? null,
      })),
    },
    from: (table: string) => ({
      select: () => ({
        eq: () => {
          if (table === "profiles") {
            return {
              maybeSingle: async () =>
                results.profile ?? { data: VALID_PROFILE, error: null },
            };
          }
          if (table === "vehicles") {
            return Promise.resolve(
              results.vehicles ?? { data: [VALID_VEHICLE], error: null },
            );
          }
          return Promise.resolve(
            results.tripLogs ?? { data: [VALID_TRIP_LOG], error: null },
          );
        },
      }),
    }),
  } as unknown as SupabaseClient;
}

describe("createSupabaseAuthService.fetchRemoteSnapshot", () => {
  it("validates and returns valid profile, vehicles, and tripLogs", async () => {
    const client = makeFakeClient({});
    const service = createSupabaseAuthService({
      getClient: () => client,
      createEphemeralClient: () => client,
    });

    const session = {
      access_token: "synthetic-access",
      refresh_token: "synthetic-refresh",
    } as Session;
    const res = await service.fetchRemoteSnapshot(USER_ID, session);

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.profile?.id).toBe(USER_ID);
      expect(res.data.vehicles).toHaveLength(1);
      expect(res.data.tripLogs).toHaveLength(1);
    }
  });

  it("rejects malformed remote profile payload with VALIDATION_ERROR", async () => {
    const client = makeFakeClient({
      profile: { data: { id: "not-a-uuid" }, error: null },
    });
    const service = createSupabaseAuthService({ getClient: () => client });

    const res = await service.fetchRemoteSnapshot(USER_ID);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("rejects malformed remote vehicle payload with VALIDATION_ERROR", async () => {
    const client = makeFakeClient({
      vehicles: { data: [{ ...VALID_VEHICLE, tank_capacity_l: -5 }], error: null },
    });
    const service = createSupabaseAuthService({ getClient: () => client });

    const res = await service.fetchRemoteSnapshot(USER_ID);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("rejects malformed remote trip_log payload with VALIDATION_ERROR", async () => {
    const client = makeFakeClient({
      tripLogs: { data: [{ ...VALID_TRIP_LOG, completed_at: "invalid" }], error: null },
    });
    const service = createSupabaseAuthService({ getClient: () => client });

    const res = await service.fetchRemoteSnapshot(USER_ID);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe("VALIDATION_ERROR");
    }
  });
});
