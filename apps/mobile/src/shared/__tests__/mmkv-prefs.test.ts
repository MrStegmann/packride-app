import { describe, expect, it, vi } from "vitest";
import { DEFAULT_USER_PREFERENCES, type PoiDTO } from "@packride/shared-types";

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

  it("caches POI corridor reads in memory and invalidates on write or clear", () => {
    const storage = createMemoryMmkv();
    const getStringSpy = vi.spyOn(storage, "getString");
    const prefs = createUiPrefsStore(storage);
    const groupId = "11111111-1111-4111-8111-111111111111";

    const poiA: PoiDTO = {
      id: "osm:node:fuel-a",
      category: "fuel",
      name: "Repsol A",
      lat: 40.4168,
      lng: -3.7038,
      exit_s_m: 1000,
      detour_distance_m: 100,
      detour_duration_sec: 15,
      oneway_opposite: false,
      fuel_prices: null,
    };

    const poiB: PoiDTO = {
      ...poiA,
      id: "osm:node:fuel-b",
      name: "Cepsa B",
    };

    expect(prefs.getPoiCorridorCache(groupId)).toBeNull();
    expect(prefs.getPoiCorridorCache(groupId)).toBeNull();
    expect(getStringSpy).toHaveBeenCalledTimes(1);

    prefs.setPoiCorridorCache(groupId, {
      pois: [poiA],
      saved_at: "2027-01-02T10:00:00.000Z",
    });
    const firstRead = prefs.getPoiCorridorCache(groupId);
    const secondRead = prefs.getPoiCorridorCache(groupId);
    expect(firstRead).toEqual({
      pois: [poiA],
      saved_at: "2027-01-02T10:00:00.000Z",
    });
    expect(secondRead).toBe(firstRead);
    expect(getStringSpy).toHaveBeenCalledTimes(1);

    prefs.setPoiCorridorCache(groupId, {
      pois: [poiB],
      saved_at: "2027-01-02T11:00:00.000Z",
    });
    expect(prefs.getPoiCorridorCache(groupId)?.pois).toEqual([poiB]);
    expect(getStringSpy).toHaveBeenCalledTimes(1);

    prefs.clearUserUiPrefs();
    expect(prefs.getPoiCorridorCache(groupId)?.pois).toEqual([poiB]);
    expect(getStringSpy).toHaveBeenCalledTimes(2);
  });
});
