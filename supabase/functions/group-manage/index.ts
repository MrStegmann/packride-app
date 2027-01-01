import {
  createErrorResponse,
  getErrorHttpStatus,
  GroupManageRequestSchema,
  type ErrorCode,
  type GroupManageRequest,
} from "@packride/shared-types";
import { createSafeLogger } from "../_shared/safe-logger.ts";

export interface RpcErrorLike {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
}

export interface RpcResult<T = unknown> {
  data: T | null;
  error: RpcErrorLike | null;
}

export interface GroupManageDeps {
  verifyUserJwt(bearerToken: string): Promise<string | null>;
  callRpc(
    bearerToken: string,
    rpcName: string,
    params: Record<string, unknown>,
  ): Promise<RpcResult>;
  logger?: ReturnType<typeof createSafeLogger>;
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

export function mapPgErrorToNormalized(err: RpcErrorLike): {
  code: ErrorCode;
  message: string;
} {
  const msg = err.message ?? "";
  const details = err.details ?? "";
  const pgCode = err.code ?? "";

  if (
    pgCode === "23505" &&
    (msg.includes("group_members_one_copilot_per_vehicle_idx") ||
      details.includes("group_members_one_copilot_per_vehicle_idx") ||
      msg.includes("COPILOT_LIMIT_REACHED"))
  ) {
    return {
      code: "COPILOT_LIMIT_REACHED",
      message: "Ya existe un copiloto vinculado a este vehículo en el grupo.",
    };
  }

  if (msg.includes("COPILOT_LIMIT_REACHED")) {
    return {
      code: "COPILOT_LIMIT_REACHED",
      message: "Ya existe un copiloto vinculado a este vehículo en el grupo.",
    };
  }

  if (msg.includes("LEADER_CHANGE_BLOCKED_DRIVING")) {
    return {
      code: "LEADER_CHANGE_BLOCKED_DRIVING",
      message: "No se permiten cambios de rol o liderazgo con el grupo en movimiento.",
    };
  }

  if (msg.includes("FORBIDDEN_NOT_LEADER")) {
    return {
      code: "FORBIDDEN_NOT_LEADER",
      message: "Solo el líder del grupo puede realizar esta acción.",
    };
  }

  if (msg.includes("UNAUTHORIZED")) {
    return {
      code: "UNAUTHORIZED",
      message: "Se requiere autenticación válida.",
    };
  }

  if (msg.includes("VALIDATION_ERROR") || pgCode === "22023" || pgCode === "22P02") {
    return {
      code: "VALIDATION_ERROR",
      message: msg.replace(/^VALIDATION_ERROR:\s*/i, "") || "Solicitud inválida.",
    };
  }

  if (pgCode === "42501") {
    return {
      code: "FORBIDDEN_NOT_LEADER",
      message: "Permisos insuficientes para realizar esta acción.",
    };
  }

  return {
    code: "VALIDATION_ERROR",
    message: "No se pudo completar la operación del grupo.",
  };
}

function mapActionToRpc(parsed: GroupManageRequest): {
  rpcName: string;
  params: Record<string, unknown>;
  successStatus: number;
} {
  switch (parsed.action) {
    case "create_group":
      return {
        rpcName: "create_group",
        params: {
          p_name: parsed.name,
          p_leader_display_name: parsed.leader_display_name,
          p_vehicle_id: parsed.vehicle_id ?? null,
          p_budget_note: parsed.budget_note ?? null,
        },
        successStatus: 201,
      };
    case "preview_invitation":
      return {
        rpcName: "get_group_invitation_preview",
        params: { p_group_id: parsed.group_id },
        successStatus: 200,
      };
    case "join_group":
      return {
        rpcName: "join_group",
        params: {
          p_group_id: parsed.group_id,
          p_display_name: parsed.display_name,
          p_claim_member_id: parsed.claim_member_id ?? null,
          p_vehicle_id: parsed.vehicle_id ?? null,
          p_is_copilot: parsed.is_copilot ?? null,
        },
        successStatus: 200,
      };
    case "transfer_leader":
      return {
        rpcName: "transfer_leader",
        params: {
          p_group_id: parsed.group_id,
          p_new_leader_member_id: parsed.new_leader_member_id,
        },
        successStatus: 200,
      };
    case "set_member_copilot":
      return {
        rpcName: "set_member_copilot",
        params: {
          p_group_id: parsed.group_id,
          p_member_id: parsed.member_id,
          p_vehicle_id: parsed.vehicle_id ?? null,
          p_is_copilot: parsed.is_copilot,
        },
        successStatus: 200,
      };
    case "leave_group":
      return {
        rpcName: "leave_group",
        params: { p_group_id: parsed.group_id },
        successStatus: 200,
      };
  }
}

export async function handleGroupManage(
  req: Request,
  deps: GroupManageDeps,
): Promise<Response> {
  const logger = deps.logger ?? createSafeLogger();

  if (req.method !== "POST") {
    return errorJson("VALIDATION_ERROR", "Only POST is supported.");
  }

  // Verify Authorization Bearer JWT first.
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) {
    logger.warn("group_manage_missing_auth");
    return errorJson("UNAUTHORIZED", "Missing or invalid Authorization header.");
  }

