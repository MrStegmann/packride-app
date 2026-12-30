import type { Session } from "@supabase/supabase-js";
import { create } from "zustand";
import type {
  AuthState,
  TripLogDTO,
  VehicleProfileDTO,
} from "@packride/shared-types";
import { uiPrefs } from "../../../shared/mmkv-prefs.ts";
import { safeLogger } from "../../../shared/safe-logger.ts";
import type { LocalRepository } from "../../sync/db/local-repository.ts";
import {
  resolveLoginConflict,
  type ConflictChoice,
  type DomainSnapshot,
} from "../services/conflict-resolver.ts";
import {
  INVALID_CREDENTIALS_MESSAGE,
  type AuthService,
} from "../services/auth-service.ts";

export interface ConflictSnapshot {
  local: DomainSnapshot;
  remote: DomainSnapshot;
}

export interface DeleteAccountConfirmation {
  mode: "anonymous" | "local_only" | "password" | "keyword";
  password?: string;
  keyword?: string;
}

export interface AuthStoreState {
  status: AuthState;
  userId: string | null;
  email: string | null;
  isAnonymous: boolean;
  isOnline: boolean;
  conflictSnapshot: ConflictSnapshot | null;
  pendingSession: Session | null;
  pendingDeleteIdempotencyKey: string | null;
  lastError: string | null;
  lastSyncWarning: string | null;
  isSyncPaused: boolean;
  expiredGroupNotice: boolean;

  bootstrap: () => Promise<void>;
  handleConnectivityChange: (isOnline: boolean) => Promise<void>;
  linkAccount: (email: string, password: string) => Promise<boolean>;
  signIn: (email: string, password: string) => Promise<boolean>;
  resolveConflict: (choice: ConflictChoice) => Promise<boolean>;
  signOut: () => Promise<void>;
  deleteAccount: (confirmation: DeleteAccountConfirmation) => Promise<boolean>;
  cancelPendingDelete: () => void;
  setSyncStatus: (warning: string | null, paused: boolean) => void;
  clearError: () => void;
  dismissExpiredGroupNotice: () => void;
}

