import * as SecureStore from "expo-secure-store";

export const SECURE_STORE_CHUNK_SIZE = 1800;

function chunkCountKey(key: string): string {
  return `${key}__chunk_count`;
}

function chunkItemKey(key: string, index: number): string {
  return `${key}__chunk_${index}`;
}

export interface SecureStoreBackend {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

const expoSecureStoreBackend: SecureStoreBackend = {
  getItemAsync: (key) => SecureStore.getItemAsync(key),
  setItemAsync: (key, value) => SecureStore.setItemAsync(key, value),
  deleteItemAsync: (key) => SecureStore.deleteItemAsync(key),
};

const UTF8_ENCODER = new TextEncoder();

/**
 * Splits a string into UTF-8 safe byte-length chunks strictly <= maxBytes.
 * Uses code-point iteration so surrogate pairs and multi-byte chars are never split.
 */
function splitByByteSize(value: string, maxBytes: number): string[] {
  const chunks: string[] = [];
  let current = "";
  let currentBytes = 0;

  for (const char of value) {
    const charBytes = UTF8_ENCODER.encode(char).byteLength;
    if (currentBytes + charBytes > maxBytes && current.length > 0) {
      chunks.push(current);
      current = char;
      currentBytes = charBytes;
    } else {
      current += char;
      currentBytes += charBytes;
    }
  }

  if (current.length > 0 || chunks.length === 0) {
    chunks.push(current);
  }

  return chunks;
}

async function readChunkCount(
  backend: SecureStoreBackend,
  key: string,
): Promise<number> {
  const raw = await backend.getItemAsync(chunkCountKey(key));
  if (!raw) {
    return 0;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

async function deleteChunks(
  backend: SecureStoreBackend,
  key: string,
  count: number,
): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await backend.deleteItemAsync(chunkItemKey(key, i));
  }
  if (count > 0) {
    await backend.deleteItemAsync(chunkCountKey(key));
  }
}

export function createSecureStorageAdapter(
  backend: SecureStoreBackend = expoSecureStoreBackend,
  maxChunkBytes: number = SECURE_STORE_CHUNK_SIZE,
) {
  const memoryCache = new Map<string, string | null>();

  return {
    async getItem(key: string): Promise<string | null> {
      if (memoryCache.has(key)) {
        return memoryCache.get(key) ?? null;
      }

      const chunkCount = await readChunkCount(backend, key);
      if (chunkCount > 0) {
        const parts: string[] = [];
        for (let i = 0; i < chunkCount; i += 1) {
          const chunk = await backend.getItemAsync(chunkItemKey(key, i));
          if (chunk === null) {
            memoryCache.set(key, null);
            return null;
          }
          parts.push(chunk);
        }
        const joined = parts.join("");
        memoryCache.set(key, joined);
        return joined;
      }
      const value = await backend.getItemAsync(key);
      memoryCache.set(key, value);
      return value;
    },

    async setItem(key: string, value: string): Promise<void> {
      const previousCount = await readChunkCount(backend, key);
      const chunks = splitByByteSize(value, maxChunkBytes);

      if (chunks.length <= 1) {
        await backend.setItemAsync(key, value);
        if (previousCount > 0) {
          await deleteChunks(backend, key, previousCount);
        }
        memoryCache.set(key, value);
        return;
      }

      // Remove stale single-key value before persisting chunked entries.
      await backend.deleteItemAsync(key);

      for (let i = 0; i < chunks.length; i += 1) {
        const chunk = chunks[i];
        if (chunk !== undefined) {
          await backend.setItemAsync(chunkItemKey(key, i), chunk);
        }
      }
      await backend.setItemAsync(chunkCountKey(key), String(chunks.length));

      // Cleanup any orphaned trailing chunks from a previous larger value.
      for (let i = chunks.length; i < previousCount; i += 1) {
        await backend.deleteItemAsync(chunkItemKey(key, i));
      }
      memoryCache.set(key, value);
    },

    async removeItem(key: string): Promise<void> {
      const previousCount = await readChunkCount(backend, key);
      await backend.deleteItemAsync(key);
      if (previousCount > 0) {
        await deleteChunks(backend, key, previousCount);
      }
      memoryCache.delete(key);
    },
  };
}

export const secureStorageAdapter = createSecureStorageAdapter();
