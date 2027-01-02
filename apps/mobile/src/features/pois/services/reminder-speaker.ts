import type { ReminderSpeaker } from "../store/use-pois-store.ts";

export interface LocalSpeechSynthesizer {
  speak(text: string, options?: { language?: string }): void;
}

export interface CreateReminderSpeakerOptions {
  /** Gates spoken output on the user's `preferences.tts_feedback` setting. */
  isEnabled: () => boolean;
  /** Optional injected synthesizer (for deterministic tests or custom engines). */
  synthesizer?: LocalSpeechSynthesizer | null;
  /** BCP-47 language tag (defaults to Spanish `es-ES`). */
  language?: string;
}

function tryLoadExpoSpeech(): LocalSpeechSynthesizer | null {
  try {
    // Dynamic lookup avoids hard-failing when `expo-speech` is not linked in headless tests.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("expo-speech") as Partial<LocalSpeechSynthesizer> | null;
    if (mod && typeof mod.speak === "function") {
      return {
        speak: (text, options) => {
          mod.speak!(text, options);
        },
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Creates a decoupled local TTS speaker respecting `preferences.tts_feedback` (`CONST-AI-001`).
 * Never calls cloud TTS APIs; uses an injected synthesizer or local `expo-speech` when available.
 */
export function createReminderSpeaker(
  options: CreateReminderSpeakerOptions,
): ReminderSpeaker {
  const language = options.language ?? "es-ES";
  const resolvedSynth =
    options.synthesizer !== undefined ? options.synthesizer : tryLoadExpoSpeech();

  return {
    speak(text: string) {
      if (!options.isEnabled()) {
        return;
      }
      const trimmed = text.trim();
      if (trimmed.length === 0) {
        return;
      }
      resolvedSynth?.speak(trimmed, { language });
    },
  };
}