export interface AuthStoreDeps {
  authService: AuthService;
  localRepo: LocalRepository;
  clearUserUiPrefs?: () => void;
  onEnqueueInitialBackup?: (userId: string) => Promise<void>;
  onEnqueueOutboxEvents?: (
    events: ReturnType<typeof resolveLoginConflict>["outboxEvents"],
  ) => Promise<void>;
  onResumeSync?: () => Promise<void>;
  generateId?: () => string;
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

function normalizeIsoNow(): string {
  return new Date().toISOString();
}

export function createAuthStore(deps: AuthStoreDeps) {
  const clearUserPrefs = deps.clearUserUiPrefs ?? (() => uiPrefs.clearUserUiPrefs());
  const generateId = deps.generateId ?? defaultGenerateId;
  let inFlightBootstrap: Promise<void> | null = null;

  return create<AuthStoreState>((set, get) => ({
    status: "Init",
    userId: null,
    email: null,
    isAnonymous: true,
    isOnline: true,
    conflictSnapshot: null,
    pendingSession: null,
    pendingDeleteIdempotencyKey: null,
    lastError: null,
    lastSyncWarning: null,
    isSyncPaused: false,
    expiredGroupNotice: false,

    async bootstrap() {
      if (inFlightBootstrap) {
        return inFlightBootstrap;
      }

      inFlightBootstrap = (async () => {
        try {
          await deps.localRepo.initialize();
        } catch (err) {
          safeLogger.warn("bootstrap_local_repo_init_failed", {
            message: err instanceof Error ? err.message : "UNKNOWN_ERROR",
          });
        }
        let existing: Awaited<ReturnType<AuthService["getCurrentSession"]>> = null;
        try {
          existing = await deps.authService.getCurrentSession();
        } catch {
          set({
            status: "LocalOnly",
            userId: null,
            email: null,
            isAnonymous: true,
            lastError: null,
          });
          return;
        }

        if (existing) {
          if (!get().isOnline) {
            set({
              status: existing.isAnonymous ? "Anonymous" : "Registered",
              userId: existing.userId,
              email: existing.email,
              isAnonymous: existing.isAnonymous,
              lastError: null,
            });
            return;
          }

          if (existing.isAnonymous) {
            const recovered = await deps.authService.refreshOrRecoverExpiredAnonymous();
            if (recovered.ok) {
              const { session, recoveredFromExpiry } = recovered.data;
              try {
                await deps.localRepo.backfillOwnerId(session.userId);
              } catch (err) {
                safeLogger.warn("bootstrap_backfill_failed", {
                  message: err instanceof Error ? err.message : "UNKNOWN_ERROR",
                });
              }
              set({
                status: "AnonReady",
                userId: session.userId,
                email: null,
                isAnonymous: true,
                expiredGroupNotice: recoveredFromExpiry,
                lastError: null,
              });
              await deps.onResumeSync?.();
              return;
            }
          }

          set({
            status: existing.isAnonymous ? "Anonymous" : "Registered",
            userId: existing.userId,
            email: existing.email,
            isAnonymous: existing.isAnonymous,
            lastError: null,
          });
          await deps.onResumeSync?.();
          return;
        }

        // First run without stored session.
        if (!get().isOnline) {
          set({
            status: "LocalOnly",
            userId: null,
            email: null,
            isAnonymous: true,
            lastError: null,
          });
          return;
        }

        const anon = await deps.authService.bootstrapAnonymousSession();
        if (!anon.ok) {
          set({
            status: "LocalOnly",
            userId: null,
            email: null,
            isAnonymous: true,
            lastError: null,
          });
          return;
        }

        try {
          await deps.localRepo.backfillOwnerId(anon.data.userId);
        } catch (err) {
          safeLogger.warn("bootstrap_backfill_failed", {
            message: err instanceof Error ? err.message : "UNKNOWN_ERROR",
          });
        }
        set({
          status: "AnonReady",
          userId: anon.data.userId,
          email: null,
          isAnonymous: true,
          lastError: null,
        });
      })().finally(() => {
        inFlightBootstrap = null;
      });

      return inFlightBootstrap;
    },

    async handleConnectivityChange(isOnline: boolean) {
      set({ isOnline });
      if (!isOnline) {
        return;
      }

      // Do not race with initial bootstrap() when NetInfo fires on mount.
      if (inFlightBootstrap) {
        return;
      }

      const current = get();
      if (current.status === "Init") {
        return;
      }

      if (current.status === "LocalOnly" || !current.userId) {
        const anon = await deps.authService.bootstrapAnonymousSession();
        if (anon.ok) {
          await deps.localRepo.backfillOwnerId(anon.data.userId);
          set({
            status: "AnonReady",
            userId: anon.data.userId,
            email: null,
            isAnonymous: true,
            lastError: null,
          });
        }
        return;
      }

      if (current.isSyncPaused || current.status === "Registered") {
        await deps.onResumeSync?.();
      }
    },

    async linkAccount(email: string, password: string): Promise<boolean> {
      const current = get();
      const previousStatus = current.status;
      set({ status: "Linking", lastError: null });

      const result = await deps.authService.linkAccount(email, password);
      if (!result.ok) {
        set({ status: previousStatus, lastError: result.error.message });
        return false;
      }

      const now = normalizeIsoNow();
      await deps.localRepo.upsertProfile({
        id: result.data.userId,
        display_name: null,
        is_anonymous: false,
        created_at: now,
        updated_at: now,
      });

      if (deps.onEnqueueInitialBackup) {
        await deps.onEnqueueInitialBackup(result.data.userId);
      } else {
        const vehicles = await deps.localRepo.listVehicles();
        const tripLogs = await deps.localRepo.listTripLogs();
        for (const v of vehicles) {
          await deps.localRepo.enqueueOutboxEvent({
            id: generateId(),
            entity_type: "vehicle",
            entity_id: v.id,
            operation: "upsert",
            payload: { ...v, owner_id: result.data.userId },
            status: "pending",
            attempts: 0,
            next_retry_at: null,
            last_error_code: null,
            created_at: now,
            updated_at: now,
          });
        }
        for (const log of tripLogs) {
          await deps.localRepo.enqueueOutboxEvent({
            id: generateId(),
            entity_type: "trip_log",
            entity_id: log.id,
            operation: "upsert",
            payload: { ...log, user_id: result.data.userId },
            status: "pending",
            attempts: 0,
            next_retry_at: null,
            last_error_code: null,
            created_at: now,
            updated_at: now,
          });
        }
      }

      set({
        status: "Registered",
        userId: result.data.userId,
        email: result.data.email ?? email,
        isAnonymous: false,
        lastError: null,
      });
      await deps.onResumeSync?.();
      return true;
    },

    async signIn(email: string, password: string): Promise<boolean> {
      set({ lastError: null });

      const probe = await deps.authService.probeSignInWithPassword(email, password);
      if (!probe.ok) {
        set({ lastError: probe.error.message || INVALID_CREDENTIALS_MESSAGE });
        return false;
      }

      const [localVehicles, localTripLogs] = await Promise.all([
        deps.localRepo.listVehicles(),
        deps.localRepo.listTripLogs(),
      ]);
      const hasLocalData = localVehicles.length > 0 || localTripLogs.length > 0;

      const remoteRes = await deps.authService.fetchRemoteSnapshot(
        probe.data.userId,
        probe.data.session,
      );
      if (!remoteRes.ok) {
        set({
          lastError:
            remoteRes.error.message ||
            "No se pudo obtener tu respaldo en la nube. Inténtalo de nuevo.",
        });
        return false;
      }

      const remote: DomainSnapshot = {
        vehicles: remoteRes.data.vehicles,
        tripLogs: remoteRes.data.tripLogs,
      };

      if (!hasLocalData) {
        // Empty device: commit session and restore cloud backup directly.
        if (probe.data.session) {
          set({ status: "Restoring" });
          const committed = await deps.authService.commitPendingSession(
            probe.data.session,
          );
          if (!committed.ok) {
            set({ lastError: committed.error.message });
            return false;
          }
        }
        await deps.localRepo.replaceVehicles(remote.vehicles);
        await deps.localRepo.replaceTripLogs(remote.tripLogs);
        set({
          status: "Registered",
          userId: probe.data.userId,
          email: probe.data.email ?? email,
          isAnonymous: false,
          conflictSnapshot: null,
          pendingSession: null,
          lastError: null,
        });
        return true;
      }

      // Local data exists: pause without mutating SecureStore or SQLite until user chooses.
      set({
        status: "ConflictResolutionModal",
        conflictSnapshot: {
          local: { vehicles: localVehicles, tripLogs: localTripLogs },
          remote,
        },
        pendingSession: probe.data.session,
        lastError: null,
      });
      return true;
    },

    async resolveConflict(choice: ConflictChoice): Promise<boolean> {
      const { conflictSnapshot, pendingSession, userId, isAnonymous, email } = get();
      if (!conflictSnapshot) {
        return false;
      }

      if (choice === "cancel") {
        // Discard pending session cleanly; preserve previous session and local data untouched.
        set({
          status: userId ? (isAnonymous ? "Anonymous" : "Registered") : "LocalOnly",
          conflictSnapshot: null,
          pendingSession: null,
          lastError: null,
        });
        return true;
      }

      if (!pendingSession) {
        set({ lastError: "No hay sesión pendiente para confirmar." });
        return false;
      }

      const committed = await deps.authService.commitPendingSession(pendingSession);
      if (!committed.ok) {
        set({ lastError: committed.error.message });
        return false;
      }

      const resolved = resolveLoginConflict(
        conflictSnapshot.local,
        conflictSnapshot.remote,
        choice,
        {
          targetOwnerId: committed.data.userId,
          generateId,
        },
      );

      await deps.localRepo.replaceVehicles(
        resolved.vehicles as VehicleProfileDTO[],
      );
      await deps.localRepo.replaceTripLogs(resolved.tripLogs as TripLogDTO[]);

      if (resolved.outboxEvents.length > 0) {
        if (deps.onEnqueueOutboxEvents) {
          await deps.onEnqueueOutboxEvents(resolved.outboxEvents);
        } else {
          for (const evt of resolved.outboxEvents) {
            await deps.localRepo.enqueueOutboxEvent(evt);
          }
        }
      }

      set({
        status: "Registered",
        userId: committed.data.userId,
        email: committed.data.email ?? email,
        isAnonymous: false,
        conflictSnapshot: null,
        pendingSession: null,
        lastError: null,
      });
      await deps.onResumeSync?.();
      return true;
    },

    async signOut() {
      await deps.authService.signOut();
      await deps.localRepo.clearPersonalData();
      clearUserPrefs();

      if (!get().isOnline) {
        set({
          status: "LocalOnly",
          userId: null,
          email: null,
          isAnonymous: true,
          conflictSnapshot: null,
          pendingSession: null,
          pendingDeleteIdempotencyKey: null,
          lastError: null,
          lastSyncWarning: null,
          isSyncPaused: false,
        });
        return;
      }

      const anon = await deps.authService.bootstrapAnonymousSession();
      set({
        status: anon.ok ? "AnonReady" : "LocalOnly",
        userId: anon.ok ? anon.data.userId : null,
        email: null,
        isAnonymous: true,
        conflictSnapshot: null,
        pendingSession: null,
        pendingDeleteIdempotencyKey: null,
        lastError: null,
        lastSyncWarning: null,
        isSyncPaused: false,
      });
    },

    async deleteAccount(confirmation: DeleteAccountConfirmation): Promise<boolean> {
      const current = get();
      set({ lastError: null });

      // Validate explicit confirmation rules before issuing any deletion.
      if (confirmation.mode === "keyword") {
        if ((confirmation.keyword ?? "").trim() !== "ELIMINAR") {
          set({ lastError: 'Escribe exactamente "ELIMINAR" para confirmar.' });
          return false;
        }
      }

      if (confirmation.mode === "password") {
        if (!current.email || !confirmation.password) {
          set({ lastError: "Introduce tu contraseña para confirmar la eliminación." });
          return false;
        }
        const verified = await deps.authService.probeSignInWithPassword(
          current.email,
          confirmation.password,
        );
        if (!verified.ok) {
          set({ lastError: INVALID_CREDENTIALS_MESSAGE });
          return false;
        }
      }

      const previousStatus = current.status;

      // LocalOnly: clean local storage directly without any HTTP call.
      if (current.status === "LocalOnly" || !current.userId) {
        set({ status: "Deleting" });
        await deps.localRepo.clearPersonalData();
        clearUserPrefs();
        set({
          status: "Deleted",
          userId: null,
          email: null,
          isAnonymous: true,
          pendingDeleteIdempotencyKey: null,
          lastError: null,
        });
        set({ status: "LocalOnly" });
        return true;
      }

      // Generate Idempotency-Key once per attempt and reuse on retries.
      const idempotencyKey =
        current.pendingDeleteIdempotencyKey ?? generateId();
      set({
        status: "Deleting",
        pendingDeleteIdempotencyKey: idempotencyKey,
      });

      const deleted = await deps.authService.requestAccountDeletion(idempotencyKey);
      if (!deleted.ok) {
        safeLogger.warn("delete_account_preserving_local_state", {
          code: deleted.error.code,
        });
        set({
          status: previousStatus,
          lastError: deleted.error.message,
        });
        return false;
      }

      // Only clean local data and session AFTER remote 200 OK.
      await deps.authService.signOut();
      await deps.localRepo.clearPersonalData();
      clearUserPrefs();

      set({
        status: "Deleted",
        userId: null,
        email: null,
        isAnonymous: true,
        conflictSnapshot: null,
        pendingSession: null,
        pendingDeleteIdempotencyKey: null,
        lastSyncWarning: null,
        isSyncPaused: false,
        lastError: null,
      });

      if (!get().isOnline) {
        set({ status: "LocalOnly" });
        return true;
      }

      const fresh = await deps.authService.bootstrapAnonymousSession();
      set({
        status: fresh.ok ? "AnonReady" : "LocalOnly",
        userId: fresh.ok ? fresh.data.userId : null,
        isAnonymous: true,
      });
      return true;
    },

    cancelPendingDelete() {
      set({ pendingDeleteIdempotencyKey: null, lastError: null });
    },

    setSyncStatus(warning, paused) {
      set({ lastSyncWarning: warning, isSyncPaused: paused });
    },

    clearError() {
      set({ lastError: null });
    },

    dismissExpiredGroupNotice() {
      set({ expiredGroupNotice: false });
    },
  }));
}
