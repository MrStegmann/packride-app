import type { Session, SupabaseClient } from "@supabase/supabase-js";
import {
  AccountDeleteResponseSchema,
  ProfileDTOSchema,
  TripLogDTOSchema,
  VehicleProfileDTOSchema,
  type AccountDeleteResponseDTO,
  type ProfileDTO,
  type TripLogDTO,
  type VehicleProfileDTO,
} from "@packride/shared-types";
import { safeLogger } from "../../../shared/safe-logger.ts";
import {
  createEphemeralSupabaseClient,
  getSupabaseClient,
  getSupabaseEnvConfig,
} from "./supabase-client.ts";

export const INVALID_CREDENTIALS_MESSAGE =
  "Correo o contraseña incorrectos. Verifica tus datos e inténtalo de nuevo.";

export const DUPLICATE_EMAIL_MESSAGE =
  "Ya existe una cuenta registrada con este correo electrónico. Puedes iniciar sesión para recuperar tus datos.";

/**
 * CONST-SEC-001: Social OAuth providers and SMS/OTP are strictly forbidden in v1.
 */
export function assertEmailPasswordOnly(provider: string): void {
  if (provider !== "email") {
    throw new Error(
      `Provider "${provider}" is prohibited in PackRide v1 (CONST-SEC-001). Only email + password linking/sign-in is allowed.`,
    );
  }
}

export interface AuthSessionResult {
  userId: string;
  email: string | null;
  isAnonymous: boolean;
  session: Session | null;
}

export interface RemoteSnapshot {
  profile: ProfileDTO | null;
  vehicles: VehicleProfileDTO[];
  tripLogs: TripLogDTO[];
}

export interface AuthServiceError {
  code: string;
  message: string;
  status?: number;
}

export type ServiceOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; error: AuthServiceError };

export interface AuthService {
  getCurrentSession(): Promise<AuthSessionResult | null>;
  bootstrapAnonymousSession(): Promise<ServiceOutcome<AuthSessionResult>>;
  refreshOrRecoverExpiredAnonymous(): Promise<
    ServiceOutcome<{ session: AuthSessionResult; recoveredFromExpiry: boolean }>
  >;
  linkAccount(email: string, password: string): Promise<ServiceOutcome<AuthSessionResult>>;
  probeSignInWithPassword(
    email: string,
    password: string,
  ): Promise<ServiceOutcome<AuthSessionResult>>;
  commitPendingSession(session: Session): Promise<ServiceOutcome<AuthSessionResult>>;
  fetchRemoteSnapshot(
    userId: string,
    session?: Session | null,
  ): Promise<ServiceOutcome<RemoteSnapshot>>;
  signOut(): Promise<ServiceOutcome<void>>;
  requestAccountDeletion(
    idempotencyKey: string,
  ): Promise<ServiceOutcome<AccountDeleteResponseDTO>>;
}

function mapSession(session: Session): AuthSessionResult {
  return {
    userId: session.user.id,
    email: session.user.email ?? null,
    isAnonymous: Boolean(session.user.is_anonymous),
    session,
  };
}

export interface SupabaseAuthServiceDeps {
  getClient?: () => SupabaseClient;
  createEphemeralClient?: () => SupabaseClient;
  fetchImpl?: typeof fetch;
  getBaseUrl?: () => string;
}

