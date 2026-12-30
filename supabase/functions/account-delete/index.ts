import {
  AccountDeleteResponseSchema,
  createErrorResponse,
  getErrorHttpStatus,
  UuidV4Schema,
  type ErrorCode,
} from "@packride/shared-types";
import { createSafeLogger } from "../_shared/safe-logger.ts";

export interface AccountDeleteDeps {
  verifyUserJwt(bearerToken: string): Promise<string | null>;
  hasCompletedIdempotencyKey(key: string): Promise<boolean>;
  recordCompletedIdempotencyKey(key: string, completedAt: string): Promise<void>;
  anonymizeTripLogs(userId: string): Promise<number>;
  deleteAuthUser(userId: string): Promise<{ alreadyDeleted: boolean }>;
  logger?: ReturnType<typeof createSafeLogger>;
  nowIso?: () => string;
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function errorJson(code: ErrorCode, message: string, details: Record<string, unknown> = {}) {
  return jsonResponse(createErrorResponse(code, message, details), getErrorHttpStatus(code));
}

/**
 * Pure request handler for `POST /functions/v1/account-delete` (CONST-CTR-003, CONST-SEC-005).
 * Injectable dependencies allow deterministic Deno unit testing without a live Postgres instance.
 */
export async function handleAccountDelete(
  req: Request,
  deps: AccountDeleteDeps,
): Promise<Response> {
  const logger = deps.logger ?? createSafeLogger();
  const nowIso = deps.nowIso ?? (() => new Date().toISOString());

  if (req.method !== "POST") {
    return errorJson("VALIDATION_ERROR", "Only POST is supported.");
  }

  // Validate optional body (must be empty or JSON object).
  const rawBody = await req.text();
  if (rawBody.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(rawBody);
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        return errorJson("VALIDATION_ERROR", "Request body must be a JSON object.");
      }
    } catch {
      return errorJson("VALIDATION_ERROR", "Invalid JSON body.");
    }
  }

  // Validate Idempotency-Key if provided.
  const idempotencyKey = req.headers.get("Idempotency-Key");
  if (idempotencyKey !== null) {
    const validKey = UuidV4Schema.safeParse(idempotencyKey);
    if (!validKey.success) {
      logger.warn("account_delete_invalid_idempotency_key");
      return errorJson(
        "VALIDATION_ERROR",
        "Idempotency-Key header must be a valid UUID v4.",
      );
    }

    const alreadyProcessed = await deps.hasCompletedIdempotencyKey(validKey.data);
    if (alreadyProcessed) {
      const response = AccountDeleteResponseSchema.parse({
        deleted: true,
        already_deleted: true,
        anonymized_trip_logs: 0,
        completed_at: nowIso(),
      });
      logger.info("account_delete_idempotent_replay", { already_deleted: true });
      return jsonResponse(response, 200);
    }
  }

  // Verify Authorization Bearer JWT.
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) {
    logger.warn("account_delete_missing_auth");
    return errorJson("UNAUTHORIZED", "Missing or invalid Authorization header.");
  }

  const token = authHeader.slice(7).trim();
  const userId = token.length > 0 ? await deps.verifyUserJwt(token) : null;
  if (!userId) {
    logger.warn("account_delete_invalid_jwt");
    return errorJson("UNAUTHORIZED", "Invalid or expired JWT.");
  }

  // Anonymize shared trip_logs before deleting the auth user (ON DELETE CASCADE handles profiles/vehicles).
  const anonymizedTripLogs = await deps.anonymizeTripLogs(userId);
  const { alreadyDeleted } = await deps.deleteAuthUser(userId);
  const completedAt = nowIso();

  if (idempotencyKey !== null) {
    await deps.recordCompletedIdempotencyKey(idempotencyKey, completedAt);
  }

  const response = AccountDeleteResponseSchema.parse({
    deleted: true,
    already_deleted: alreadyDeleted,
    anonymized_trip_logs: alreadyDeleted ? 0 : anonymizedTripLogs,
    completed_at: completedAt,
  });

  logger.info("account_delete_completed", {
    already_deleted: response.already_deleted,
    anonymized_trip_logs: response.anonymized_trip_logs,
  });

  return jsonResponse(response, 200);
}

/**
 * Production runtime entrypoint reading SUPABASE_URL, SUPABASE_ANON_KEY, and
 * SUPABASE_SERVICE_ROLE_KEY strictly from Edge Function secrets (CONST-SEC-003).
 */
if (import.meta.main && typeof Deno !== "undefined" && typeof Deno.serve === "function") {
  // Dynamically import @supabase/supabase-js only when running inside Deno runtime.
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

  const createDeps = async (): Promise<AccountDeleteDeps> => {
    const { createClient } = await import("npm:@supabase/supabase-js@^2.49.0");
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    return {
      async verifyUserJwt(bearerToken: string): Promise<string | null> {
        const userClient = createClient(supabaseUrl, supabaseAnonKey, {
          auth: { autoRefreshToken: false, persistSession: false },
        });
        const { data, error } = await userClient.auth.getUser(bearerToken);
        if (error || !data.user) {
          return null;
        }
        return data.user.id;
      },

      async hasCompletedIdempotencyKey(key: string): Promise<boolean> {
        const { data } = await admin
          .from("account_deletion_requests")
          .select("idempotency_key")
          .eq("idempotency_key", key)
          .maybeSingle();
        return Boolean(data);
      },

      async recordCompletedIdempotencyKey(key: string, completedAt: string): Promise<void> {
        await admin
          .from("account_deletion_requests")
          .upsert(
            {
              idempotency_key: key,
              completed_at: completedAt,
              expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
            },
            { onConflict: "idempotency_key" },
          );
      },

      async anonymizeTripLogs(userId: string): Promise<number> {
        const { data, error } = await admin
          .from("trip_logs")
          .update({
            user_id: null,
            display_name: "Usuario eliminado",
            updated_at: new Date().toISOString(),
          })
          .eq("user_id", userId)
          .select("id");
        if (error) {
          throw error;
        }
        return data?.length ?? 0;
      },

      async deleteAuthUser(userId: string): Promise<{ alreadyDeleted: boolean }> {
        const { error } = await admin.auth.admin.deleteUser(userId);
        if (error) {
          const isNotFound =
            error.status === 404 || error.message.toLowerCase().includes("not found");
          if (isNotFound) {
            return { alreadyDeleted: true };
          }
          throw error;
        }
        return { alreadyDeleted: false };
      },
    };
  };

  Deno.serve(async (req: Request) => {
    const deps = await createDeps();
    return handleAccountDelete(req, deps);
  });
}
