import { describe, expect, it } from "vitest";
import { VOICE_INTENTS_PACKAGE } from "../index.ts";

describe("@packride/voice-intents smoke", () => {
  it("exports package identifier", () => {
    expect(VOICE_INTENTS_PACKAGE).toBe("@packride/voice-intents");
  });
});
