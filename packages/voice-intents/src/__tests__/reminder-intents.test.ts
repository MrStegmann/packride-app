import { describe, expect, it } from "vitest";
import {
  matchReminderIntent,
  normalizeVoiceUtterance,
} from "../index.ts";

describe("normalizeVoiceUtterance", () => {
  it("strips accents, lowercases, and collapses whitespace", () => {
    expect(normalizeVoiceUtterance("  ¡Sí, más tarde!  ")).toBe("si mas tarde");
  });
});

describe("matchReminderIntent", () => {
  it("matches YES intents including accented Spanish variants", () => {
    expect(matchReminderIntent("Sí")).toBe("VOTE_YES");
    expect(matchReminderIntent("si!")).toBe("VOTE_YES");
    expect(matchReminderIntent("Vale")).toBe("VOTE_YES");
    expect(matchReminderIntent("sí, parar ahora")).toBe("VOTE_YES");
    expect(matchReminderIntent("confirmar")).toBe("VOTE_YES");
  });

  it("matches NO intents", () => {
    expect(matchReminderIntent("No")).toBe("VOTE_NO");
    expect(matchReminderIntent("Descartar")).toBe("VOTE_NO");
    expect(matchReminderIntent("no gracias")).toBe("VOTE_NO");
    expect(matchReminderIntent("cancelar")).toBe("VOTE_NO");
  });

  it("matches SNOOZE intents", () => {
    expect(matchReminderIntent("Posponer")).toBe("SNOOZE_REMINDER");
    expect(matchReminderIntent("más tarde")).toBe("SNOOZE_REMINDER");
    expect(matchReminderIntent("recuérdamelo más tarde")).toBe("SNOOZE_REMINDER");
    expect(matchReminderIntent("aplazar")).toBe("SNOOZE_REMINDER");
  });

  it("returns null for empty or unrecognized input", () => {
    expect(matchReminderIntent("")).toBeNull();
    expect(matchReminderIntent("   ")).toBeNull();
    expect(matchReminderIntent("pon música")).toBeNull();
  });

  it("executes deterministically well under 100 ms", () => {
    const start = performance.now();
    for (let i = 0; i < 100; i++) {
      matchReminderIntent("Sí");
      matchReminderIntent("No");
      matchReminderIntent("Más tarde");
    }
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(100);
  });
});
