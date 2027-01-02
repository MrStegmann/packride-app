import { createClient } from "@supabase/supabase-js";
import {
  CreateStopProposalRequestSchema,
  CreateStopProposalResponseSchema,
  ResolveExpiredProposalRequestSchema,
  ResolveExpiredProposalResponseSchema,
  RetryProposalRecalcRequestSchema,
  RetryProposalRecalcResponseSchema,
  UuidV4Schema,
  type ErrorCode,
  type StopProposalDTO,
} from "@packride/shared-types";
import {
  CORS_HEADERS,
  errorJson,
  extractBearerToken,
  jsonResponse,
  type RateLimitResult,
} from "../_shared/proxy-utils.ts";
import {
  recalculateRouteAfterApproval,
  type ComputedRouteResult,
  type GroupRouteRecalcSnapshot,
} from "../_shared/route-recalc.ts";
import { createSafeLogger } from "../_shared/safe-logger.ts";

export const STOP_PROPOSALS_RATE_LIMIT_PER_MIN = 3;

export interface CreateProposalRpcResult {
  proposal: StopProposalDTO;
  replayed: boolean;
}

export interface ResolveExpiredRpcResult {
  proposal: StopProposalDTO;
  resolved_now: boolean;
}

export interface StopProposalsDeps {
  verifyUserJwt(bearerToken: string): Promise<string | null>;
  checkRateLimit(
    userId: string,
    endpoint: "stop_proposals",
    limit: number,
  ): Promise<RateLimitResult>;
  createProposal(params: {
    group_id: string;
    route_id: string;
    user_id: string;
    idempotency_key: string;
    category: string;
    poi_id: string;
    label: string;
    lat: number;
    lng: number;
    exit_s_m: number;
    detour_distance_m: number;
    detour_duration_sec: number;
  }): Promise<CreateProposalRpcResult>;
  resolveExpiredProposal(proposalId: string): Promise<ResolveExpiredRpcResult>;
  getProposalById(proposalId: string): Promise<StopProposalDTO | null>;
  isClaimedGroupMember(groupId: string, userId: string): Promise<boolean>;
  getRouteById(routeId: string): Promise<GroupRouteRecalcSnapshot | null>;
  applyRecalculatedRoute(
    proposalId: string,
    result: ComputedRouteResult,
  ): Promise<StopProposalDTO>;
  markRecalcFailed(proposalId: string): Promise<StopProposalDTO>;
  computeRoute?(route: GroupRouteRecalcSnapshot): Promise<ComputedRouteResult>;
  fetchImpl?: typeof fetch;
  valhallaBaseUrl?: string;
  osrmBaseUrl?: string;
  scheduleExpiration?(proposal: StopProposalDTO, task: () => Promise<void>): void;
  nowMs?: () => number;
  logger?: ReturnType<typeof createSafeLogger>;
}

const KNOWN_ERROR_PREFIXES: ErrorCode[] = [
  "UNAUTHORIZED",
  "FORBIDDEN_NOT_LEADER",
  "FORBIDDEN_COPILOT_VOTE",
  "LEADER_CHANGE_BLOCKED_DRIVING",
  "COPILOT_LIMIT_REACHED",
  "PROPOSAL_ALREADY_CLOSED",
  "INVALID_ROUTE_TRANSITION",
  "VALIDATION_ERROR",
  "GEO_OUT_OF_COVERAGE",
  "RATE_LIMITED",
];

function mapRpcError(err: unknown): { code: ErrorCode; message: string } {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "object" && err !== null && "message" in err
        ? String((err as { message: unknown }).message)
        : "Unexpected database error.";

  for (const prefix of KNOWN_ERROR_PREFIXES) {
    if (raw.startsWith(`${prefix}:`) || raw === prefix) {
      const cleanMsg = raw.startsWith(`${prefix}:`)
        ? raw.slice(prefix.length + 1).trim()
        : raw;
      return { code: prefix, message: cleanMsg || prefix };
    }
  }
  return { code: "VALIDATION_ERROR", message: "Unable to process stop proposal." };
}

function isApprovedStatus(status: StopProposalDTO["status"]): boolean {
  return status === "approved" || status === "expired_approved";
}