  const token = authHeader.slice(7).trim();
  const userId = token.length > 0 ? await deps.verifyUserJwt(token) : null;
  if (!userId) {
    logger.warn("group_manage_invalid_jwt");
    return errorJson("UNAUTHORIZED", "Invalid or expired JWT.");
  }

  // Parse and strictly validate request body with Zod discriminated union.
  let rawJson: unknown;
  try {
    rawJson = await req.json();
  } catch {
    return errorJson("VALIDATION_ERROR", "Invalid JSON body.");
  }

  const parsed = GroupManageRequestSchema.safeParse(rawJson);
  if (!parsed.success) {
    logger.warn("group_manage_validation_error", {
      issue_count: parsed.error.issues.length,
    });
    return errorJson("VALIDATION_ERROR", "Invalid request payload.", {
      issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }

  const { rpcName, params, successStatus } = mapActionToRpc(parsed.data);
  const result = await deps.callRpc(token, rpcName, params);

  if (result.error) {
    const normalized = mapPgErrorToNormalized(result.error);
    logger.warn("group_manage_rpc_error", {
      action: parsed.data.action,
      code: normalized.code,
    });
    return errorJson(normalized.code, normalized.message);
  }

  logger.info("group_manage_completed", {
    action: parsed.data.action,
    status: successStatus,
  });

  return jsonResponse(result.data, successStatus);
}

if (import.meta.main && typeof Deno !== "undefined" && typeof Deno.serve === "function") {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

  Deno.serve(async (req: Request) => {
    const { createClient } = await import("npm:@supabase/supabase-js@^2.49.0");

    const deps: GroupManageDeps = {
      async verifyUserJwt(bearerToken: string): Promise<string | null> {
        const client = createClient(supabaseUrl, supabaseAnonKey, {
          auth: { autoRefreshToken: false, persistSession: false },
        });
        const { data, error } = await client.auth.getUser(bearerToken);
        if (error || !data.user) {
          return null;
        }
        return data.user.id;
      },

      async callRpc(bearerToken: string, rpcName: string, params: Record<string, unknown>) {
        const userClient = createClient(supabaseUrl, supabaseAnonKey, {
          global: {
            headers: { Authorization: `Bearer ${bearerToken}` },
          },
          auth: { autoRefreshToken: false, persistSession: false },
        });
        const { data, error } = await userClient.rpc(rpcName, params);
        return {
          data: (data ?? null) as unknown,
          error: error
            ? {
                code: error.code,
                message: error.message,
                details: error.details,
                hint: error.hint,
              }
            : null,
        };
      },
    };

    return handleGroupManage(req, deps);
  });
}
