import { describe, expect, it, vi } from "vitest";

vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => undefined),
  deleteItemAsync: vi.fn(async () => undefined),
}));

import {
  createSecureStorageAdapter,
  type SecureStoreBackend,
} from "../services/secure-storage.ts";

function createMemoryBackend(): {
  backend: SecureStoreBackend;
  store: Map<string, string>;
} {
  const store = new Map<string, string>();
  const backend: SecureStoreBackend = {
    async getItemAsync(key) {
      return store.get(key) ?? null;
    },
    async setItemAsync(key, value) {
      store.set(key, value);
    },
    async deleteItemAsync(key) {
      store.delete(key);
    },
  };
  return { backend, store };
}

describe("secureStorageAdapter", () => {
  it("writes, reads, and removes small single-key values", async () => {
    const { backend, store } = createMemoryBackend();
    const adapter = createSecureStorageAdapter(backend, 1800);

    await adapter.setItem("session", "small-value");
    expect(store.size).toBe(1);
    expect(await adapter.getItem("session")).toBe("small-value");

    await adapter.removeItem("session");
    expect(store.size).toBe(0);
    expect(await adapter.getItem("session")).toBeNull();
  });

  it("chunks values exceeding maxChunkBytes and reconstructs identically", async () => {
    const { backend, store } = createMemoryBackend();
    const adapter = createSecureStorageAdapter(backend, 100);
    const largeValue = "a".repeat(260) + "🏍️".repeat(10);

    await adapter.setItem("session", largeValue);
    expect(store.has("session")).toBe(false);
    expect(store.has("session__chunk_count")).toBe(true);
    expect(await adapter.getItem("session")).toBe(largeValue);

    await adapter.removeItem("session");
    expect(store.size).toBe(0);
  });

  it("cleans up orphaned chunks when overwriting with a smaller value", async () => {
    const { backend, store } = createMemoryBackend();
    const adapter = createSecureStorageAdapter(backend, 50);

    await adapter.setItem("session", "x".repeat(220));
    expect(store.get("session__chunk_count")).toBe("5");

    await adapter.setItem("session", "y".repeat(90));
    expect(store.get("session__chunk_count")).toBe("2");
    expect(store.has("session__chunk_2")).toBe(false);
    expect(store.has("session__chunk_3")).toBe(false);
    expect(store.has("session__chunk_4")).toBe(false);
    expect(await adapter.getItem("session")).toBe("y".repeat(90));

    await adapter.setItem("session", "tiny");
    expect(store.size).toBe(1);
    expect(store.get("session")).toBe("tiny");
    expect(await adapter.getItem("session")).toBe("tiny");
  });

  it("returns null if any chunk is missing", async () => {
    const { backend, store } = createMemoryBackend();
    const adapter = createSecureStorageAdapter(backend, 50);

    await adapter.setItem("session", "z".repeat(120));
    store.delete("session__chunk_1");
    // Read via a fresh adapter instance to simulate cold-start read against corrupted storage.
    const coldAdapter = createSecureStorageAdapter(backend, 50);
    expect(await coldAdapter.getItem("session")).toBeNull();
  });

  it("caches getItem reads in memory and invalidates on setItem and removeItem", async () => {
    const { backend, store } = createMemoryBackend();
    const getSpy = vi.spyOn(backend, "getItemAsync");
    const adapter = createSecureStorageAdapter(backend, 50);

    // Seed backend directly so initial getItem hits backend once.
    store.set("session", "cached-value");

    expect(await adapter.getItem("session")).toBe("cached-value");
    expect(await adapter.getItem("session")).toBe("cached-value");
    // chunk_count lookup + value lookup = 2 calls total (not 4).
    expect(getSpy).toHaveBeenCalledTimes(2);

    // setItem updates cache directly without re-reading from backend.
    await adapter.setItem("session", "new-value");
    getSpy.mockClear();
    expect(await adapter.getItem("session")).toBe("new-value");
    expect(getSpy).not.toHaveBeenCalled();

    // removeItem invalidates cache so next getItem reads from backend.
    await adapter.removeItem("session");
    getSpy.mockClear();
    expect(await adapter.getItem("session")).toBeNull();
    expect(getSpy).toHaveBeenCalled();
  });
});
