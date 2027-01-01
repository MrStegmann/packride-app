import { describe, expect, it, vi } from "vitest";
import { createReminderSpeaker } from "../services/reminder-speaker.ts";

describe("createReminderSpeaker", () => {
  it("speaks via injected local synthesizer when enabled", () => {
    const speak = vi.fn();
    const speaker = createReminderSpeaker({
      isEnabled: () => true,
      synthesizer: { speak },
      language: "es-ES",
    });

    speaker.speak("  Nivel de combustible bajo.  ");
    expect(speak).toHaveBeenCalledTimes(1);
    expect(speak).toHaveBeenCalledWith("Nivel de combustible bajo.", {
      language: "es-ES",
    });
  });

  it("suppresses speech when tts_feedback preference is disabled", () => {
    const speak = vi.fn();
    const speaker = createReminderSpeaker({
      isEnabled: () => false,
      synthesizer: { speak },
    });

    speaker.speak("Hora de descansar.");
    expect(speak).not.toHaveBeenCalled();
  });

  it("ignores blank utterances and safely no-ops without synthesizer", () => {
    const speak = vi.fn();
    const withSynth = createReminderSpeaker({
      isEnabled: () => true,
      synthesizer: { speak },
    });
    withSynth.speak("   ");
    expect(speak).not.toHaveBeenCalled();

    const withoutSynth = createReminderSpeaker({
      isEnabled: () => true,
      synthesizer: null,
    });
    expect(() => withoutSynth.speak("Prueba")).not.toThrow();
  });
});
