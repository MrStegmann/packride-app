import { createMMKV } from "react-native-mmkv";
import {
  DEFAULT_USER_PREFERENCES,
  PoiCategorySchema,
  PoiDTOSchema,
  SnoozeIntervalMinSchema,
  Top3LayoutSchema,
  UserPreferencesSchema,
  type PoiCategory,
  type PoiDTO,
  type UserPreferences,
} from "@packride/shared-types";

/**
 * Non-sensitive UI preference keys allowed in MMKV (CONST-SEC-003).
 *
 * FORBIDDEN in MMKV: JWT access tokens, refresh tokens, passwords, emails, or PII.
 * Credentials must live exclusively in `expo-secure-store`.
 */
export const USER_UI_PREF_KEYS = {
  dismissedSyncWarningIds: "ui.dismissed_sync_warning_ids",
  promptedVehicleGroupIds: "ui.prompted_vehicle_group_ids",
  backfilledVehicleOwnerIds: "ui.backfilled_vehicle_owner_ids",
  preferredTheme: "ui.preferred_theme",
  lastSettingsTab: "ui.last_settings_tab",
  drivingAutoRotate: "ui.driving_auto_rotate",
  peerMapOpacityPct: "ui.peer_map_opacity_pct",
  top3Layout: "ui.top3_layout",
  snoozeIntervalMin: "ui.snooze_interval_min",
  voiceEnabled: "ui.voice_enabled",
  ttsFeedback: "ui.tts_feedback",
} as const;

export const APP_UI_PREF_KEYS = {
  hasCompletedOnboarding: "ui.has_completed_onboarding",
} as const;

export type UserUiPrefKey = (typeof USER_UI_PREF_KEYS)[keyof typeof USER_UI_PREF_KEYS];
export type AppUiPrefKey = (typeof APP_UI_PREF_KEYS)[keyof typeof APP_UI_PREF_KEYS];
export type AllowedMmkvKey = UserUiPrefKey | AppUiPrefKey;

const FORBIDDEN_KEY_PATTERN =
  /(token|jwt|auth|password|secret|email|cookie|apikey|credential|session)/i;

export interface PoiCorridorCacheEntry {
  pois: PoiDTO[];
  saved_at: string;
}

export const POI_CATEGORY_OVERRIDE_PREFIX = "pois.category_override.";
export const POI_CORRIDOR_CACHE_PREFIX = "pois.corridor_cache.";

export function buildPoiCategoryOverrideKey(groupId: string): string {
  return `${POI_CATEGORY_OVERRIDE_PREFIX}${groupId}`;
}

export function buildPoiCorridorCacheKey(groupId: string): string {
  return `${POI_CORRIDOR_CACHE_PREFIX}${groupId}`;
}

const ALLOWED_KEYS_SET = new Set<string>([
  ...Object.values(USER_UI_PREF_KEYS),
  ...Object.values(APP_UI_PREF_KEYS),
]);

function assertSafeGroupId(groupId: string): void {
  if (!groupId || FORBIDDEN_KEY_PATTERN.test(groupId)) {
    throw new Error(`Group key segment "${groupId}" is not allowed in MMKV.`);
  }
}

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
  getNumber(key: string): number | undefined;
  set(key: string, value: string | boolean | number): void;
  remove(key: string): boolean;
}

const defaultStorage: MmkvLike = createMMKV({ id: "packride-ui-prefs" });

