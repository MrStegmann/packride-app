import { createMMKV } from "react-native-mmkv";

/**
 * Non-sensitive UI preference keys allowed in MMKV (CONST-SEC-003).
 *
 * FORBIDDEN in MMKV: JWT access tokens, refresh tokens, passwords, emails, or PII.
 * Credentials must live exclusively in `expo-secure-store`.
 */
export const USER_UI_PREF_KEYS = {
  dismissedSyncWarningIds: "ui.dismissed_sync_warning_ids",
  preferredTheme: "ui.preferred_theme",
  lastSettingsTab: "ui.last_settings_tab",
  drivingAutoRotate: "ui.driving_auto_rotate",
} as const;

export const APP_UI_PREF_KEYS = {
  hasCompletedOnboarding: "ui.has_completed_onboarding",
} as const;

export type UserUiPrefKey = (typeof USER_UI_PREF_KEYS)[keyof typeof USER_UI_PREF_KEYS];
export type AppUiPrefKey = (typeof APP_UI_PREF_KEYS)[keyof typeof APP_UI_PREF_KEYS];
export type AllowedMmkvKey = UserUiPrefKey | AppUiPrefKey;

const FORBIDDEN_KEY_PATTERN =
  /(token|jwt|auth|password|secret|email|cookie|apikey|credential|session)/i;

const ALLOWED_KEYS_SET = new Set<string>([
  ...Object.values(USER_UI_PREF_KEYS),
  ...Object.values(APP_UI_PREF_KEYS),
]);

function assertSafePreferenceKey(key: string): asserts key is AllowedMmkvKey {
  if (FORBIDDEN_KEY_PATTERN.test(key) || !ALLOWED_KEYS_SET.has(key)) {
    throw new Error(
      `Key "${key}" is not allowed in MMKV. Only non-sensitive UI preferences are permitted.`,
    );
  }
}

export interface MmkvLike {
  getString(key: string): string | undefined;
  getBoolean(key: string): boolean | undefined;
  set(key: string, value: string | boolean | number): void;
  remove(key: string): boolean;
}

const defaultStorage: MmkvLike = createMMKV({ id: "packride-ui-prefs" });

export function createUiPrefsStore(storage: MmkvLike = defaultStorage) {
  return {
    getString(key: AllowedMmkvKey): string | undefined {
      assertSafePreferenceKey(key);
      return storage.getString(key);
    },

    getBoolean(key: AllowedMmkvKey): boolean | undefined {
      assertSafePreferenceKey(key);
      return storage.getBoolean(key);
    },

    setString(key: AllowedMmkvKey, value: string): void {
      assertSafePreferenceKey(key);
      storage.set(key, value);
    },

    setBoolean(key: AllowedMmkvKey, value: boolean): void {
      assertSafePreferenceKey(key);
      storage.set(key, value);
    },

    remove(key: AllowedMmkvKey): void {
      assertSafePreferenceKey(key);
      storage.remove(key);
    },

    getDismissedSyncWarningIds(): string[] {
      const raw = storage.getString(USER_UI_PREF_KEYS.dismissedSyncWarningIds);
      if (!raw) {
        return [];
      }
      try {
        const parsed: unknown = JSON.parse(raw);
        return Array.isArray(parsed)
          ? parsed.filter((item): item is string => typeof item === "string")
          : [];
      } catch {
        return [];
      }
    },

    dismissSyncWarning(warningId: string): void {
      const existing = new Set(this.getDismissedSyncWarningIds());
      existing.add(warningId);
      storage.set(
        USER_UI_PREF_KEYS.dismissedSyncWarningIds,
        JSON.stringify([...existing]),
      );
    },

    clearUserUiPrefs(): void {
      for (const key of Object.values(USER_UI_PREF_KEYS)) {
        storage.remove(key);
      }
    },
  };
}

export const uiPrefs = createUiPrefsStore();
