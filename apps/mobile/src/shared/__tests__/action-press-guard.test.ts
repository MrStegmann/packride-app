import { describe, expect, it, vi } from "vitest";
import { createPressGuard } from "../components/action-press-guard.ts";

describe("createPressGuard", () => {
  it("blocks rapid double-taps within lockMs and allows after cooldown", () => {
    let clock = 1_000;
    const handler = vi.fn();
    const guard = createPressGuard({ lockMs: 400, now: () => clock });

    expect(guard.run(handler)).toBe(true);
    clock += 100;
    expect(guard.run(handler)).toBe(false);
    clock += 299;
    expect(guard.run(handler)).toBe(false);
    clock += 1;
    expect(guard.run(handler)).toBe(true);

    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("blocks re-execution while an async promise is pending", async () => {
    let clock = 1_000;
    let resolveAsync: (() => void) | null = null;
    const handler = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveAsync = resolve;
        }),
    );
    const guard = createPressGuard({ lockMs: 100, now: () => clock });

    expect(guard.run(handler)).toBe(true);
    // Even after lockMs has elapsed, the in-flight promise keeps it locked.
    clock += 5_000;
    expect(guard.run(handler)).toBe(false);
    expect(handler).toHaveBeenCalledTimes(1);

    resolveAsync!();
    await Promise.resolve();
    await Promise.resolve();

    expect(guard.run(handler)).toBe(true);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("allows bypass when disableLock is true", () => {
    const handler = vi.fn();
    const guard = createPressGuard({ disableLock: true, lockMs: 5_000 });

    expect(guard.run(handler)).toBe(true);
    expect(guard.run(handler)).toBe(true);
    expect(guard.run(handler)).toBe(true);
    expect(handler).toHaveBeenCalledTimes(3);
  });
});
