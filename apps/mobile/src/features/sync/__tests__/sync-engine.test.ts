import { describe, expect, it, vi } from "vitest";
import type { OutboxEventDTO } from "@packride/shared-types";
import type { LocalRepository } from "../db/local-repository.ts";
import { pickLatestLww, SyncEngine } from "../engine/sync-engine.ts";

function createInMemoryOutboxRepo(initial: OutboxEventDTO[]) {
  const map = new Map<string, OutboxEventDTO>(
    initial.map((e) => [e.id, { ...e }]),
  );

  const repo = {
    async listOutboxEvents() {
      return [...map.values()].sort((a, b) =>
        a.created_at.localeCompare(b.created_at),
      );
    },
    async updateOutboxEvent(event: OutboxEventDTO) {
      map.set(event.id, { ...event });
    },
    async removeOutboxEvent(id: string) {
      map.delete(id);
    },
  } as unknown as LocalRepository;

  return { repo, map };
}

function makeEvent(id: string, createdAt = "2026-12-30T12:00:00.000Z"): OutboxEventDTO {
  return {
    id,
    entity_type: "vehicle",
    entity_id: "11111111-1111-4111-8111-111111111111",
    operation: "upsert",
    payload: { model_name: "MT-07" },
    status: "pending",
    attempts: 0,
    next_retry_at: null,
    last_error_code: null,
    created_at: createdAt,
    updated_at: createdAt,
  };
}

describe("SyncEngine", () => {
  it("removes event from outbox on success", async () => {
    const evt = makeEvent("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1");
    const { repo, map } = createInMemoryOutboxRepo([evt]);
    const engine = new SyncEngine({
      localRepo: repo,
      transport: async () => ({ ok: true }),
    });

    const summary = await engine.flush();
    expect(summary.succeeded).toBe(1);
    expect(map.size).toBe(0);
  });

  it("retries up to 5 times with backoff and transitions to paused, then resumes", async () => {
    const evt = makeEvent("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2");
    const { repo, map } = createInMemoryOutboxRepo([evt]);
    let nowMs = Date.parse("2026-12-30T12:00:00.000Z");
    const onPausedChange = vi.fn();

    const engine = new SyncEngine({
      localRepo: repo,
      transport: async () => ({ ok: false, status: 503, errorCode: "UPSTREAM_ERROR" }),
      callbacks: { onPausedChange },
      now: () => nowMs,
      random: () => 0.5,
    });

    // Attempts 1..4 -> retrying
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const s = await engine.flush();
      expect(s.retried).toBe(1);
      const current = map.get(evt.id)!;
      expect(current.status).toBe("retrying");
      expect(current.attempts).toBe(attempt);
      // Skipping before next_retry_at
      const skipped = await engine.flush();
      expect(skipped.skipped).toBe(1);
      nowMs = Date.parse(current.next_retry_at!);
    }

    // Attempt 5 -> paused
    const fifth = await engine.flush();
    expect(fifth.paused).toBe(1);
    expect(map.get(evt.id)!.status).toBe("paused");
    expect(onPausedChange).toHaveBeenLastCalledWith(true);

    // Resume on reconnect resets paused events to pending
    await engine.resumePaused();
    expect(map.get(evt.id)!.status).toBe("pending");
    expect(map.get(evt.id)!.attempts).toBe(0);
    expect(onPausedChange).toHaveBeenLastCalledWith(false);
  });

  it("marks 4xx errors as failed immediately without blocking subsequent events", async () => {
    const evt1 = makeEvent(
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3",
      "2026-12-30T12:00:00.000Z",
    );
    const evt2 = makeEvent(
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4",
      "2026-12-30T12:00:01.000Z",
    );
    const { repo, map } = createInMemoryOutboxRepo([evt1, evt2]);
    const onWarning = vi.fn();

    const engine = new SyncEngine({
      localRepo: repo,
      transport: async (e) =>
        e.id === evt1.id
          ? { ok: false, status: 422, errorCode: "VALIDATION_ERROR" }
          : { ok: true },
      callbacks: { onWarning },
    });

    const summary = await engine.flush();
    expect(summary.failed).toBe(1);
    expect(summary.succeeded).toBe(1);
    expect(map.get(evt1.id)?.status).toBe("failed");
    expect(map.has(evt2.id)).toBe(false);
    expect(onWarning).toHaveBeenCalledWith("VALIDATION_ERROR");

    // Failed event stays skipped on next flush
    const next = await engine.flush();
    expect(next.skipped).toBe(1);
    expect(next.processed).toBe(0);
  });
});

describe("pickLatestLww", () => {
  it("picks the newer UTC timestamp and breaks ties in favor of remote", () => {
    const older = { updated_at: "2026-12-30T10:00:00.000Z", label: "older" };
    const newer = { updated_at: "2026-12-30T12:00:00.000Z", label: "newer" };
    const tieLocal = { updated_at: "2026-12-30T12:00:00.000Z", label: "local" };
    const tieRemote = { updated_at: "2026-12-30T12:00:00.000Z", label: "remote" };

    expect(pickLatestLww(newer, older)).toBe(newer);
    expect(pickLatestLww(older, newer)).toBe(newer);
    expect(pickLatestLww(tieLocal, tieRemote)).toBe(tieRemote);
  });
});
