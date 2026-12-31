import { describe, expect, it } from "vitest";
import { createSafeLogger, redactSensitive } from "../safe-logger.ts";

describe("safeLogger", () => {
  it("redacts all sensitive keys recursively", () => {
    const input = {
      event: "auth_attempt",
      authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.synthetic.sig",
      access_token: "synthetic-access",
      refresh_token: "synthetic-refresh",
      token: "synthetic-token",
      jwt: "synthetic-jwt",
      password: "SyntheticPassword1!",
      email: "rider@example.test",
      apikey: "synthetic-apikey",
      cookie: "session=abc",
      nested: {
        Password: "NestedPassword",
        safeField: "ok",
        items: [{ email: "nested@example.test", count: 2 }],
      },
    };

    const result = redactSensitive(input) as Record<string, unknown>;
    expect(result.authorization).toBe("[REDACTED]");
    expect(result.access_token).toBe("[REDACTED]");
    expect(result.refresh_token).toBe("[REDACTED]");
    expect(result.token).toBe("[REDACTED]");
    expect(result.jwt).toBe("[REDACTED]");
    expect(result.password).toBe("[REDACTED]");
    expect(result.email).toBe("[REDACTED]");
    expect(result.apikey).toBe("[REDACTED]");
    expect(result.cookie).toBe("[REDACTED]");

    const nested = result.nested as Record<string, unknown>;
    expect(nested.Password).toBe("[REDACTED]");
    expect(nested.safeField).toBe("ok");
    expect(nested.items).toEqual([{ email: "[REDACTED]", count: 2 }]);
  });

  it("redacts Bearer tokens and email addresses inside plain strings and Errors", () => {
    const err = new Error("Failed for rider@example.test with Bearer abc.def.ghi");
    const redactedErr = redactSensitive(err) as { name: string; message: string };
    expect(redactedErr.name).toBe("Error");
    expect(redactedErr.message).toBe("Failed for [REDACTED] with Bearer [REDACTED]");
  });

  it("handles circular references safely", () => {
    const obj: Record<string, unknown> = { ok: true };
    obj.self = obj;
    const redacted = redactSensitive(obj) as Record<string, unknown>;
    expect(redacted.ok).toBe(true);
    expect(redacted.self).toBe("[CIRCULAR]");
  });

  it("emits structured sanitized payloads via sink", () => {
    const captured: Array<{ level: string; payload: Record<string, unknown> }> = [];
    const logger = createSafeLogger({
      log(level, payload) {
        captured.push({ level, payload });
      },
    });

    logger.warn("sync_failed", {
      code: "VALIDATION_ERROR",
      email: "user@example.test",
      token: "secret-token",
    });

    expect(captured).toHaveLength(1);
    const first = captured[0]!;
    expect(first.level).toBe("warn");
    expect(first.payload.event).toBe("sync_failed");
    expect(first.payload.code).toBe("VALIDATION_ERROR");
    expect(first.payload.email).toBe("[REDACTED]");
    expect(first.payload.token).toBe("[REDACTED]");
  });

  it("redacts GPS coordinate keys (lat, lng, latitude, longitude) recursively", () => {
    const input = {
      event: "telemetry_frame_dropped",
      lat: 36.5512,
      lng: -4.611,
      latitude: 36.5512,
      longitude: -4.611,
      seq: 42,
      nested: {
        LAT: 40.4168,
        LNG: -3.7038,
        peer_count: 3,
      },
    };

    const result = redactSensitive(input) as Record<string, unknown>;
    expect(result.lat).toBe("[REDACTED]");
    expect(result.lng).toBe("[REDACTED]");
    expect(result.latitude).toBe("[REDACTED]");
    expect(result.longitude).toBe("[REDACTED]");
    expect(result.seq).toBe(42);

    const nested = result.nested as Record<string, unknown>;
    expect(nested.LAT).toBe("[REDACTED]");
    expect(nested.LNG).toBe("[REDACTED]");
    expect(nested.peer_count).toBe(3);
  });
});
