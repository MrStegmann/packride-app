import { createSafeLogger, redactSensitive } from "./safe-logger.ts";

function assertEqual(actual: unknown, expected: unknown, message?: string): void {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) {
    throw new Error(`${message ?? "Assertion failed"}: expected ${b}, got ${a}`);
  }
}

Deno.test("redactSensitive redacts all sensitive keys recursively", () => {
  const result = redactSensitive({
    authorization: "Bearer synthetic.jwt.sig",
    access_token: "synthetic-access",
    refresh_token: "synthetic-refresh",
    token: "synthetic-token",
    jwt: "synthetic-jwt",
    password: "SyntheticPassword1!",
    email: "rider@example.test",
    apikey: "synthetic-apikey",
    cookie: "session=abc",
    nested: {
      safe: "visible",
      email: "nested@example.test",
    },
  }) as Record<string, unknown>;

  for (const key of [
    "authorization",
    "access_token",
    "refresh_token",
    "token",
    "jwt",
    "password",
    "email",
    "apikey",
    "cookie",
  ]) {
    assertEqual(result[key], "[REDACTED]", `key ${key}`);
  }

  assertEqual(result.nested, { safe: "visible", email: "[REDACTED]" });
});

Deno.test("createSafeLogger strips secrets from emitted events", () => {
  const entries: Array<Record<string, unknown>> = [];
  const logger = createSafeLogger({
    log(_level, payload) {
      entries.push(payload);
    },
  });

  logger.error("account_delete_error", {
    status: 500,
    authorization: "Bearer secret",
    email: "synthetic@example.test",
  });

  assertEqual(entries.length, 1);
  assertEqual(entries[0].authorization, "[REDACTED]");
  assertEqual(entries[0].email, "[REDACTED]");
  assertEqual(entries[0].status, 500);
});
