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
  DUPLICATE_EMAIL_MESSAGE,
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

  it("US3: signIn passes ephemeral session to fetchRemoteSnapshot and surfaces failure without falling back", async () => {
    const { repo, getVehicles } = createMemoryRepo([makeVehicle(VEHICLE_ID, ANON_UID)]);
    const fetchRemoteSnapshot = vi.fn(async () => ({
      ok: false as const,
      error: { code: "PGRST301", message: "No se pudo leer el respaldo remoto." },
    }));
    const authService = makeAuthService({ fetchRemoteSnapshot });
    const store = createAuthStore({ authService, localRepo: repo });
    await store.getState().bootstrap();

    const ok = await store.getState().signIn("rider@example.test", "secret123");
    expect(ok).toBe(false);
    expect(fetchRemoteSnapshot).toHaveBeenCalledWith(REG_UID, SAMPLE_SESSION);
    expect(store.getState().status).toBe("AnonReady");
    expect(store.getState().lastError).toBe("No se pudo leer el respaldo remoto.");
    expect(getVehicles()).toHaveLength(1);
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

  it("US2: linkAccount duplicate-email error preserves anonymous status and surfaces inline message", async () => {
    const { repo, getOutbox } = createMemoryRepo([makeVehicle(VEHICLE_ID, ANON_UID)]);
    const authService = makeAuthService({
      linkAccount: vi.fn(async () => ({
        ok: false as const,
        error: { code: "EMAIL_EXISTS", message: DUPLICATE_EMAIL_MESSAGE, status: 422 },
      })),
    });
    const store = createAuthStore({ authService, localRepo: repo });
    await store.getState().bootstrap();

    const ok = await store.getState().linkAccount("dup@example.test", "secret123");
    expect(ok).toBe(false);
    expect(store.getState().status).toBe("AnonReady");
    expect(store.getState().isAnonymous).toBe(true);
    expect(store.getState().lastError).toBe(DUPLICATE_EMAIL_MESSAGE);
    expect(getOutbox()).toHaveLength(0);
  });

  it("US3: resolveConflict restore_cloud replaces local data with remote snapshot", async () => {
    const { repo, getVehicles, getOutbox } = createMemoryRepo([
      makeVehicle(VEHICLE_ID, ANON_UID),
    ]);
    const authService = makeAuthService();
    const onResumeSync = vi.fn(async () => undefined);
    const store = createAuthStore({ authService, localRepo: repo, onResumeSync });
    await store.getState().bootstrap();
    await store.getState().signIn("rider@example.test", "secret123");

    const ok = await store.getState().resolveConflict("restore_cloud");
    expect(ok).toBe(true);
    expect(store.getState().status).toBe("Registered");
    expect(store.getState().userId).toBe(REG_UID);
    expect(store.getState().isAnonymous).toBe(false);
    expect(getVehicles()).toHaveLength(1);
    expect(getVehicles()[0]?.id).toBe(REMOTE_VEHICLE_ID);
    expect(getOutbox()).toHaveLength(0);
    expect(onResumeSync).toHaveBeenCalledTimes(1);
  });

  it("US3: resolveConflict merge preserves distinct vehicles and enqueues local-only upserts", async () => {
    const localVehicle: VehicleProfileDTO = {
      ...makeVehicle(VEHICLE_ID, ANON_UID),
      updated_at: "2026-12-30T11:00:00.000Z",
    };
    const { repo, getVehicles, getOutbox } = createMemoryRepo([localVehicle]);
    const authService = makeAuthService();
    const onResumeSync = vi.fn(async () => undefined);
    const store = createAuthStore({ authService, localRepo: repo, onResumeSync });
    await store.getState().bootstrap();
    await store.getState().signIn("rider@example.test", "secret123");

    const ok = await store.getState().resolveConflict("merge");
    expect(ok).toBe(true);
    expect(store.getState().status).toBe("Registered");
    expect(getVehicles()).toHaveLength(2);
    expect(getOutbox().length).toBeGreaterThan(0);
    expect(onResumeSync).toHaveBeenCalledTimes(1);
  });

  it("US3: resolveConflict keep_local keeps local vehicles and enqueues delete for remote-only rows", async () => {
    const { repo, getVehicles, getOutbox } = createMemoryRepo([
      makeVehicle(VEHICLE_ID, ANON_UID),
    ]);
    const authService = makeAuthService();
    const onResumeSync = vi.fn(async () => undefined);
    const store = createAuthStore({ authService, localRepo: repo, onResumeSync });
    await store.getState().bootstrap();
    await store.getState().signIn("rider@example.test", "secret123");

    const ok = await store.getState().resolveConflict("keep_local");
    expect(ok).toBe(true);
    expect(store.getState().status).toBe("Registered");
    expect(getVehicles()).toHaveLength(1);
    expect(getVehicles()[0]?.id).toBe(VEHICLE_ID);
    expect(getOutbox().some((e) => e.operation === "delete" && e.entity_id === REMOTE_VEHICLE_ID)).toBe(true);
    expect(getOutbox().some((e) => e.operation === "upsert" && e.entity_id === VEHICLE_ID)).toBe(true);
    expect(onResumeSync).toHaveBeenCalledTimes(1);
  });

  it("US3: resolveConflict returns false when there is no conflict snapshot or pending session", async () => {
    const { repo } = createMemoryRepo();
    const authService = makeAuthService();
    const store = createAuthStore({ authService, localRepo: repo });

    expect(await store.getState().resolveConflict("merge")).toBe(false);

    store.setState({
      status: "ConflictResolutionModal",
      conflictSnapshot: {
        local: { vehicles: [makeVehicle(VEHICLE_ID, ANON_UID)], tripLogs: [] },
        remote: { vehicles: [makeVehicle(REMOTE_VEHICLE_ID, REG_UID)], tripLogs: [] },
      },
      pendingSession: null,
    });
    expect(await store.getState().resolveConflict("restore_cloud")).toBe(false);
    expect(store.getState().lastError).toBe("No hay sesión pendiente para confirmar.");
  });

  it("US3: resolveConflict surfaces error when commitPendingSession fails", async () => {
    const { repo } = createMemoryRepo([makeVehicle(VEHICLE_ID, ANON_UID)]);
    const authService = makeAuthService({
      commitPendingSession: vi.fn(async () => ({
        ok: false as const,
        error: { code: "SESSION_COMMIT_FAILED", message: "No se pudo guardar la sesión." },
      })),
    });
    const store = createAuthStore({ authService, localRepo: repo });
    await store.getState().bootstrap();
    await store.getState().signIn("rider@example.test", "secret123");

    const ok = await store.getState().resolveConflict("restore_cloud");
    expect(ok).toBe(false);
    expect(store.getState().lastError).toBe("No se pudo guardar la sesión.");
  });

  it("US3: signOut offline falls back to LocalOnly and clears personal data", async () => {
    const { repo, getVehicles } = createMemoryRepo([makeVehicle(VEHICLE_ID, REG_UID)]);
    const clearUserUiPrefs = vi.fn();
    const authService = makeAuthService();
    const store = createAuthStore({ authService, localRepo: repo, clearUserUiPrefs });
    store.setState({
      status: "Registered",
      userId: REG_UID,
      email: "rider@example.test",
      isAnonymous: false,
      isOnline: false,
    });

    await store.getState().signOut();
    expect(authService.signOut).toHaveBeenCalled();
    expect(authService.bootstrapAnonymousSession).not.toHaveBeenCalled();
    expect(clearUserUiPrefs).toHaveBeenCalled();
    expect(getVehicles()).toHaveLength(0);
    expect(store.getState().status).toBe("LocalOnly");
    expect(store.getState().userId).toBeNull();
    expect(store.getState().isAnonymous).toBe(true);
  });

  it("US4: deleteAccount keyword mode rejects invalid keyword and accepts ELIMINAR", async () => {
    const { repo, getVehicles } = createMemoryRepo([makeVehicle(VEHICLE_ID, REG_UID)]);
    const authService = makeAuthService();
    const store = createAuthStore({ authService, localRepo: repo });
    store.setState({
      status: "Registered",
      userId: REG_UID,
      email: "rider@example.test",
      isAnonymous: false,
      isOnline: true,
    });

    const rejected = await store.getState().deleteAccount({
      mode: "keyword",
      keyword: "BORRAR",
    });
    expect(rejected).toBe(false);
    expect(store.getState().lastError).toBe(
      'Escribe exactamente "ELIMINAR" para confirmar.',
    );
    expect(authService.requestAccountDeletion).not.toHaveBeenCalled();
    expect(getVehicles()).toHaveLength(1);

    const accepted = await store.getState().deleteAccount({
      mode: "keyword",
      keyword: " ELIMINAR ",
    });
    expect(accepted).toBe(true);
    expect(authService.requestAccountDeletion).toHaveBeenCalledTimes(1);
    expect(getVehicles()).toHaveLength(0);
    expect(store.getState().status).toBe("AnonReady");
  });

  it("US4: deleteAccount password mode validates input, rejects wrong password, and deletes on match", async () => {
    const { repo, getVehicles } = createMemoryRepo([makeVehicle(VEHICLE_ID, REG_UID)]);
    const probeSignInWithPassword = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false as const,
        error: { code: "INVALID_CREDENTIALS", message: INVALID_CREDENTIALS_MESSAGE },
      })
      .mockResolvedValueOnce({
        ok: true as const,
        data: {
          userId: REG_UID,
          email: "rider@example.test",
          isAnonymous: false,
          session: SAMPLE_SESSION,
        },
      });
    const authService = makeAuthService({ probeSignInWithPassword });
    const store = createAuthStore({ authService, localRepo: repo });
    store.setState({
      status: "Registered",
      userId: REG_UID,
      email: "rider@example.test",
      isAnonymous: false,
      isOnline: true,
    });

    const missing = await store.getState().deleteAccount({ mode: "password" });
    expect(missing).toBe(false);
    expect(store.getState().lastError).toBe(
      "Introduce tu contraseña para confirmar la eliminación.",
    );

    const wrong = await store.getState().deleteAccount({
      mode: "password",
      password: "wrong",
    });
    expect(wrong).toBe(false);
    expect(store.getState().lastError).toBe(INVALID_CREDENTIALS_MESSAGE);
    expect(authService.requestAccountDeletion).not.toHaveBeenCalled();
    expect(getVehicles()).toHaveLength(1);

    const ok = await store.getState().deleteAccount({
      mode: "password",
      password: "correct-password",
    });
    expect(ok).toBe(true);
    expect(authService.requestAccountDeletion).toHaveBeenCalledTimes(1);
    expect(getVehicles()).toHaveLength(0);
    expect(store.getState().status).toBe("AnonReady");
  });

  it("utility actions: cancelPendingDelete, setSyncStatus, and clearError update store cleanly", () => {
    const { repo } = createMemoryRepo();
    const authService = makeAuthService();
    const store = createAuthStore({ authService, localRepo: repo });

    store.setState({
      pendingDeleteIdempotencyKey: "77777777-7777-4777-8777-777777777777",
      lastError: "Some error",
    });
    store.getState().cancelPendingDelete();
    expect(store.getState().pendingDeleteIdempotencyKey).toBeNull();
    expect(store.getState().lastError).toBeNull();

    store.getState().setSyncStatus("Sync warning", true);
    expect(store.getState().lastSyncWarning).toBe("Sync warning");
    expect(store.getState().isSyncPaused).toBe(true);

    store.setState({ lastError: "Another error" });
    store.getState().clearError();
    expect(store.getState().lastError).toBeNull();
  });

  it("US1: bootstrap falls back to LocalOnly when online anonymous bootstrap fails", async () => {
    const { repo } = createMemoryRepo();
    const authService = makeAuthService({
      bootstrapAnonymousSession: vi.fn(async () => ({
        ok: false as const,
        error: { code: "SESSION_UNAVAILABLE", message: "Service unavailable" },
      })),
    });
    const store = createAuthStore({ authService, localRepo: repo });

    await store.getState().bootstrap();
    expect(store.getState().status).toBe("LocalOnly");
    expect(store.getState().userId).toBeNull();
  });

  it("US1: bootstrap offline with existing registered session skips network refresh", async () => {
    const { repo } = createMemoryRepo();
    const authService = makeAuthService({
      getCurrentSession: vi.fn(async () => ({
        userId: REG_UID,
        email: "rider@example.test",
        isAnonymous: false,
        session: SAMPLE_SESSION,
      })),
    });
    const store = createAuthStore({ authService, localRepo: repo });
    store.setState({ isOnline: false });

    await store.getState().bootstrap();
    expect(store.getState().status).toBe("Registered");
    expect(store.getState().userId).toBe(REG_UID);
    expect(authService.refreshOrRecoverExpiredAnonymous).not.toHaveBeenCalled();
  });

  it("US2: handleConnectivityChange resumes sync when Registered or paused and ignores going offline", async () => {
    const { repo } = createMemoryRepo();
    const authService = makeAuthService();
    const onResumeSync = vi.fn(async () => undefined);
    const store = createAuthStore({ authService, localRepo: repo, onResumeSync });
    store.setState({ status: "Registered", userId: REG_UID, isAnonymous: false });

    await store.getState().handleConnectivityChange(false);
    expect(store.getState().isOnline).toBe(false);
    expect(onResumeSync).not.toHaveBeenCalled();

    await store.getState().handleConnectivityChange(true);
    expect(store.getState().isOnline).toBe(true);
    expect(onResumeSync).toHaveBeenCalledTimes(1);
  });

  it("does not race handleConnectivityChange(true) with an in-flight bootstrap", async () => {
    const { repo } = createMemoryRepo();
    let releaseInit!: () => void;
    vi.mocked(repo.initialize).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseInit = resolve;
        }),
    );

    const authService = makeAuthService({
      getCurrentSession: vi.fn(async () => ({
        userId: REG_UID,
        email: "rider@example.test",
        isAnonymous: false,
        session: SAMPLE_SESSION,
      })),
    });
    const store = createAuthStore({ authService, localRepo: repo });

    const bootstrapPromise = store.getState().bootstrap();
    await store.getState().handleConnectivityChange(true);
    expect(authService.bootstrapAnonymousSession).not.toHaveBeenCalled();

    releaseInit();
    await bootstrapPromise;
    expect(store.getState().status).toBe("Registered");
    expect(store.getState().userId).toBe(REG_UID);
    expect(authService.bootstrapAnonymousSession).not.toHaveBeenCalled();
  });

  it("still resolves userId in bootstrap when localRepo.initialize or backfillOwnerId throws", async () => {
    const { repo } = createMemoryRepo();
    vi.mocked(repo.initialize).mockRejectedValueOnce(new Error("sqlite init locked"));
    vi.mocked(repo.backfillOwnerId).mockRejectedValueOnce(new Error("sqlite tx locked"));

    const authService = makeAuthService({
      getCurrentSession: vi.fn(async () => ({
        userId: ANON_UID,
        email: null,
        isAnonymous: true,
        session: null,
      })),
    });
    const store = createAuthStore({ authService, localRepo: repo });

    await store.getState().bootstrap();
    expect(store.getState().status).toBe("AnonReady");
    expect(store.getState().userId).toBe(ANON_UID);
  });

  it("US4: deleteAccount transitions to LocalOnly when offline right after remote 200 OK", async () => {
    const { repo, getVehicles } = createMemoryRepo([makeVehicle(VEHICLE_ID, ANON_UID)]);
    const authService = makeAuthService({
      requestAccountDeletion: vi.fn(async () => {
        store.setState({ isOnline: false });
        return {
          ok: true as const,
          data: {
            deleted: true as const,
            already_deleted: false,
            anonymized_trip_logs: 0,
            completed_at: "2026-12-30T14:00:00.000Z",
          },
        };
      }),
    });
    const store = createAuthStore({ authService, localRepo: repo });
    await store.getState().bootstrap();

    const ok = await store.getState().deleteAccount({ mode: "anonymous" });
    expect(ok).toBe(true);
    expect(getVehicles()).toHaveLength(0);
    expect(store.getState().status).toBe("LocalOnly");
    expect(authService.bootstrapAnonymousSession).toHaveBeenCalledTimes(1);
  });
});