export function createSupabaseAuthService(
  deps: SupabaseAuthServiceDeps = {},
): AuthService {
  const getClient = deps.getClient ?? getSupabaseClient;
  const createEphemeral = deps.createEphemeralClient ?? createEphemeralSupabaseClient;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const getBaseUrl = deps.getBaseUrl ?? (() => getSupabaseEnvConfig().url);

  return {
    async getCurrentSession(): Promise<AuthSessionResult | null> {
      const client = getClient();
      const { data, error } = await client.auth.getSession();
      if (error || !data.session) {
        return null;
      }
      return mapSession(data.session);
    },

    async bootstrapAnonymousSession(): Promise<ServiceOutcome<AuthSessionResult>> {
      const client = getClient();
      const { data: existing, error: existingErr } = await client.auth.getSession();
      if (!existingErr && existing.session) {
        return { ok: true, data: mapSession(existing.session) };
      }

      const { data, error } = await client.auth.signInAnonymously();
      if (error || !data.session) {
        safeLogger.warn("anon_bootstrap_failed", {
          code: error?.code ?? "SESSION_UNAVAILABLE",
          status: error?.status ?? null,
        });
        return {
          ok: false,
          error: {
            code: error?.code ?? "SESSION_UNAVAILABLE",
            message: error?.message ?? "Could not create anonymous session.",
            status: error?.status,
          },
        };
      }

      safeLogger.info("anon_bootstrap_ok", { is_anonymous: true });
      return { ok: true, data: mapSession(data.session) };
    },

    async refreshOrRecoverExpiredAnonymous(): Promise<
      ServiceOutcome<{ session: AuthSessionResult; recoveredFromExpiry: boolean }>
    > {
      const client = getClient();
      const { data: refreshed, error: refreshErr } = await client.auth.refreshSession();
      if (!refreshErr && refreshed.session) {
        return {
          ok: true,
          data: { session: mapSession(refreshed.session), recoveredFromExpiry: false },
        };
      }

      // Anonymous session purged (> 90 days) or revoked: silently provision a new one
      // without touching local SQLite data.
      safeLogger.info("anon_session_expired_recovering", {
        code: refreshErr?.code ?? "REFRESH_FAILED",
      });
      await client.auth.signOut({ scope: "local" });
      const { data, error } = await client.auth.signInAnonymously();
      if (error || !data.session) {
        return {
          ok: false,
          error: {
            code: error?.code ?? "RECOVERY_FAILED",
            message: error?.message ?? "Could not recover expired anonymous session.",
            status: error?.status,
          },
        };
      }

      return {
        ok: true,
        data: { session: mapSession(data.session), recoveredFromExpiry: true },
      };
    },

    async linkAccount(
      email: string,
      password: string,
    ): Promise<ServiceOutcome<AuthSessionResult>> {
      assertEmailPasswordOnly("email");
      const client = getClient();
      const { data, error } = await client.auth.updateUser({ email, password });
      if (error || !data.user) {
        const isDuplicate =
          error?.code === "email_exists" ||
          error?.code === "user_already_exists" ||
          error?.status === 422;
        safeLogger.warn("account_link_failed", {
          code: isDuplicate ? "EMAIL_EXISTS" : (error?.code ?? "LINK_FAILED"),
          status: error?.status ?? null,
        });
        return {
          ok: false,
          error: {
            code: isDuplicate ? "EMAIL_EXISTS" : (error?.code ?? "LINK_FAILED"),
            message: isDuplicate
              ? DUPLICATE_EMAIL_MESSAGE
              : (error?.message ?? "No se pudo vincular la cuenta."),
            status: error?.status,
          },
        };
      }

      // Persist is_anonymous = false in public.profiles preserving the exact same uid.
      await client
        .from("profiles")
        .upsert(
          {
            id: data.user.id,
            is_anonymous: false,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "id" },
        );

      const { data: sessionData } = await client.auth.getSession();
      const session = sessionData.session;
      safeLogger.info("account_link_ok", { is_anonymous: false });
      return {
        ok: true,
        data: {
          userId: data.user.id,
          email: data.user.email ?? email,
          isAnonymous: false,
          session: session ?? null,
        },
      };
    },

    async probeSignInWithPassword(
      email: string,
      password: string,
    ): Promise<ServiceOutcome<AuthSessionResult>> {
      assertEmailPasswordOnly("email");
      // Use a non-persistent ephemeral client so `expo-secure-store` is untouched
      // until the user explicitly confirms conflict resolution (or cancels).
      const ephemeral = createEphemeral();
      const { data, error } = await ephemeral.auth.signInWithPassword({
        email,
        password,
      });

      if (error || !data.session) {
        safeLogger.warn("sign_in_failed", {
          code: "INVALID_CREDENTIALS",
          status: error?.status ?? null,
        });
        return {
          ok: false,
          error: {
            code: "INVALID_CREDENTIALS",
            message: INVALID_CREDENTIALS_MESSAGE,
            status: error?.status,
          },
        };
      }

      return { ok: true, data: mapSession(data.session) };
    },

    async commitPendingSession(
      session: Session,
    ): Promise<ServiceOutcome<AuthSessionResult>> {
      const client = getClient();
      const { data, error } = await client.auth.setSession({
        access_token: session.access_token,
        refresh_token: session.refresh_token,
      });
      if (error || !data.session) {
        safeLogger.warn("commit_session_failed", {
          code: error?.code ?? "SESSION_COMMIT_FAILED",
          status: error?.status ?? null,
        });
        return {
          ok: false,
          error: {
            code: error?.code ?? "SESSION_COMMIT_FAILED",
            message: error?.message ?? "No se pudo guardar la sesión.",
            status: error?.status,
          },
        };
      }
      return { ok: true, data: mapSession(data.session) };
    },

    async fetchRemoteSnapshot(
      userId: string,
      session?: Session | null,
    ): Promise<ServiceOutcome<RemoteSnapshot>> {
      let client: SupabaseClient;
      if (session) {
        const ephemeral = createEphemeral();
        const { error: sessionError } = await ephemeral.auth.setSession({
          access_token: session.access_token,
          refresh_token: session.refresh_token,
        });
        if (sessionError) {
          safeLogger.warn("fetch_remote_snapshot_session_failed", {
            code: sessionError.code ?? "SESSION_ERROR",
          });
          return {
            ok: false,
            error: {
              code: sessionError.code ?? "SESSION_ERROR",
              message: sessionError.message,
            },
          };
        }
        client = ephemeral;
      } else {
        client = getClient();
      }

      const [profileRes, vehiclesRes, tripLogsRes] = await Promise.all([
        client.from("profiles").select("*").eq("id", userId).maybeSingle(),
        client.from("vehicles").select("*").eq("owner_id", userId),
        client.from("trip_logs").select("*").eq("user_id", userId),
      ]);

      const firstError = profileRes.error ?? vehiclesRes.error ?? tripLogsRes.error;
      if (firstError) {
        safeLogger.warn("fetch_remote_snapshot_failed", {
          code: firstError.code ?? "SNAPSHOT_ERROR",
        });
        return {
          ok: false,
          error: {
            code: firstError.code ?? "SNAPSHOT_ERROR",
            message: firstError.message,
          },
        };
      }

      let profile: ProfileDTO | null = null;
      if (profileRes.data !== null && profileRes.data !== undefined) {
        const parsedProfile = ProfileDTOSchema.safeParse(profileRes.data);
        if (!parsedProfile.success) {
          safeLogger.warn("fetch_remote_snapshot_validation_failed", {
            entity: "profile",
          });
          return {
            ok: false,
            error: {
              code: "VALIDATION_ERROR",
              message: "Los datos remotos del perfil no tienen un formato válido.",
            },
          };
        }
        profile = parsedProfile.data;
      }

      const parsedVehicles = VehicleProfileDTOSchema.array().safeParse(
        vehiclesRes.data ?? [],
      );
      if (!parsedVehicles.success) {
        safeLogger.warn("fetch_remote_snapshot_validation_failed", {
          entity: "vehicles",
        });
        return {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Los datos remotos de vehículos no tienen un formato válido.",
          },
        };
      }

      const parsedTripLogs = TripLogDTOSchema.array().safeParse(
        tripLogsRes.data ?? [],
      );
      if (!parsedTripLogs.success) {
        safeLogger.warn("fetch_remote_snapshot_validation_failed", {
          entity: "trip_logs",
        });
        return {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Los datos remotos de bitácoras no tienen un formato válido.",
          },
        };
      }

      return {
        ok: true,
        data: {
          profile,
          vehicles: parsedVehicles.data,
          tripLogs: parsedTripLogs.data,
        },
      };
    },

    async signOut(): Promise<ServiceOutcome<void>> {
      const client = getClient();
      const { error } = await client.auth.signOut({ scope: "local" });
      if (error) {
        safeLogger.warn("sign_out_failed", { code: error.code ?? "SIGN_OUT_FAILED" });
        return {
          ok: false,
          error: {
            code: error.code ?? "SIGN_OUT_FAILED",
            message: error.message,
          },
        };
      }
      safeLogger.info("sign_out_ok");
      return { ok: true, data: undefined };
    },

    async requestAccountDeletion(
      idempotencyKey: string,
    ): Promise<ServiceOutcome<AccountDeleteResponseDTO>> {
      const client = getClient();
      const { data: sessionData, error: sessionErr } = await client.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (sessionErr || !accessToken) {
        return {
          ok: false,
          error: {
            code: "UNAUTHORIZED",
            message: "No hay sesión activa para eliminar la cuenta.",
            status: 401,
          },
        };
      }

      const baseUrl = getBaseUrl().replace(/\/+$/, "");
      try {
        const response = await fetchImpl(`${baseUrl}/functions/v1/account-delete`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
            "Idempotency-Key": idempotencyKey,
          },
          body: JSON.stringify({}),
        });

        const rawJson: unknown = await response.json();
        if (!response.ok) {
          safeLogger.warn("account_delete_http_error", { status: response.status });
          return {
            ok: false,
            error: {
              code:
                response.status === 401
                  ? "UNAUTHORIZED"
                  : response.status === 422
                    ? "VALIDATION_ERROR"
                    : "ACCOUNT_DELETE_FAILED",
              message: "No se pudo completar la eliminación de la cuenta. Inténtalo de nuevo.",
              status: response.status,
            },
          };
        }

        const parsed = AccountDeleteResponseSchema.safeParse(rawJson);
        if (!parsed.success) {
          return {
            ok: false,
            error: {
              code: "VALIDATION_ERROR",
              message: "Respuesta inesperada del servidor al eliminar la cuenta.",
              status: response.status,
            },
          };
        }

        safeLogger.info("account_delete_ok", {
          already_deleted: parsed.data.already_deleted,
          anonymized_trip_logs: parsed.data.anonymized_trip_logs,
        });
        return { ok: true, data: parsed.data };
      } catch {
        safeLogger.warn("account_delete_network_error", { code: "NETWORK_ERROR" });
        return {
          ok: false,
          error: {
            code: "NETWORK_ERROR",
            message: "Error de red al eliminar la cuenta. Tus datos siguen seguros; inténtalo de nuevo.",
          },
        };
      }
    },
  };
}