function defaultScheduleExpiration(
  proposal: StopProposalDTO,
  task: () => Promise<void>,
  nowMs: () => number,
): void {
  const expiresAtMs = Date.parse(proposal.expires_at);
  const delayMs = Number.isFinite(expiresAtMs)
    ? Math.max(0, expiresAtMs - nowMs())
    : 10_000;

  const timerPromise = new Promise<void>((resolve) => {
    setTimeout(() => {
      task()
        .catch(() => undefined)
        .finally(resolve);
    }, delayMs);
  });

  const edgeRuntime = (
    globalThis as unknown as {
      EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void };
    }
  ).EdgeRuntime;

  if (typeof edgeRuntime?.waitUntil === "function") {
    edgeRuntime.waitUntil(timerPromise);
  }
}

export function createStopProposalsHandler(deps: StopProposalsDeps) {
  const logger = deps.logger ?? createSafeLogger();
  const nowMs = deps.nowMs ?? (() => Date.now());

  const recalcDeps = {
    getRouteById: deps.getRouteById,
    applyRecalculatedRoute: deps.applyRecalculatedRoute,
    markRecalcFailed: deps.markRecalcFailed,
    computeRoute: deps.computeRoute,
    fetchImpl: deps.fetchImpl,
    valhallaBaseUrl: deps.valhallaBaseUrl,
    osrmBaseUrl: deps.osrmBaseUrl,
    logger,
  };

  return async function handleStopProposals(req: Request): Promise<Response> {
    if (req.method === "OPTIONS") {
      return new Response("ok", { headers: CORS_HEADERS });
    }

    if (req.method !== "POST") {
      return errorJson("VALIDATION_ERROR", "Only POST method is allowed.");
    }

    const token = extractBearerToken(req);
    if (!token) {
      return errorJson("UNAUTHORIZED", "Missing Bearer token.");
    }

    const userId = await deps.verifyUserJwt(token);
    if (!userId) {
      return errorJson("UNAUTHORIZED", "Invalid or expired JWT.");
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return errorJson("VALIDATION_ERROR", "Request body must be valid JSON.");
    }

    const action =
      body && typeof body === "object" && "action" in body
        ? (body as Record<string, unknown>).action
        : undefined;

    // -----------------------------------------------------------------------
    // 1.2 Action: resolve_expired (idempotent nudge, does NOT consume 3/min)
    // -----------------------------------------------------------------------
    if (action === "resolve_expired") {
      const parsed = ResolveExpiredProposalRequestSchema.safeParse(body);
      if (!parsed.success) {
        return errorJson("VALIDATION_ERROR", "Invalid resolve_expired payload.", {
          issues: parsed.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        });
      }

      const existing = await deps.getProposalById(parsed.data.proposal_id);
      if (!existing) {
        return errorJson("VALIDATION_ERROR", "Stop proposal not found.");
      }

      const isMember = await deps.isClaimedGroupMember(existing.group_id, userId);
      if (!isMember) {
        return errorJson(
          "FORBIDDEN_NOT_LEADER",
          "User is not a claimed member of this group.",
        );
      }

      try {
        const result = await deps.resolveExpiredProposal(parsed.data.proposal_id);
        let finalProposal = result.proposal;
        let recalcMessage: string | undefined;

        if (result.resolved_now && isApprovedStatus(finalProposal.status)) {
          const outcome = await recalculateRouteAfterApproval(
            finalProposal,
            recalcDeps,
          );
          finalProposal = outcome.proposal;
          recalcMessage = outcome.route_recalc_message;
        }

        logger.info("stop_proposals.resolve_expired", {
          proposal_id: finalProposal.id,
          group_id: finalProposal.group_id,
          status: finalProposal.status,
          resolved_now: result.resolved_now,
        });

        const payload = ResolveExpiredProposalResponseSchema.parse({
          proposal: finalProposal,
          ...(recalcMessage ? { route_recalc_message: recalcMessage } : {}),
        });
        return jsonResponse(payload, 200);
      } catch (err) {
        const mapped = mapRpcError(err);
        return errorJson(mapped.code, mapped.message);
      }
    }

    // -----------------------------------------------------------------------
    // 1.3 Action: retry_recalc (recalculates route without re-voting)
    // -----------------------------------------------------------------------
    if (action === "retry_recalc") {
      const parsed = RetryProposalRecalcRequestSchema.safeParse(body);
      if (!parsed.success) {
        return errorJson("VALIDATION_ERROR", "Invalid retry_recalc payload.", {
          issues: parsed.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        });
      }

      const existing = await deps.getProposalById(parsed.data.proposal_id);
      if (!existing) {
        return errorJson("VALIDATION_ERROR", "Stop proposal not found.");
      }

      const isMember = await deps.isClaimedGroupMember(existing.group_id, userId);
      if (!isMember) {
        return errorJson(
          "FORBIDDEN_NOT_LEADER",
          "User is not a claimed member of this group.",
        );
      }

      const rl = await deps.checkRateLimit(
        userId,
        "stop_proposals",
        STOP_PROPOSALS_RATE_LIMIT_PER_MIN,
      );
      if (!rl.allowed) {
        return errorJson(
          "RATE_LIMITED",
          "Rate limit exceeded for stop proposals.",
          { retry_after_sec: rl.retry_after_sec },
          { "Retry-After": String(rl.retry_after_sec) },
        );
      }

      if (!isApprovedStatus(existing.status)) {
        return errorJson(
          "INVALID_ROUTE_TRANSITION",
          "Route recalculation retry is only allowed for approved proposals.",
        );
      }

      const outcome = await recalculateRouteAfterApproval(existing, recalcDeps);
      logger.info("stop_proposals.retry_recalc", {
        proposal_id: outcome.proposal.id,
        group_id: outcome.proposal.group_id,
        recalc_status: outcome.recalc_status,
      });

      const payload = RetryProposalRecalcResponseSchema.parse({
        proposal: outcome.proposal,
        recalc_status: outcome.recalc_status,
        ...(outcome.route_recalc_message
          ? { route_recalc_message: outcome.route_recalc_message }
          : {}),
      });
      return jsonResponse(payload, 200);
    }

    // -----------------------------------------------------------------------
    // 1.1 Default: Create stop proposal
    // -----------------------------------------------------------------------
    const rawIdempotencyKey = req.headers.get("Idempotency-Key")?.trim() ?? "";
    const parsedKey = UuidV4Schema.safeParse(rawIdempotencyKey);
    if (!parsedKey.success) {
      return errorJson(
        "VALIDATION_ERROR",
        "Header Idempotency-Key must be a valid UUID v4.",
      );
    }

    const parsed = CreateStopProposalRequestSchema.safeParse(body);
    if (!parsed.success) {
      return errorJson("VALIDATION_ERROR", "Invalid stop proposal payload.", {
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      });
    }

    const rl = await deps.checkRateLimit(
      userId,
      "stop_proposals",
      STOP_PROPOSALS_RATE_LIMIT_PER_MIN,
    );
    if (!rl.allowed) {
      return errorJson(
        "RATE_LIMITED",
        "Rate limit exceeded for stop proposals (max 3/min).",
        { retry_after_sec: rl.retry_after_sec },
        { "Retry-After": String(rl.retry_after_sec) },
      );
    }

    try {
      const created = await deps.createProposal({
        ...parsed.data,
        user_id: userId,
        idempotency_key: parsedKey.data,
      });

      logger.info("stop_proposals.created", {
        proposal_id: created.proposal.id,
        group_id: created.proposal.group_id,
        route_id: created.proposal.route_id,
        category: created.proposal.category,
        replayed: created.replayed,
      });

      if (!created.replayed) {
        const expirationTask = async () => {
          try {
            const res = await deps.resolveExpiredProposal(created.proposal.id);
            if (res.resolved_now && isApprovedStatus(res.proposal.status)) {
              await recalculateRouteAfterApproval(res.proposal, recalcDeps);
            }
          } catch (timerErr) {
            logger.warn("stop_proposals.expiration_timer_failed", {
              proposal_id: created.proposal.id,
              error: timerErr instanceof Error ? timerErr.message : "unknown",
            });
          }
        };

        if (deps.scheduleExpiration) {
          deps.scheduleExpiration(created.proposal, expirationTask);
        } else {
          defaultScheduleExpiration(created.proposal, expirationTask, nowMs);
        }
      }

      const payload = CreateStopProposalResponseSchema.parse({
        proposal: created.proposal,
        replayed: created.replayed,
      });
      return jsonResponse(payload, created.replayed ? 200 : 201);
    } catch (err) {
      const mapped = mapRpcError(err);
      logger.warn("stop_proposals.create_rejected", {
        code: mapped.code,
        group_id: parsed.data.group_id,
        route_id: parsed.data.route_id,
      });
      return errorJson(mapped.code, mapped.message);
    }
  };
}

