import type { ReminderState } from "./reminder-engine.ts";

export type OfflineVoiceUtteranceHandler = (utterance: string) => void;

export interface OfflineVoiceInputAdapter {
  /** Registers a listener for locally recognized voice utterances (e.g. BT HFP / mic in FEAT-009). */
  subscribe(handler: OfflineVoiceUtteranceHandler): () => void;
  /** Emits a recognized utterance to all active subscribers. */
  emit(utterance: string): void;
}

/**
 * Creates a decoupled local voice-input hub (`CONST-AI-001`).
 * Never sends audio or text to the cloud; acts as the bridge between future
 * native offline speech capture (`FEAT-009`) and the POI / reminder store actions.
 */
export function createOfflineVoiceInputAdapter(): OfflineVoiceInputAdapter {
  const listeners = new Set<OfflineVoiceUtteranceHandler>();
  return {
    subscribe(handler) {
      listeners.add(handler);
      return () => {
        listeners.delete(handler);
      };
    },
    emit(utterance) {
      const trimmed = utterance.trim();
      if (trimmed.length === 0) {
        return;
      }
      for (const listener of listeners) {
        listener(trimmed);
      }
    },
  };
}

export interface DispatchOfflineVoiceInput {
  utterance: string;
  reminderStatus: ReminderState["status"];
  onReminderVoice: (utterance: string) => Promise<boolean> | boolean;
  onNearestStopVoice: (utterance: string) => Promise<boolean> | boolean;
}

export type OfflineVoiceDispatchTarget =
  | "reminder"
  | "nearest_stop"
  | "ignored";

/**
 * Routes a single offline utterance with 1:1 parity to touch controls:
 * - While a reminder banner is active (`alert_shown`), prioritizes reminder intents
 *   (`Sí` / `No` / `Posponer`) and falls back to nearest-stop intents if unmatched.
 * - Otherwise routes directly to nearest-stop intents (`fuel`, `next_fuel`,
 *   `restaurant`, `rest_area`).
 */
export async function dispatchOfflineVoiceUtterance(
  input: DispatchOfflineVoiceInput,
): Promise<OfflineVoiceDispatchTarget> {
  if (input.reminderStatus === "alert_shown") {
    const handledReminder = await input.onReminderVoice(input.utterance);
    if (handledReminder) {
      return "reminder";
    }
  }
  const handledStop = await input.onNearestStopVoice(input.utterance);
  return handledStop ? "nearest_stop" : "ignored";
}
