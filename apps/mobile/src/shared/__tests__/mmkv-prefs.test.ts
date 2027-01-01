import { describe, expect, it, vi } from "vitest";
import { DEFAULT_USER_PREFERENCES } from "@packride/shared-types";

vi.mock("react-native-mmkv", () => ({
  createMMKV: () => createMemoryMmkv(),
}));

import {
  USER_UI_PREF_KEYS,
  createUiPrefsStore,
  type AllowedMmkvKey,
  type MmkvLike,
} from "../mmkv-prefs.ts";

function createMemoryMmkv(): MmkvLike & { data: Map<string, string | boolean | number> } {
  const data = new Map<string, string | boolean | number>();
  return {
    data,
    getString(key: string) {
      const val = data.get(key);
      return typeof val === "string" ? val : undefined;
    },
    getBoolean(key: string) {
      const val = data.get(key);
      return typeof val === "boolean" ? val : undefined;
    },
    getNumber(key: string) {
      const val = data.get(key);
      return typeof val === "number" ? val : undefined;
    },
    set(key: string, value: string | boolean | number) {
      data.set(key, value);
    },
    remove(key: string) {
      return data.delete(key);
    },
  };
}

describe("mmkv-prefs user preferences", () => {
  it("returns default preferences when storage is empty", () => {
    const prefs = createUiPrefsStore(createMemoryMmkv());
    expect(prefs.getUserPreferences()).toEqual(DEFAULT_USER_PREFERENCES);
  });

  it("persists and reloads all 5 preferences", () => {
    const storage = createMemoryMmkv();
    const prefs = createUiPrefsStore(storage);

    const saved = prefs.saveUserPreferences({
      peer_map_opacity_pct: 50,
      top3_layout: "unified",
      snooze_interval_min: 15,
      voice_enabled: false,
      tts_feedback: false,
    });

    expect(saved).toEqual({
      peer_map_opacity_pct: 50,
      top3_layout: "unified",
      snooze_interval_min: 15,
      voice_enabled: false,
      tts_feedback: false,
    });

    const rehydrated = createUiPrefsStore(storage);
    expect(rehydrated.getUserPreferences()).toEqual(saved);
  });

  it("falls back to defaults for corrupted or out-of-range values", () => {
    const storage = createMemoryMmkv();
    storage.set(USER_UI_PREF_KEYS.peerMapOpacityPct, 120);
    storage.set(USER_UI_PREF_KEYS.top3Layout, "grid");
    storage.set(USER_UI_PREF_KEYS.snoozeIntervalMin, 7);

    const prefs = createUiPrefsStore(storage);
    expect(prefs.getUserPreferences()).toEqual({
      ...DEFAULT_USER_PREFERENCES,
    });
  });

  it("rejects forbidden credential keys on allowlisted methods", () => {
    const prefs = createUiPrefsStore(createMemoryMmkv());
    expect(() =>
      prefs.setString("auth.access_token" as AllowedMmkvKey, "secret"),
    ).toThrow(/not allowed in MMKV/i);
    expect(() =>
      prefs.getNumber("user.password" as AllowedMmkvKey),
    ).toThrow(/not allowed in MMKV/i);
  });
});
