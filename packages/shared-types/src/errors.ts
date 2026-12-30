import { z } from "zod";

export const ERROR_HTTP_STATUS = {
  UNAUTHORIZED: 401,
  FORBIDDEN_NOT_LEADER: 403,
  FORBIDDEN_COPILOT_VOTE: 403,
  LEADER_CHANGE_BLOCKED_DRIVING: 409,
  COPILOT_LIMIT_REACHED: 409,
  PROPOSAL_ALREADY_CLOSED: 409,
  INVALID_ROUTE_TRANSITION: 409,
  VALIDATION_ERROR: 422,
  GEO_OUT_OF_COVERAGE: 422,
  RATE_LIMITED: 429,
  UPSTREAM_ROUTING_ERROR: 502,
  UPSTREAM_TIMEOUT: 504,
} as const;

export type ErrorCode = keyof typeof ERROR_HTTP_STATUS;
export type ErrorHttpStatus = (typeof ERROR_HTTP_STATUS)[ErrorCode];

export const ErrorCodeSchema = z.enum([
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
  "UPSTREAM_ROUTING_ERROR",
  "UPSTREAM_TIMEOUT",
]);

export const ErrorResponseSchema = z.object({
  error: z.object({
    code: ErrorCodeSchema,
    message: z.string().min(1, "Error message must not be empty."),
    details: z.record(z.string(), z.unknown()).default({}),
  }),
});

export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;

export function createErrorResponse(
  code: ErrorCode,
  message: string,
  details: Record<string, unknown> = {},
): ErrorResponse {
  return ErrorResponseSchema.parse({
    error: {
      code,
      message,
      details,
    },
  });
}

export function getErrorHttpStatus(code: ErrorCode): ErrorHttpStatus {
  return ERROR_HTTP_STATUS[code];
}