export function createUiPrefsStore(storage: MmkvLike = defaultStorage) {
  const poiCorridorMemoryCache = new Map<string, PoiCorridorCacheEntry | null>();

  return {
    getString(key: AllowedMmkvKey): string | undefined {
      assertSafePreferenceKey(key);
      return storage.getString(key);
    },

    getBoolean(key: AllowedMmkvKey): boolean | undefined {
      assertSafePreferenceKey(key);
      return storage.getBoolean(key);
    },

    getNumber(key: AllowedMmkvKey): number | undefined {
      assertSafePreferenceKey(key);
      return storage.getNumber(key);
    },

    setString(key: AllowedMmkvKey, value: string): void {
      assertSafePreferenceKey(key);
      storage.set(key, value);
    },

    setBoolean(key: AllowedMmkvKey, value: boolean): void {
      assertSafePreferenceKey(key);
      storage.set(key, value);
    },

    setNumber(key: AllowedMmkvKey, value: number): void {
      assertSafePreferenceKey(key);
      storage.set(key, value);
    },

    getUserPreferences(): UserPreferences {
      const rawOpacity = storage.getNumber(USER_UI_PREF_KEYS.peerMapOpacityPct);
      const rawTop3 = storage.getString(USER_UI_PREF_KEYS.top3Layout);
      const rawSnooze = storage.getNumber(USER_UI_PREF_KEYS.snoozeIntervalMin);
      const rawVoice = storage.getBoolean(USER_UI_PREF_KEYS.voiceEnabled);
      const rawTts = storage.getBoolean(USER_UI_PREF_KEYS.ttsFeedback);

      const opacityValid =
        typeof rawOpacity === "number" &&
        Number.isInteger(rawOpacity) &&
        rawOpacity >= 25 &&
        rawOpacity <= 100;
      const top3Parsed = Top3LayoutSchema.safeParse(rawTop3);
      const snoozeParsed = SnoozeIntervalMinSchema.safeParse(rawSnooze);

      return UserPreferencesSchema.parse({
        peer_map_opacity_pct: opacityValid
          ? rawOpacity
          : DEFAULT_USER_PREFERENCES.peer_map_opacity_pct,
        top3_layout: top3Parsed.success
          ? top3Parsed.data
          : DEFAULT_USER_PREFERENCES.top3_layout,
        snooze_interval_min: snoozeParsed.success
          ? snoozeParsed.data
          : DEFAULT_USER_PREFERENCES.snooze_interval_min,
        voice_enabled:
          typeof rawVoice === "boolean"
            ? rawVoice
            : DEFAULT_USER_PREFERENCES.voice_enabled,
        tts_feedback:
          typeof rawTts === "boolean"
            ? rawTts
            : DEFAULT_USER_PREFERENCES.tts_feedback,
      });
    },

    saveUserPreferences(patch: Partial<UserPreferences>): UserPreferences {
      const merged = UserPreferencesSchema.parse({
        ...this.getUserPreferences(),
        ...patch,
      });

      this.setNumber(
        USER_UI_PREF_KEYS.peerMapOpacityPct,
        merged.peer_map_opacity_pct,
      );
      this.setString(USER_UI_PREF_KEYS.top3Layout, merged.top3_layout);
      this.setNumber(
        USER_UI_PREF_KEYS.snoozeIntervalMin,
        merged.snooze_interval_min,
      );
      this.setBoolean(USER_UI_PREF_KEYS.voiceEnabled, merged.voice_enabled);
      this.setBoolean(USER_UI_PREF_KEYS.ttsFeedback, merged.tts_feedback);

      return merged;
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

    getPromptedVehicleGroupIds(): string[] {
      const raw = storage.getString(USER_UI_PREF_KEYS.promptedVehicleGroupIds);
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

    hasPromptedVehicleForGroup(groupId: string): boolean {
      return this.getPromptedVehicleGroupIds().includes(groupId);
    },

    markVehiclePromptedForGroup(groupId: string): void {
      const existing = new Set(this.getPromptedVehicleGroupIds());
      existing.add(groupId);
      storage.set(
        USER_UI_PREF_KEYS.promptedVehicleGroupIds,
        JSON.stringify([...existing]),
      );
    },

    getBackfilledVehicleOwnerIds(): string[] {
      const raw = storage.getString(USER_UI_PREF_KEYS.backfilledVehicleOwnerIds);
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

    hasBackfilledVehicleOwner(ownerId: string): boolean {
      return this.getBackfilledVehicleOwnerIds().includes(ownerId);
    },

    markVehicleOwnerBackfilled(ownerId: string): void {
      const existing = new Set(this.getBackfilledVehicleOwnerIds());
      existing.add(ownerId);
      storage.set(
        USER_UI_PREF_KEYS.backfilledVehicleOwnerIds,
        JSON.stringify([...existing]),
      );
    },

    getPoiCategoryOverride(groupId: string): PoiCategory[] | null {
      assertSafeGroupId(groupId);
      const raw = storage.getString(buildPoiCategoryOverrideKey(groupId));
      if (!raw) {
        return null;
      }
      try {
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed)) {
          return null;
        }
        const categories: PoiCategory[] = [];
        for (const item of parsed) {
          const result = PoiCategorySchema.safeParse(item);
          if (result.success) {
            categories.push(result.data);
          }
        }
        return categories;
      } catch {
        return null;
      }
    },

    setPoiCategoryOverride(
      groupId: string,
      categories: PoiCategory[] | null,
    ): void {
      assertSafeGroupId(groupId);
      const key = buildPoiCategoryOverrideKey(groupId);
      if (categories === null) {
        storage.remove(key);
        return;
      }
      const unique = Array.from(
        new Set(categories.map((cat) => PoiCategorySchema.parse(cat))),
      );
      storage.set(key, JSON.stringify(unique));
    },

    getPoiCorridorCache(groupId: string): PoiCorridorCacheEntry | null {
      assertSafeGroupId(groupId);
      if (poiCorridorMemoryCache.has(groupId)) {
        return poiCorridorMemoryCache.get(groupId) ?? null;
      }
      const raw = storage.getString(buildPoiCorridorCacheKey(groupId));
      if (!raw) {
        poiCorridorMemoryCache.set(groupId, null);
        return null;
      }
      try {
        const parsed = JSON.parse(raw) as Partial<PoiCorridorCacheEntry>;
        if (!Array.isArray(parsed.pois) || typeof parsed.saved_at !== "string") {
          poiCorridorMemoryCache.set(groupId, null);
          return null;
        }
        const validPois: PoiDTO[] = [];
        for (const item of parsed.pois) {
          const result = PoiDTOSchema.safeParse(item);
          if (result.success) {
            validPois.push(result.data);
          }
        }
        const entry: PoiCorridorCacheEntry = {
          pois: validPois,
          saved_at: parsed.saved_at,
        };
        poiCorridorMemoryCache.set(groupId, entry);
        return entry;
      } catch {
        poiCorridorMemoryCache.set(groupId, null);
        return null;
      }
    },

    setPoiCorridorCache(groupId: string, entry: PoiCorridorCacheEntry): void {
      assertSafeGroupId(groupId);
      const validated = entry.pois.map((poi) => PoiDTOSchema.parse(poi));
      const normalized: PoiCorridorCacheEntry = {
        pois: validated,
        saved_at: entry.saved_at,
      };
      storage.set(buildPoiCorridorCacheKey(groupId), JSON.stringify(normalized));
      poiCorridorMemoryCache.set(groupId, normalized);
    },

    clearUserUiPrefs(): void {
      for (const key of Object.values(USER_UI_PREF_KEYS)) {
        storage.remove(key);
      }
      poiCorridorMemoryCache.clear();
    },
  };
}

export const uiPrefs = createUiPrefsStore();
