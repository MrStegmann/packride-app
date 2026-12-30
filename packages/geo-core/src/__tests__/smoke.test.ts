import { describe, expect, it } from "vitest";
import { GEO_CORE_PACKAGE } from "../index.ts";

describe("@packride/geo-core smoke", () => {
  it("exports package identifier", () => {
    expect(GEO_CORE_PACKAGE).toBe("@packride/geo-core");
  });
});
