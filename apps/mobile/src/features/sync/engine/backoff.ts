export const BACKOFF_BASE_SECONDS = [2, 4, 8, 16, 32] as const;
export const MAX_OUTBOX_ATTEMPTS = BACKOFF_BASE_SECONDS.length;
export const JITTER_RATIO = 0.2;

export type ErrorClassification = "retryable" | "non_retryable";

/**
 * Classifies sync transport/HTTP errors per `contracts/local-storage-and-sync.md`:
 * - Network errors (no HTTP status) and HTTP 5xx (plus 408/429) are retryable.
 * - Client HTTP 4xx errors (e.g. 403, 422) are immediately non-retryable.
 */
export function classifySyncError(status?: number | null): ErrorClassification {
  if (status === null || status === undefined) {
    return "retryable";
  }
  if (status >= 500 || status === 408 || status === 429) {
    return "retryable";
  }
  if (status >= 400 && status < 500) {
    return "non_retryable";
  }
  return "retryable";
}

export interface BackoffOptions {
  /** Injectable RNG returning [0, 1) for deterministic testing. */
  random?: () => number;
  nowMs?: number;
}

/**
 * Computes the next retry timestamp for attempt number (1-indexed).
 * Applies bounded ±20% jitter: delay * (0.8 + random() * 0.4).
 * Returns null when attempts >= MAX_OUTBOX_ATTEMPTS (event should pause).
 */
export function computeBackoffDelayMs(
  attempt: number,
  random: () => number = Math.random,
): number | null {
  if (attempt < 1 || attempt > MAX_OUTBOX_ATTEMPTS) {
    return null;
  }
  const baseSeconds = BACKOFF_BASE_SECONDS[attempt - 1];
  if (baseSeconds === undefined) {
    return null;
  }
  const jitterFactor = 1 - JITTER_RATIO + random() * (JITTER_RATIO * 2);
  return Math.round(baseSeconds * 1000 * jitterFactor);
}

export function computeNextRetryIso(
  attempt: number,
  options: BackoffOptions = {},
): string | null {
  const delayMs = computeBackoffDelayMs(attempt, options.random);
  if (delayMs === null) {
    return null;
  }
  const nowMs = options.nowMs ?? Date.now();
  return new Date(nowMs + delayMs).toISOString();
}
