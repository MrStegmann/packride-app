import { describe, expect, it } from "vitest";
import {
  matchNearestStopIntent,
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

describe("matchNearestStopIntent", () => {
  it("matches PROPOSE_NEXT_FUEL before PROPOSE_FUEL", () => {
    expect(matchNearestStopIntent("Siguiente gasolinera")).toBe(
      "PROPOSE_NEXT_FUEL",
    );
    expect(matchNearestStopIntent("próxima gasolinera")).toBe(
      "PROPOSE_NEXT_FUEL",
    );
    expect(matchNearestStopIntent("otra estación")).toBe("PROPOSE_NEXT_FUEL");
  });

  it("matches PROPOSE_FUEL", () => {
    expect(matchNearestStopIntent("Gasolinera")).toBe("PROPOSE_FUEL");
    expect(matchNearestStopIntent("quiero repostar")).toBe("PROPOSE_FUEL");
    expect(matchNearestStopIntent("combustible")).toBe("PROPOSE_FUEL");
  });

  it("matches PROPOSE_RESTAURANT", () => {
    expect(matchNearestStopIntent("Restaurante")).toBe("PROPOSE_RESTAURANT");
    expect(matchNearestStopIntent("parar a comer")).toBe("PROPOSE_RESTAURANT");
    expect(matchNearestStopIntent("cafetería")).toBe("PROPOSE_RESTAURANT");
  });

  it("matches PROPOSE_REST_AREA", () => {
    expect(matchNearestStopIntent("Área de descanso")).toBe(
      "PROPOSE_REST_AREA",
    );
    expect(matchNearestStopIntent("descansar")).toBe("PROPOSE_REST_AREA");
  });

  it("returns null for empty or unrelated input", () => {
    expect(matchNearestStopIntent("")).toBeNull();
    expect(matchNearestStopIntent("subir volumen")).toBeNull();
  });

  it("executes deterministically well under 100 ms", () => {
    const start = performance.now();
    for (let i = 0; i < 100; i++) {
      matchNearestStopIntent("gasolinera");
      matchNearestStopIntent("siguiente gasolinera");
      matchNearestStopIntent("restaurante");
      matchNearestStopIntent("área de descanso");
    }
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(100);
  });
});
