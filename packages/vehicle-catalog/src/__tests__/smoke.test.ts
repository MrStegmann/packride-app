import { describe, expect, it } from "vitest";
import { VEHICLE_CATALOG_PACKAGE } from "../index.ts";

describe("@packride/vehicle-catalog smoke", () => {
  it("exports package identifier", () => {
    expect(VEHICLE_CATALOG_PACKAGE).toBe("@packride/vehicle-catalog");
  });
});