interface AdminClientLike {
  auth: {
    getUser(
      token: string,
    ): Promise<{ data: { user: { id: string } | null }; error: unknown }>;
  };
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): Promise<{ data: unknown; error: { message: string } | null }>;
  from(table: string): {
    select(columns: string): {
      eq(
        column: string,
        value: string,
      ): {
        maybeSingle(): Promise<{ data: unknown; error: unknown }>;
        eq(
          col2: string,
          val2: string,
        ): {
          eq(
            col3: string,
            val3: string,
          ): {
            limit(n: number): {
              maybeSingle(): Promise<{
                data: { id?: string } | null;
                error: unknown;
              }>;
            };
          };
        };
      };
    };
  };
}

export function buildDefaultDeps(
  adminClient?: AdminClientLike,
): StopProposalsDeps {
  const admin =
    adminClient ??
    (createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
      {
        auth: { persistSession: false, autoRefreshToken: false },
      },
    ) as unknown as AdminClientLike);

  return {
    async verifyUserJwt(bearerToken: string): Promise<string | null> {
      const { data, error } = await admin.auth.getUser(bearerToken);
      if (error || !data?.user?.id) return null;
      return data.user.id;
    },
    async checkRateLimit(userId, endpoint, limit): Promise<RateLimitResult> {
      const { data, error } = await admin.rpc(
        "check_and_increment_proxy_rate_limit",
        {
          p_user_id: userId,
          p_endpoint: endpoint,
          p_limit: limit,
        },
      );
      if (error) throw new Error(error.message);
      return data as RateLimitResult;
    },
    async createProposal(params): Promise<CreateProposalRpcResult> {
      const { data, error } = await admin.rpc("create_stop_proposal", {
        p_group_id: params.group_id,
        p_route_id: params.route_id,
        p_user_id: params.user_id,
        p_idempotency_key: params.idempotency_key,
        p_category: params.category,
        p_poi_id: params.poi_id,
        p_label: params.label,
        p_lat: params.lat,
        p_lng: params.lng,
        p_exit_s_m: params.exit_s_m,
        p_detour_distance_m: params.detour_distance_m,
        p_detour_duration_sec: params.detour_duration_sec,
      });
      if (error) throw new Error(error.message);
      return data as CreateProposalRpcResult;
    },
    async resolveExpiredProposal(proposalId): Promise<ResolveExpiredRpcResult> {
      const { data, error } = await admin.rpc("resolve_expired_stop_proposal", {
        p_proposal_id: proposalId,
      });
      if (error) throw new Error(error.message);
      return data as ResolveExpiredRpcResult;
    },
    async getProposalById(proposalId): Promise<StopProposalDTO | null> {
      const { data, error } = await admin
        .from("stop_proposals")
        .select("*")
        .eq("id", proposalId)
        .maybeSingle();
      if (error || !data) return null;
      return data as StopProposalDTO;
    },
    async isClaimedGroupMember(groupId, userId): Promise<boolean> {
      const { data, error } = await admin
        .from("group_members")
        .select("id")
        .eq("group_id", groupId)
        .eq("user_id", userId)
        .eq("claim_status", "claimed")
        .limit(1)
        .maybeSingle();
      if (error) return false;
      return Boolean(data?.id);
    },
    async getRouteById(routeId): Promise<GroupRouteRecalcSnapshot | null> {
      const { data, error } = await admin
        .from("group_routes")
        .select("id, origin, destination, waypoints, options")
        .eq("id", routeId)
        .maybeSingle();
      if (error || !data) return null;
      return data as GroupRouteRecalcSnapshot;
    },
    async applyRecalculatedRoute(proposalId, result): Promise<StopProposalDTO> {
      const { data, error } = await admin.rpc("apply_recalculated_group_route", {
        p_proposal_id: proposalId,
        p_polyline: result.polyline,
        p_distance_m: result.distance_m,
        p_eta_sec: result.eta_sec,
        p_provider: result.provider,
        p_degraded: result.degraded,
        p_unapplied_exclusions: result.unapplied_exclusions,
      });
      if (error) throw new Error(error.message);
      return data as StopProposalDTO;
    },
    async markRecalcFailed(proposalId): Promise<StopProposalDTO> {
      const { data, error } = await admin.rpc("mark_proposal_recalc_failed", {
        p_proposal_id: proposalId,
      });
      if (error) throw new Error(error.message);
      return data as StopProposalDTO;
    },
  };
}

if (import.meta.main) {
  Deno.serve(createStopProposalsHandler(buildDefaultDeps()));
}
