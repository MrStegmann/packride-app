import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { secureStorageAdapter } from "./secure-storage.ts";

export const SUPABASE_NOT_CONFIGURED_MESSAGE =
  "El servicio en la nube no está configurado. Define EXPO_PUBLIC_SUPABASE_URL y EXPO_PUBLIC_SUPABASE_ANON_KEY para conectarte.";

export interface SupabaseEnvConfig {
  url: string;
  anonKey: string;
}

export function getSupabaseEnvConfig(): SupabaseEnvConfig {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim() ?? "";
  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? "";
  return { url, anonKey };
}

export function isSupabaseConfigured(): boolean {
  const { url, anonKey } = getSupabaseEnvConfig();
  return Boolean(url && anonKey);
}

let cachedClient: SupabaseClient | null = null;

/**
 * Returns the persistent Supabase client configured to store tokens exclusively
 * in `expo-secure-store` (CONST-SEC-003).
 */
export function getSupabaseClient(): SupabaseClient {
  if (cachedClient) {
    return cachedClient;
  }

  const { url, anonKey } = getSupabaseEnvConfig();
  if (!url || !anonKey) {
    throw new Error(SUPABASE_NOT_CONFIGURED_MESSAGE);
  }

  cachedClient = createClient(url, anonKey, {
    auth: {
      storage: secureStorageAdapter,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  });
  return cachedClient;
}

/**
 * Creates a non-persistent ephemeral Supabase client used to verify credentials
 * or probe remote state during Log In / account-delete re-authentication without
 * mutating `expo-secure-store` before the user confirms (US3 / US4).
 */
export function createEphemeralSupabaseClient(): SupabaseClient {
  const { url, anonKey } = getSupabaseEnvConfig();
  if (!url || !anonKey) {
    throw new Error(SUPABASE_NOT_CONFIGURED_MESSAGE);
  }

  return createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
