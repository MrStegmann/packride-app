import { handleAccountDelete, type AccountDeleteDeps } from "./index.ts";
import { createSafeLogger } from "../_shared/safe-logger.ts";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

function createFakeDeps(overrides: Partial<AccountDeleteDeps> = {}) {
  const completedKeys = new Set<string>();
  const logs: Array<Record<string, unknown>> = [];
  const logger = createSafeLogger({
    log(_level, payload) {
      logs.push(payload);
    },
  });

  const deps: AccountDeleteDeps = {
    verifyUserJwt: async (token) =>
      token === "valid-jwt" ? "11111111-1111-4111-8111-111111111111" : null,
    hasCompletedIdempotencyKey: async (key) => completedKeys.has(key),
    recordCompletedIdempotencyKey: async (key) => {
      completedKeys.add(key);
    },
    anonymizeTripLogs: async () => 3,
    deleteAuthUser: async () => ({ alreadyDeleted: false }),
    logger,
    nowIso: () => "2026-12-30T14:30:00.000Z",
    ...overrides,
  };

  return { deps, completedKeys, logs };
}

Deno.test("account-delete returns 401 UNAUTHORIZED without Authorization header", async () => {
  const { deps } = createFakeDeps();
  const res = await handleAccountDelete(
    new Request("https://example.test/functions/v1/account-delete", {
      method: "POST",
    }),
    deps,
  );
  assert(res.status === 401, `expected 401, got ${res.status}`);
  const body = await res.json();
  assert(body.error.code === "UNAUTHORIZED", "expected UNAUTHORIZED error code");
});

Deno.test("account-delete returns 422 VALIDATION_ERROR on invalid Idempotency-Key", async () => {
  const { deps } = createFakeDeps();
  const res = await handleAccountDelete(
    new Request("https://example.test/functions/v1/account-delete", {
      method: "POST",
      headers: {
        Authorization: "Bearer valid-jwt",
        "Idempotency-Key": "not-a-uuid-v4",
      },
    }),
    deps,
  );
  assert(res.status === 422, `expected 422, got ${res.status}`);
  const body = await res.json();
  assert(body.error.code === "VALIDATION_ERROR", "expected VALIDATION_ERROR");
});

Deno.test("account-delete deletes idempotently and never leaks secrets in logs", async () => {
  const { deps, logs } = createFakeDeps();
  const idempotencyKey = "55555555-5555-4555-8555-555555555555";

  const first = await handleAccountDelete(
    new Request("https://example.test/functions/v1/account-delete", {
      method: "POST",
      headers: {
        Authorization: "Bearer valid-jwt",
        "Idempotency-Key": idempotencyKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    }),
    deps,
  );
  assert(first.status === 200, `expected 200, got ${first.status}`);
  const firstBody = await first.json();
  assert(firstBody.deleted === true, "deleted should be true");
  assert(firstBody.already_deleted === false, "first call already_deleted should be false");
  assert(firstBody.anonymized_trip_logs === 3, "expected 3 anonymized trip logs");

  const second = await handleAccountDelete(
    new Request("https://example.test/functions/v1/account-delete", {
      method: "POST",
      headers: {
        Authorization: "Bearer expired-after-delete",
        "Idempotency-Key": idempotencyKey,
      },
    }),
    deps,
  );
  assert(second.status === 200, `expected 200 on replay, got ${second.status}`);
  const secondBody = await second.json();
  assert(secondBody.deleted === true, "deleted should be true on replay");
  assert(secondBody.already_deleted === true, "replay already_deleted should be true");
  assert(secondBody.anonymized_trip_logs === 0, "replay anonymized_trip_logs should be 0");

  const serializedLogs = JSON.stringify(logs);
  assert(!serializedLogs.includes("valid-jwt"), "JWT must not appear in logs");
  assert(!serializedLogs.includes("expired-after-delete"), "JWT must not appear in logs");
});
