export const VOICE_INTENTS_PACKAGE = "@packride/voice-intents" as const;

export type ReminderVoiceIntent =
  | "VOTE_YES"
  | "VOTE_NO"
  | "SNOOZE_REMINDER";

/**
 * Lowercases, strips diacritics, and collapses whitespace/punctuation
 * for deterministic offline voice matching (< 100 ms, CONST-AI-001).
 */
export function normalizeVoiceUtterance(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const YES_PHRASES = new Set([
  "si",
  "yes",
  "ok",
  "vale",
  "claro",
  "adelante",
  "aceptar",
  "acepto",
  "confirmar",
  "confirmo",
  "proponer",
  "anadir",
  "anadir parada",
  "parar",
  "vamos",
]);

const NO_PHRASES = new Set([
  "no",
  "cancelar",
  "descartar",
  "omitir",
  "ignorar",
  "rechazar",
  "nada",
  "seguir",
  "continuar",
]);

const SNOOZE_PHRASES = new Set([
  "posponer",
  "pospon",
  "aplazar",
  "mas tarde",
  "luego",
  "despues",
  "recordar luego",
  "recordar mas tarde",
  "en un rato",
  "snooze",
]);

/**
 * Deterministic offline matcher for reminder responses (`Sí` / `No` / `Posponer`).
 * Zero network calls, zero LLM usage (`CONST-AI-001`).
 */
export function matchReminderIntent(utterance: string): ReminderVoiceIntent | null {
  const normalized = normalizeVoiceUtterance(utterance);
  if (!normalized) {
    return null;
  }

  if (SNOOZE_PHRASES.has(normalized)) {
    return "SNOOZE_REMINDER";
  }
  if (YES_PHRASES.has(normalized)) {
    return "VOTE_YES";
  }
  if (NO_PHRASES.has(normalized)) {
    return "VOTE_NO";
  }

  // Secondary word-boundary checks for short natural phrases
  if (
    normalized.includes("posponer") ||
    normalized.includes("mas tarde") ||
    normalized.includes("aplazar") ||
    normalized.includes("snooze")
  ) {
    return "SNOOZE_REMINDER";
  }
  if (/^(si|vale|ok|adelante)\b/.test(normalized)) {
    return "VOTE_YES";
  }
  if (/^(no|cancelar|descartar|omitir)\b/.test(normalized)) {
    return "VOTE_NO";
  }

  return null;
}
