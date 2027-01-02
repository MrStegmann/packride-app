import { describe, expect, it, vi } from "vitest";
import {
  createOfflineVoiceInputAdapter,
  dispatchOfflineVoiceUtterance,
} from "../services/offline-voice-adapter.ts";

describe("offline-voice-adapter", () => {
  it("broadcasts trimmed utterances to active subscribers and unsubscribes cleanly", () => {
    const adapter = createOfflineVoiceInputAdapter();
    const received: string[] = [];
    const unsubscribe = adapter.subscribe((text) => received.push(text));

    adapter.emit("   ");
    adapter.emit("  sí  ");
    unsubscribe();
    adapter.emit("no");

    expect(received).toEqual(["sí"]);
  });

  it("prioritizes reminder intents while alert_shown and falls back to nearest-stop intents", async () => {
    const onReminderVoice = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const onNearestStopVoice = vi.fn().mockResolvedValue(true);

    const first = await dispatchOfflineVoiceUtterance({
      utterance: "sí",
      reminderStatus: "alert_shown",
      onReminderVoice,
      onNearestStopVoice,
    });
    expect(first).toBe("reminder");
    expect(onNearestStopVoice).not.toHaveBeenCalled();

    const second = await dispatchOfflineVoiceUtterance({
      utterance: "gasolinera",
      reminderStatus: "alert_shown",
      onReminderVoice,
      onNearestStopVoice,
    });
    expect(second).toBe("nearest_stop");
    expect(onNearestStopVoice).toHaveBeenCalledWith("gasolinera");
  });

  it("routes directly to nearest-stop intents when no reminder is shown", async () => {
    const onReminderVoice = vi.fn();
    const onNearestStopVoice = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    expect(
      await dispatchOfflineVoiceUtterance({
        utterance: "hola",
        reminderStatus: "idle",
        onReminderVoice,
        onNearestStopVoice,
      }),
    ).toBe("ignored");
    expect(onReminderVoice).not.toHaveBeenCalled();

    expect(
      await dispatchOfflineVoiceUtterance({
        utterance: "siguiente gasolinera",
        reminderStatus: "idle",
        onReminderVoice,
        onNearestStopVoice,
      }),
    ).toBe("nearest_stop");
  });
});
