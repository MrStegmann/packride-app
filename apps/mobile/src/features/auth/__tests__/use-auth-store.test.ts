import { describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import type {
  OutboxEventDTO,
  ProfileDTO,
  TripLogDTO,
  VehicleProfileDTO,
} from "@packride/shared-types";
import type { LocalRepository } from "../../sync/db/local-repository.ts";
import {
  INVALID_CREDENTIALS_MESSAGE,
  type AuthService,
} from "../services/auth-service.ts";
import { createAuthStore } from "../store/use-auth-store.ts";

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

const ANON_UID = "11111111-1111-4111-8111-111111111111";
const REG_UID = "22222222-2222-4222-8222-222222222222";
const VEHICLE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const REMOTE_VEHICLE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const LOG_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";

const SAMPLE_SESSION = {
  access_token: "synthetic-access",
  refresh_token: "synthetic-refresh",
  user: { id: REG_UID, email: "rider@example.test", is_anonymous: false },
} as unknown as Session;

function createMemoryRepo(initialVehicles: VehicleProfileDTO[] = []) {
  let vehicles = [...initialVehicles];
  let tripLogs: TripLogDTO[] = [];
  let profile: ProfileDTO | null = null;
  let outbox: OutboxEventDTO[] = [];

  const repo = {
    initialize: vi.fn(async () => undefined),
    getProfile: vi.fn(async () => profile),
    upsertProfile: vi.fn(async (p: ProfileDTO) => {
      profile = p;
    }),
    listVehicles: vi.fn(async () => [...vehicles]),
    replaceVehicles: vi.fn(async (v: VehicleProfileDTO[]) => {
      vehicles = [...v];
    }),
    listTripLogs: vi.fn(async () => [...tripLogs]),
    replaceTripLogs: vi.fn(async (l: TripLogDTO[]) => {
      tripLogs = [...l];
    }),
    backfillOwnerId: vi.fn(async (uid: string) => {
      vehicles = vehicles.map((v) =>
        v.owner_id === null ? { ...v, owner_id: uid } : v,
      );
      tripLogs = tripLogs.map((l) =>
        l.user_id === null ? { ...l, user_id: uid } : l,
      );
    }),
    enqueueOutboxEvent: vi.fn(async (evt: OutboxEventDTO) => {
      outbox.push(evt);
    }),
    clearPersonalData: vi.fn(async () => {
      vehicles = [];
      tripLogs = [];
      profile = null;
      outbox = [];
    }),
  } as unknown as LocalRepository;

  return {
    repo,
    getVehicles: () => vehicles,
    getOutbox: () => outbox,
    setTripLogs: (logs: TripLogDTO[]) => {
      tripLogs = logs;
    },
  };
}

function makeVehicle(id: string, ownerId: string | null): VehicleProfileDTO {
  return {
    id,
    owner_id: ownerId,
    is_active: true,
    source: "catalog",
    model_name: "Yamaha MT-07",
    fuel_type: "gasolina_95",
    tank_capacity_l: 14,
    avg_consumption_l_100km: 4.2,
    initial_fuel_pct: 80,
    updated_at: "2026-12-30T12:00:00.000Z",
  };
}

function makeAuthService(overrides: Partial<AuthService> = {}): AuthService {
  return {
    getCurrentSession: vi.fn(async () => null),
    bootstrapAnonymousSession: vi.fn(async () => ({
      ok: true as const,
      data: { userId: ANON_UID, email: null, isAnonymous: true, session: null },
    })),
    refreshOrRecoverExpiredAnonymous: vi.fn(async () => ({
      ok: true as const,
      data: {
        session: { userId: ANON_UID, email: null, isAnonymous: true, session: null },
        recoveredFromExpiry: false,
      },
    })),
    linkAccount: vi.fn(async (email: string) => ({
      ok: true as const,
      data: { userId: ANON_UID, email, isAnonymous: false, session: SAMPLE_SESSION },
    })),
    probeSignInWithPassword: vi.fn(async (email: string) => ({
      ok: true as const,
      data: { userId: REG_UID, email, isAnonymous: false, session: SAMPLE_SESSION },
    })),
    commitPendingSession: vi.fn(async () => ({
      ok: true as const,
      data: {
        userId: REG_UID,
        email: "rider@example.test",
        isAnonymous: false,
        session: SAMPLE_SESSION,
      },
    })),
    fetchRemoteSnapshot: vi.fn(async () => ({
      ok: true as const,
      data: {
        profile: null,
        vehicles: [makeVehicle(REMOTE_VEHICLE_ID, REG_UID)],
        tripLogs: [],
      },
    })),
    signOut: vi.fn(async () => ({ ok: true as const, data: undefined })),
    requestAccountDeletion: vi.fn(async () => ({
      ok: true as const,
      data: {
        deleted: true as const,
        already_deleted: false,
        anonymized_trip_logs: 1,
        completed_at: "2026-12-30T14:00:00.000Z",
      },
    })),
    ...overrides,
  };
}

describe("useAuthStore", () => {
  it("US1: boots directly into AnonReady when online without stored session", async () => {
    const { repo } = createMemoryRepo();
    const authService = makeAuthService();
    const store = createAuthStore({ authService, localRepo: repo });

    await store.getState().bootstrap();
    expect(store.getState().status).toBe("AnonReady");
    expect(store.getState().userId).toBe(ANON_UID);
    expect(store.getState().isAnonymous).toBe(true);
  });

  it("US1: boots into LocalOnly offline and backfills owner_id on reconnect", async () => {
    const { repo, getVehicles } = createMemoryRepo([makeVehicle(VEHICLE_ID, null)]);
    const authService = makeAuthService();
    const store = createAuthStore({ authService, localRepo: repo });

    store.setState({ isOnline: false });
    await store.getState().bootstrap();
    expect(store.getState().status).toBe("LocalOnly");
    expect(getVehicles()[0]?.owner_id).toBeNull();

    await store.getState().handleConnectivityChange(true);
    expect(store.getState().status).toBe("AnonReady");
    expect(store.getState().userId).toBe(ANON_UID);
    expect(getVehicles()[0]?.owner_id).toBe(ANON_UID);
  });

  it("US1: recovers silently from expired anonymous session preserving local data", async () => {
    const { repo, getVehicles } = createMemoryRepo([makeVehicle(VEHICLE_ID, ANON_UID)]);
    const authService = makeAuthService({
      getCurrentSession: vi.fn(async () => ({
        userId: ANON_UID,
        email: null,
        isAnonymous: true,
        session: null,
      })),
      refreshOrRecoverExpiredAnonymous: vi.fn(async () => ({
        ok: true as const,
        data: {
          session: { userId: REG_UID, email: null, isAnonymous: true, session: null },
          recoveredFromExpiry: true,
        },
      })),
    });

    const store = createAuthStore({ authService, localRepo: repo });
    await store.getState().bootstrap();

    expect(store.getState().status).toBe("AnonReady");
    expect(store.getState().expiredGroupNotice).toBe(true);
    expect(getVehicles()).toHaveLength(1);
    store.getState().dismissExpiredGroupNotice();
    expect(store.getState().expiredGroupNotice).toBe(false);
  });

  it("US2: links account preserving uid and enqueues initial backup", async () => {
    const { repo, getOutbox, setTripLogs } = createMemoryRepo([
      makeVehicle(VEHICLE_ID, ANON_UID),
    ]);
    setTripLogs([
      {
        id: LOG_ID,
        group_id: null,
        user_id: ANON_UID,
        display_name: "Rider",
        title: "Ruta",
        summary: {},
        completed_at: "2026-12-30T12:00:00.000Z",
        updated_at: "2026-12-30T12:00:00.000Z",
      },
    ]);
    const authService = makeAuthService();
    const store = createAuthStore({ authService, localRepo: repo });
    await store.getState().bootstrap();

    const ok = await store.getState().linkAccount("rider@example.test", "secret123");
    expect(ok).toBe(true);
    expect(store.getState().status).toBe("Registered");
    expect(store.getState().userId).toBe(ANON_UID);
    expect(store.getState().isAnonymous).toBe(false);
    expect(getOutbox()).toHaveLength(2);
  });

  it("US3: returns exact invalid credentials copy without mutating local data", async () => {
    const { repo, getVehicles } = createMemoryRepo([makeVehicle(VEHICLE_ID, ANON_UID)]);
    const authService = makeAuthService({
      probeSignInWithPassword: vi.fn(async () => ({
        ok: false as const,
        error: { code: "INVALID_CREDENTIALS", message: INVALID_CREDENTIALS_MESSAGE },
      })),
    });

    const store = createAuthStore({ authService, localRepo: repo });
    await store.getState().bootstrap();
    const ok = await store.getState().signIn("bad@example.test", "wrongpass");

    expect(ok).toBe(false);
    expect(store.getState().lastError).toBe(INVALID_CREDENTIALS_MESSAGE);
    expect(getVehicles()).toHaveLength(1);
  });

  it("US3: opens ConflictResolutionModal with local data and cancel leaves session & data untouched", async () => {
    const { repo, getVehicles } = createMemoryRepo([makeVehicle(VEHICLE_ID, ANON_UID)]);
    const authService = makeAuthService();
    const store = createAuthStore({ authService, localRepo: repo });
    await store.getState().bootstrap();

    const ok = await store.getState().signIn("rider@example.test", "secret123");
    expect(ok).toBe(true);
    expect(store.getState().status).toBe("ConflictResolutionModal");
    expect(authService.commitPendingSession).not.toHaveBeenCalled();

    await store.getState().resolveConflict("cancel");
    expect(store.getState().status).toBe("Anonymous");
    expect(store.getState().userId).toBe(ANON_UID);
    expect(getVehicles()[0]?.id).toBe(VEHICLE_ID);
    expect(authService.commitPendingSession).not.toHaveBeenCalled();
  });

  it("US3: signIn on empty device restores cloud backup directly", async () => {
    const { repo, getVehicles } = createMemoryRepo([]);
    const authService = makeAuthService();
    const store = createAuthStore({ authService, localRepo: repo });

    const ok = await store.getState().signIn("rider@example.test", "secret123");
    expect(ok).toBe(true);
    expect(store.getState().status).toBe("Registered");
    expect(getVehicles()[0]?.id).toBe(REMOTE_VEHICLE_ID);
  });

  it("US3: signOut clears local data and starts fresh anonymous session", async () => {
    const { repo, getVehicles } = createMemoryRepo([makeVehicle(VEHICLE_ID, REG_UID)]);
    const clearUserUiPrefs = vi.fn();
    const authService = makeAuthService();
    const store = createAuthStore({ authService, localRepo: repo, clearUserUiPrefs });
    store.setState({ status: "Registered", userId: REG_UID, isAnonymous: false });

    await store.getState().signOut();
    expect(authService.signOut).toHaveBeenCalled();
    expect(clearUserUiPrefs).toHaveBeenCalled();
    expect(getVehicles()).toHaveLength(0);
    expect(store.getState().status).toBe("AnonReady");
    expect(store.getState().isAnonymous).toBe(true);
  });

  it("US4: LocalOnly delete cleans local data without HTTP call", async () => {
    const { repo, getVehicles } = createMemoryRepo([makeVehicle(VEHICLE_ID, null)]);
    const clearUserUiPrefs = vi.fn();
    const authService = makeAuthService();
    const store = createAuthStore({ authService, localRepo: repo, clearUserUiPrefs });
    store.setState({ status: "LocalOnly", userId: null, isOnline: false });

    const ok = await store.getState().deleteAccount({ mode: "local_only" });
    expect(ok).toBe(true);
    expect(authService.requestAccountDeletion).not.toHaveBeenCalled();
    expect(clearUserUiPrefs).toHaveBeenCalled();
    expect(getVehicles()).toHaveLength(0);
  });

  it("US4: remote delete failure preserves session, local data, and reuses Idempotency-Key", async () => {
    const { repo, getVehicles } = createMemoryRepo([makeVehicle(VEHICLE_ID, ANON_UID)]);
    const requestAccountDeletion = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        error: { code: "NETWORK_ERROR", message: "Error de red" },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          deleted: true,
          already_deleted: false,
          anonymized_trip_logs: 0,
          completed_at: "2026-12-30T14:00:00.000Z",
        },
      });
    const authService = makeAuthService({ requestAccountDeletion });
    const store = createAuthStore({
      authService,
      localRepo: repo,
      generateId: () => "77777777-7777-4777-8777-777777777777",
    });
    await store.getState().bootstrap();

    const first = await store.getState().deleteAccount({ mode: "anonymous" });
    expect(first).toBe(false);
    expect(store.getState().userId).toBe(ANON_UID);
    expect(getVehicles()).toHaveLength(1);
    expect(store.getState().pendingDeleteIdempotencyKey).toBe(
      "77777777-7777-4777-8777-777777777777",
    );

    const second = await store.getState().deleteAccount({ mode: "anonymous" });
    expect(second).toBe(true);
    expect(requestAccountDeletion).toHaveBeenNthCalledWith(
      1,
      "77777777-7777-4777-8777-777777777777",
    );
    expect(requestAccountDeletion).toHaveBeenNthCalledWith(
      2,
      "77777777-7777-4777-8777-777777777777",
    );
    expect(getVehicles()).toHaveLength(0);
    expect(store.getState().pendingDeleteIdempotencyKey).toBeNull();
  });
});
