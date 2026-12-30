import { describe, expect, it } from "vitest";
import {
  BACKOFF_BASE_SECONDS,
  classifySyncError,
  computeBackoffDelayMs,
  computeNextRetryIso,
  MAX_OUTBOX_ATTEMPTS,
} from "../engine/backoff.ts";

describe("backoff", () => {
  it("exposes [2, 4, 8, 16, 32] seconds and max 5 attempts", () => {
    expect(BACKOFF_BASE_SECONDS).toEqual([2, 4, 8, 16, 32]);
    expect(MAX_OUTBOX_ATTEMPTS).toBe(5);
  });

  it("computes bounded ±20% jitter for each attempt", () => {
    // random() = 0 -> 0.8x, random() = 0.5 -> 1.0x, random() = 1 -> 1.2x
    expect(computeBackoffDelayMs(1, () => 0)).toBe(1600);
    expect(computeBackoffDelayMs(1, () => 0.5)).toBe(2000);
    expect(computeBackoffDelayMs(1, () => 1)).toBe(2400);

    expect(computeBackoffDelayMs(2, () => 0.5)).toBe(4000);
    expect(computeBackoffDelayMs(3, () => 0.5)).toBe(8000);
    expect(computeBackoffDelayMs(4, () => 0.5)).toBe(16000);
    expect(computeBackoffDelayMs(5, () => 0.5)).toBe(32000);
  });

  it("returns null outside valid attempt bounds (1..5)", () => {
    expect(computeBackoffDelayMs(0)).toBeNull();
    expect(computeBackoffDelayMs(6)).toBeNull();
    expect(computeNextRetryIso(6)).toBeNull();
  });

  it("computes ISO-8601 UTC next_retry_at from injectable nowMs", () => {
    const baseMs = Date.parse("2026-12-30T12:00:00.000Z");
    expect(
      computeNextRetryIso(3, { nowMs: baseMs, random: () => 0.5 }),
    ).toBe("2026-12-30T12:00:08.000Z");
  });

  it("classifies network/5xx/408/429 as retryable and other 4xx as non_retryable", () => {
    expect(classifySyncError(null)).toBe("retryable");
    expect(classifySyncError(undefined)).toBe("retryable");
    expect(classifySyncError(500)).toBe("retryable");
    expect(classifySyncError(503)).toBe("retryable");
    expect(classifySyncError(408)).toBe("retryable");
    expect(classifySyncError(429)).toBe("retryable");

    expect(classifySyncError(400)).toBe("non_retryable");
    expect(classifySyncError(401)).toBe("non_retryable");
    expect(classifySyncError(403)).toBe("non_retryable");
    expect(classifySyncError(422)).toBe("non_retryable");
  });
});
