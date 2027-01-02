export interface PressGuardOptions {
  lockMs?: number;
  disableLock?: boolean;
  now?: () => number;
}

export interface PressGuard {
  /**
   * Executes `handler` unless locked by a recent tap or an in-flight async promise.
   * Returns `true` if `handler` was invoked, `false` if suppressed.
   */
  run(handler: () => unknown): boolean;
  reset(): void;
}

export const DEFAULT_PRESS_LOCK_MS = 400;

/**
 * Synchronous anti-reentrancy guard for Pressable handlers (C-03).
 * Prevents burst multi-clicks during JS thread stalls or pending async actions.
 */
export function createPressGuard(options: PressGuardOptions = {}): PressGuard {
  const lockMs = options.lockMs ?? DEFAULT_PRESS_LOCK_MS;
  const disableLock = Boolean(options.disableLock);
  const now = options.now ?? (() => Date.now());

  let lastAcceptedAt = 0;
  let inFlightPromise = false;

  return {
    run(handler) {
      if (disableLock) {
        handler();
        return true;
      }

      const timestamp = now();
      if (inFlightPromise) {
        return false;
      }
      if (lastAcceptedAt > 0 && timestamp - lastAcceptedAt < lockMs) {
        return false;
      }

      lastAcceptedAt = timestamp;
      const result = handler();

      if (
        result !== null &&
        (typeof result === "object" || typeof result === "function") &&
        typeof (result as PromiseLike<unknown>).then === "function"
      ) {
        inFlightPromise = true;
        Promise.resolve(result).finally(() => {
          inFlightPromise = false;
        });
      }

      return true;
    },

    reset() {
      lastAcceptedAt = 0;
      inFlightPromise = false;
    },
  };
}
