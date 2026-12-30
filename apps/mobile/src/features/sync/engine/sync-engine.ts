import type { OutboxEventDTO } from "@packride/shared-types";
import { safeLogger } from "../../../shared/safe-logger.ts";
import type { LocalRepository } from "../db/local-repository.ts";
import {
  classifySyncError,
  computeNextRetryIso,
  MAX_OUTBOX_ATTEMPTS,
} from "./backoff.ts";

export interface SyncTransportResult {
  ok: boolean;
  status?: number | null;
  errorCode?: string | null;
}

export type SyncTransport = (event: OutboxEventDTO) => Promise<SyncTransportResult>;

export interface SyncEngineCallbacks {
  onWarning?: (errorCode: string) => void;
  onPausedChange?: (isPaused: boolean) => void;
}

export interface SyncEngineOptions {
  localRepo: LocalRepository;
  transport: SyncTransport;
  callbacks?: SyncEngineCallbacks;
  now?: () => number;
  random?: () => number;
}

export interface SyncFlushSummary {
  processed: number;
  succeeded: number;
  retried: number;
  paused: number;
  failed: number;
  skipped: number;
}

function isDueForRetry(event: OutboxEventDTO, nowMs: number): boolean {
  if (!event.next_retry_at) {
    return true;
  }
  return Date.parse(event.next_retry_at) <= nowMs;
}

/**
 * Processes the persistent SQLite `outbox` queue FIFO with:
 * - exponential backoff + ±20% jitter (2 -> 4 -> 8 -> 16 -> 32s, max 5 attempts),
 * - automatic transition to `paused` after 5 retryable failures,
 * - immediate non-blocking `failed` transition on HTTP 4xx errors,
 * - automatic resume on reconnect or app open.
 */
export class SyncEngine {
  private readonly localRepo: LocalRepository;
  private readonly transport: SyncTransport;
  private readonly callbacks: SyncEngineCallbacks;
  private readonly now: () => number;
  private readonly random: () => number;

  constructor(options: SyncEngineOptions) {
    this.localRepo = options.localRepo;
    this.transport = options.transport;
    this.callbacks = options.callbacks ?? {};
    this.now = options.now ?? Date.now;
    this.random = options.random ?? Math.random;
  }

  async resumePaused(): Promise<void> {
    const events = await this.localRepo.listOutboxEvents();
    const nowIso = new Date(this.now()).toISOString();
    let resumedAny = false;

    for (const event of events) {
      if (event.status === "paused") {
        await this.localRepo.updateOutboxEvent({
          ...event,
          status: "pending",
          attempts: 0,
          next_retry_at: null,
          updated_at: nowIso,
        });
        resumedAny = true;
      }
    }

    if (resumedAny) {
      this.callbacks.onPausedChange?.(false);
    }
  }

  async flush(): Promise<SyncFlushSummary> {
    const summary: SyncFlushSummary = {
      processed: 0,
      succeeded: 0,
      retried: 0,
      paused: 0,
      failed: 0,
      skipped: 0,
    };

    const events = await this.localRepo.listOutboxEvents();
    const nowMs = this.now();
    let anyPaused = false;

    for (const event of events) {
      if (event.status === "failed") {
        summary.skipped += 1;
        continue;
      }

      if (event.status === "paused") {
        anyPaused = true;
        summary.skipped += 1;
        continue;
      }

      if (event.status === "retrying" && !isDueForRetry(event, nowMs)) {
        summary.skipped += 1;
        continue;
      }

      summary.processed += 1;
      const result = await this.transport(event);
      const updatedIso = new Date(this.now()).toISOString();

      if (result.ok) {
        await this.localRepo.removeOutboxEvent(event.id);
        summary.succeeded += 1;
        continue;
      }

      const errorCode =
        result.errorCode ?? (result.status ? `HTTP_${result.status}` : "NETWORK_ERROR");
      const classification = classifySyncError(result.status);

      if (classification === "non_retryable") {
        await this.localRepo.updateOutboxEvent({
          ...event,
          status: "failed",
          next_retry_at: null,
          last_error_code: errorCode,
          updated_at: updatedIso,
        });
        summary.failed += 1;
        safeLogger.warn("outbox_event_failed_non_retryable", {
          entity_type: event.entity_type,
          operation: event.operation,
          error_code: errorCode,
        });
        this.callbacks.onWarning?.(errorCode);
        continue;
      }

      const nextAttempts = event.attempts + 1;
      if (nextAttempts >= MAX_OUTBOX_ATTEMPTS) {
        await this.localRepo.updateOutboxEvent({
          ...event,
          status: "paused",
          attempts: MAX_OUTBOX_ATTEMPTS,
          next_retry_at: null,
          last_error_code: errorCode,
          updated_at: updatedIso,
        });
        summary.paused += 1;
        anyPaused = true;
        safeLogger.warn("outbox_event_paused_max_attempts", {
          entity_type: event.entity_type,
          error_code: errorCode,
        });
        continue;
      }

      const nextRetryAt = computeNextRetryIso(nextAttempts, {
        random: this.random,
        nowMs: this.now(),
      });
      await this.localRepo.updateOutboxEvent({
        ...event,
        status: "retrying",
        attempts: nextAttempts,
        next_retry_at: nextRetryAt,
        last_error_code: errorCode,
        updated_at: updatedIso,
      });
      summary.retried += 1;
    }

    this.callbacks.onPausedChange?.(anyPaused);
    return summary;
  }
}

/**
 * Pure LWW comparator returning the newer entity by ISO-8601 UTC `updated_at`.
 * Deterministic tie-breaker: prefers `remote` when timestamps are equal.
 */
export function pickLatestLww<T extends { updated_at: string }>(
  local: T,
  remote: T,
): T {
  const localMs = Date.parse(local.updated_at);
  const remoteMs = Date.parse(remote.updated_at);
  if (localMs > remoteMs) {
    return local;
  }
  return remote;
}
