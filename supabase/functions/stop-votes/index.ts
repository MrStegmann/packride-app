import { createClient } from "@supabase/supabase-js";
import {
  CastStopVoteRequestSchema,
  CastStopVoteResponseSchema,
  type ErrorCode,
  type StopProposalDTO,
  type StopVoteDTO,
  type VoteTallyDTO,
} from "@packride/shared-types";
import {
  CORS_HEADERS,
  errorJson,
  extractBearerToken,
  jsonResponse,
} from "../_shared/proxy-utils.ts";
import {
  recalculateRouteAfterApproval,
  type ComputedRouteResult,
  type GroupRouteRecalcSnapshot,
} from "../_shared/route-recalc.ts";
import { createSafeLogger } from "../_shared/safe-logger.ts";

export type CastStopVoteRpcResult =
  | {
      outcome: "expired_and_closed";
      error_code: "PROPOSAL_ALREADY_CLOSED";
      proposal: StopProposalDTO;
    }
  | {
      outcome: "voted";
      vote: StopVoteDTO;
      proposal: StopProposalDTO;
      tally: VoteTallyDTO;
    };

export interface StopVotesDeps {
  verifyUserJwt(bearerToken: string): Promise<string | null>;
  castStopVote(params: {
    proposal_id: string;
    user_id: string;
    vote: "yes" | "no";
  }): Promise<CastStopVoteRpcResult>;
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
  return { code: "VALIDATION_ERROR", message: "Unable to process stop vote." };
}

export function createStopVotesHandler(deps: StopVotesDeps) {
  const logger = deps.logger ?? createSafeLogger();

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

  return async function handleStopVotes(req: Request): Promise<Response> {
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

    const parsed = CastStopVoteRequestSchema.safeParse(body);
    if (!parsed.success) {
      return errorJson("VALIDATION_ERROR", "Invalid stop vote payload.", {
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      });
    }

    try {
      const result = await deps.castStopVote({
        proposal_id: parsed.data.proposal_id,
        user_id: userId,
        vote: parsed.data.vote,
      });

      // Lazy expiry committed cleanly in DB; recalculate if expired_approved, then return 409
      if (result.outcome === "expired_and_closed") {
        let finalProposal = result.proposal;
        let recalcMessage: string | undefined;

        if (
          finalProposal.status === "approved" ||
          finalProposal.status === "expired_approved"
        ) {
          const outcome = await recalculateRouteAfterApproval(
            finalProposal,
            recalcDeps,
          );
          finalProposal = outcome.proposal;
          recalcMessage = outcome.route_recalc_message;
        }

        logger.info("stop_votes.expired_on_vote", {
          proposal_id: finalProposal.id,
          group_id: finalProposal.group_id,
          status: finalProposal.status,
          recalc_status: finalProposal.recalc_status,
        });

        return errorJson(
          "PROPOSAL_ALREADY_CLOSED",
          "Stop proposal has already expired and closed.",
          {
            proposal: finalProposal,
            ...(recalcMessage ? { route_recalc_message: recalcMessage } : {}),
          },
        );
      }

      let finalProposal = result.proposal;
      let recalcMessage: string | undefined;

      if (finalProposal.status === "approved") {
        const outcome = await recalculateRouteAfterApproval(
          finalProposal,
          recalcDeps,
        );
        finalProposal = outcome.proposal;
        recalcMessage = outcome.route_recalc_message;
      }

      logger.info("stop_votes.cast", {
        proposal_id: finalProposal.id,
        group_id: finalProposal.group_id,
        vote: result.vote.vote,
        status: finalProposal.status,
        yes_count: result.tally.yes_count,
        no_count: result.tally.no_count,
      });

      const payload = CastStopVoteResponseSchema.parse({
        vote: result.vote,
        proposal: finalProposal,
        tally: result.tally,
        ...(recalcMessage ? { route_recalc_message: recalcMessage } : {}),
      });
      return jsonResponse(payload, 200);
    } catch (err) {
      const mapped = mapRpcError(err);
      logger.warn("stop_votes.rejected", {
        code: mapped.code,
        proposal_id: parsed.data.proposal_id,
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
      };
    };
  };
}

export function buildDefaultDeps(
  adminClient?: AdminClientLike,
): StopVotesDeps {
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
    async castStopVote(params): Promise<CastStopVoteRpcResult> {
      const { data, error } = await admin.rpc("cast_stop_vote", {
        p_proposal_id: params.proposal_id,
        p_user_id: params.user_id,
        p_vote: params.vote,
      });
      if (error) throw new Error(error.message);
      return data as CastStopVoteRpcResult;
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
  Deno.serve(createStopVotesHandler(buildDefaultDeps()));
}
