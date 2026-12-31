export type LogLevel = "debug" | "info" | "warn" | "error";

const SENSITIVE_KEY_NAMES = new Set([
  "authorization",
  "access_token",
  "refresh_token",
  "token",
  "jwt",
  "password",
  "email",
  "apikey",
  "cookie",
  "q",
  "query",
  "lat",
  "lng",
  "latitude",
  "longitude",
]);

const REDACTED = "[REDACTED]";

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_NAMES.has(key.toLowerCase());
}

export function redactSensitive(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === "string") {
    return value
      .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, `Bearer ${REDACTED}`)
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, REDACTED);
  }

  if (typeof value !== "object") {
    return value;
  }

  if (seen.has(value)) {
    return "[CIRCULAR]";
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactSensitive(item, seen));
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactSensitive(value.message, seen),
    };
  }

  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    output[key] = isSensitiveKey(key) ? REDACTED : redactSensitive(entry, seen);
  }
  return output;
}

export interface LogSink {
  log(level: LogLevel, payload: Record<string, unknown>): void;
}

const defaultSink: LogSink = {
  log(level, payload) {
    const serialized = JSON.stringify(payload);
    if (level === "error") {
      console.error(serialized);
    } else if (level === "warn") {
      console.warn(serialized);
    } else {
      console.info(serialized);
    }
  },
};

export function createSafeLogger(sink: LogSink = defaultSink) {
  function emit(level: LogLevel, event: string, context?: Record<string, unknown>) {
    const sanitizedContext = context
      ? (redactSensitive(context) as Record<string, unknown>)
      : {};
    sink.log(level, {
      level,
      event,
      ts: new Date().toISOString(),
      ...sanitizedContext,
    });
  }

  return {
    debug: (event: string, context?: Record<string, unknown>) =>
      emit("debug", event, context),
    info: (event: string, context?: Record<string, unknown>) =>
      emit("info", event, context),
    warn: (event: string, context?: Record<string, unknown>) =>
      emit("warn", event, context),
    error: (event: string, context?: Record<string, unknown>) =>
      emit("error", event, context),
  };
}

export const safeLogger = createSafeLogger();
