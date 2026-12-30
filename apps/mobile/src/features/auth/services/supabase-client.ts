import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { secureStorageAdapter } from "./secure-storage.ts";

export interface SupabaseEnvConfig {
  url: string;
  anonKey: string;
}

export function getSupabaseEnvConfig(): SupabaseEnvConfig {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "";
  return { url, anonKey };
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
  return createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
