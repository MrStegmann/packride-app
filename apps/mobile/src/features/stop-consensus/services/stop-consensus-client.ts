import {
  CastStopVoteRequestSchema,
  CastStopVoteResponseSchema,
  CreateStopProposalRequestSchema,
  CreateStopProposalResponseSchema,
  ErrorResponseSchema,
  ResolveExpiredProposalRequestSchema,
  ResolveExpiredProposalResponseSchema,
  RetryProposalRecalcRequestSchema,
  RetryProposalRecalcResponseSchema,
  type CastStopVoteRequest,
  type CastStopVoteResponse,
  type CreateStopProposalRequest,
  type CreateStopProposalResponse,
  type ErrorCode,
  type ResolveExpiredProposalResponse,
  type RetryProposalRecalcResponse,
} from "@packride/shared-types";

export class StopConsensusApiError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: Record<string, unknown>;
  readonly retryAfterSec?: number;

  constructor(
    code: ErrorCode,
    message: string,
    status: number,
    details: Record<string, unknown> = {},
    retryAfterSec?: number,
  ) {
    super(message);
    this.name = "StopConsensusApiError";
    this.code = code;
    this.status = status;
    this.details = details;
    this.retryAfterSec = retryAfterSec;
  }
}

export interface StopConsensusClientConfig {
  baseUrl: string;
  getAccessToken(): Promise<string | null>;
  fetchImpl?: typeof fetch;
}

export interface StopConsensusClient {
  proposeStop(
    input: CreateStopProposalRequest,
    idempotencyKey: string,
  ): Promise<CreateStopProposalResponse>;
  castVote(input: CastStopVoteRequest): Promise<CastStopVoteResponse>;
  resolveExpiredProposal(
    proposalId: string,
  ): Promise<ResolveExpiredProposalResponse>;
  retryRouteRecalc(proposalId: string): Promise<RetryProposalRecalcResponse>;
}

async function parseErrorResponse(res: Response): Promise<StopConsensusApiError> {
  const retryHeader = res.headers.get("Retry-After");
  const retryAfterSec = retryHeader ? Number.parseInt(retryHeader, 10) : undefined;

  try {
    const raw = await res.json();
    const parsed = ErrorResponseSchema.safeParse(raw);
    if (parsed.success) {
      return new StopConsensusApiError(
        parsed.data.error.code,
        parsed.data.error.message,
        res.status,
        parsed.data.error.details,
        Number.isFinite(retryAfterSec) ? retryAfterSec : undefined,
      );
    }
  } catch {
    // Fall back to generic normalized error
  }

  return new StopConsensusApiError(
    res.status === 401
      ? "UNAUTHORIZED"
      : res.status === 429
        ? "RATE_LIMITED"
        : "VALIDATION_ERROR",
    `Stop consensus request failed with HTTP ${res.status}.`,
    res.status,
    {},
    Number.isFinite(retryAfterSec) ? retryAfterSec : undefined,
  );
}

export function createStopConsensusClient(
  config: StopConsensusClientConfig,
): StopConsensusClient {
  const normalizedBase = config.baseUrl.replace(/\/+$/, "");
  const fetchImpl = config.fetchImpl ?? fetch;

  async function postFunction(
    fnName: "stop-proposals" | "stop-votes",
    body: unknown,
    extraHeaders: Record<string, string> = {},
  ): Promise<unknown> {
    const token = await config.getAccessToken();
    if (!token) {
      throw new StopConsensusApiError(
        "UNAUTHORIZED",
        "Authentication token is required.",
        401,
      );
    }

    const res = await fetchImpl(`${normalizedBase}/functions/v1/${fnName}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        ...extraHeaders,
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      throw await parseErrorResponse(res);
    }
    return res.json();
  }

  return {
    async proposeStop(input, idempotencyKey) {
      const payload = CreateStopProposalRequestSchema.parse(input);
      const data = await postFunction("stop-proposals", payload, {
        "Idempotency-Key": idempotencyKey,
      });
      return CreateStopProposalResponseSchema.parse(data);
    },

    async castVote(input) {
      const payload = CastStopVoteRequestSchema.parse(input);
      const data = await postFunction("stop-votes", payload);
      return CastStopVoteResponseSchema.parse(data);
    },

    async resolveExpiredProposal(proposalId) {
      const payload = ResolveExpiredProposalRequestSchema.parse({
        action: "resolve_expired",
        proposal_id: proposalId,
      });
      const data = await postFunction("stop-proposals", payload);
      return ResolveExpiredProposalResponseSchema.parse(data);
    },

    async retryRouteRecalc(proposalId) {
      const payload = RetryProposalRecalcRequestSchema.parse({
        action: "retry_recalc",
        proposal_id: proposalId,
      });
      const data = await postFunction("stop-proposals", payload);
      return RetryProposalRecalcResponseSchema.parse(data);
    },
  };
}
