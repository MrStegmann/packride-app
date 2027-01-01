import { describe, expect, it } from "vitest";
import {
  DEFAULT_USER_PREFERENCES,
  type OutboxEventDTO,
  type UserPreferences,
  type VehicleProfileDTO,
} from "@packride/shared-types";
import type { LocalRepository } from "../../sync/db/local-repository.ts";
import { VehicleService } from "../services/vehicle-service.ts";
import {
  createVehicleStore,
  type VehiclePreferencesStorage,
} from "../store/use-vehicle-store.ts";

function createTestHarness() {
  let vehicles: VehicleProfileDTO[] = [];
  const outbox: OutboxEventDTO[] = [];
  let prefs: UserPreferences = { ...DEFAULT_USER_PREFERENCES };

  const repo = {
    async listVehicles() {
      return [...vehicles];
    },
    async replaceVehicles(next: VehicleProfileDTO[]) {
      vehicles = [...next];
    },
    async deleteVehicle(id: string) {
      vehicles = vehicles.filter((v) => v.id !== id);
    },
    async enqueueOutboxEvent(event: OutboxEventDTO) {
      outbox.push(event);
    },
    async backfillOwnerId(uid: string) {
      vehicles = vehicles.map((v) =>
        v.owner_id === null ? { ...v, owner_id: uid } : v,
      );
    },
  } as unknown as LocalRepository;

  const prefsStorage: VehiclePreferencesStorage = {
    getUserPreferences() {
      return { ...prefs };
    },
    saveUserPreferences(patch) {
      prefs = { ...prefs, ...patch };
      return { ...prefs };
    },
  };

  const service = new VehicleService(repo, {
    generateId: () => "bbbbbbbb-bbbb-4bbb-8bbb-000000000001",
    now: () => "2027-01-01T12:00:00.000Z",
  });

  const store = createVehicleStore(service, prefsStorage);
  return { store, prefsStorage };
}

describe("useVehicleStore", () => {
  it("loads, saves, backfills, and deletes active vehicle", async () => {
    const { store } = createTestHarness();

    await store.getState().loadVehicle();
    expect(store.getState().activeVehicle).toBeNull();

    const saved = await store.getState().saveVehicle(
      {
        model_name: "Yamaha MT-07",
        fuel_type: "gasolina_95",
        tank_capacity_l: 14,
        avg_consumption_l_100km: 4.2,
        initial_fuel_pct: 100,
      },
      { ownerId: null, isRegistered: false },
    );
    expect(saved.ok).toBe(true);
    expect(store.getState().activeVehicle?.model_name).toBe("Yamaha MT-07");
    expect(store.getState().activeVehicle?.owner_id).toBeNull();

    const anonUid = "33333333-3333-4333-8333-333333333333";
    await store.getState().backfillOwnerId(anonUid);
    expect(store.getState().activeVehicle?.owner_id).toBe(anonUid);

    await store
      .getState()
      .deleteActiveVehicle({ ownerId: anonUid, isRegistered: false });
    expect(store.getState().activeVehicle).toBeNull();
  });

  it("loads and updates personal preferences", () => {
    const { store } = createTestHarness();
    store.getState().loadPreferences();
    expect(store.getState().preferences).toEqual(DEFAULT_USER_PREFERENCES);

    store.getState().updatePreferences({
      peer_map_opacity_pct: 40,
      top3_layout: "unified",
      snooze_interval_min: 5,
      voice_enabled: false,
      tts_feedback: false,
    });

    expect(store.getState().preferences).toEqual({
      peer_map_opacity_pct: 40,
      top3_layout: "unified",
      snooze_interval_min: 5,
      voice_enabled: false,
      tts_feedback: false,
    });
  });
});
