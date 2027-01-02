export const VOICE_INTENTS_PACKAGE = "@packride/voice-intents" as const;

export type ReminderVoiceIntent =
  | "VOTE_YES"
  | "VOTE_NO"
  | "SNOOZE_REMINDER";

export type NearestStopVoiceIntent =
  | "PROPOSE_FUEL"
  | "PROPOSE_NEXT_FUEL"
  | "PROPOSE_RESTAURANT"
  | "PROPOSE_REST_AREA";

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

const NEXT_FUEL_PATTERNS = [
  "siguiente gasolinera",
  "proxima gasolinera",
  "segunda gasolinera",
  "otra gasolinera",
  "gasolinera siguiente",
  "gasolinera alternativa",
  "next fuel",
  "second fuel",
  "siguiente estacion",
  "otra estacion",
];

const FUEL_PATTERNS = [
  "gasolinera",
  "repostar",
  "combustible",
  "gasolina",
  "diesel",
  "estacion de servicio",
  "fuel",
];

const RESTAURANT_PATTERNS = [
  "restaurante",
  "comer",
  "comida",
  "cenar",
  "almorzar",
  "bar",
  "cafeteria",
  "cafe",
  "restaurant",
];

const REST_AREA_PATTERNS = [
  "area de descanso",
  "descanso",
  "descansar",
  "parar a descansar",
  "area descanso",
  "rest area",
  "merendero",
];

/**
 * Deterministic offline matcher for the **Próxima Parada Más Cercana** widget
 * (`fuel`, `next_fuel`, `restaurant`, `rest_area`).
 * Guarantees 1:1 parity with widget touch buttons (`CONST-AI-001`, `< 100 ms`).
 */
export function matchNearestStopIntent(
  utterance: string,
): NearestStopVoiceIntent | null {
  const normalized = normalizeVoiceUtterance(utterance);
  if (!normalized) {
    return null;
  }

  // Check `next_fuel` BEFORE `fuel` so "siguiente gasolinera" never maps to `PROPOSE_FUEL`.
  if (NEXT_FUEL_PATTERNS.some((phrase) => normalized.includes(phrase))) {
    return "PROPOSE_NEXT_FUEL";
  }
  if (FUEL_PATTERNS.some((phrase) => normalized.includes(phrase))) {
    return "PROPOSE_FUEL";
  }
  if (RESTAURANT_PATTERNS.some((phrase) => normalized.includes(phrase))) {
    return "PROPOSE_RESTAURANT";
  }
  if (REST_AREA_PATTERNS.some((phrase) => normalized.includes(phrase))) {
    return "PROPOSE_REST_AREA";
  }

  return null;
}
