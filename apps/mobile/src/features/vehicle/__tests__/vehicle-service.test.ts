import { describe, expect, it } from "vitest";
import type {
  OutboxEventDTO,
  VehicleCatalogEntry,
  VehicleProfileDTO,
} from "@packride/shared-types";
import type { LocalRepository } from "../../sync/db/local-repository.ts";
import {
  VehicleService,
  canAccessProfileSettings,
  resolveVehicleSource,
  validateVehicleDraft,
} from "../services/vehicle-service.ts";

const CATALOG_ENTRY: VehicleCatalogEntry = {
  id: "yamaha-mt-07",
  brand: "Yamaha",
  model_name: "Yamaha MT-07",
  fuel_type: "gasolina_95",
  tank_capacity_l: 14,
  avg_consumption_l_100km: 4.2,
  category: "naked",
};

const VALID_DRAFT = {
  model_name: "Yamaha MT-07",
  fuel_type: "gasolina_95",
  tank_capacity_l: 14,
  avg_consumption_l_100km: 4.2,
  initial_fuel_pct: 80,
};

function createFakeRepo() {
  let vehicles: VehicleProfileDTO[] = [];
  const outbox: OutboxEventDTO[] = [];

  const repo = {
    async listVehicles() {
      return [...vehicles];
    },
    async replaceVehicles(next: VehicleProfileDTO[]) {
      vehicles = [...next];
    },
    async upsertVehicle(vehicle: VehicleProfileDTO) {
      const idx = vehicles.findIndex((v) => v.id === vehicle.id);
      if (idx >= 0) {
        vehicles[idx] = vehicle;
      } else {
        vehicles.push(vehicle);
      }
    },
    async deleteVehicle(id: string) {
      vehicles = vehicles.filter((v) => v.id !== id);
    },
    async enqueueOutboxEvent(event: OutboxEventDTO) {
      outbox.push(event);
    },
    async listOutboxEvents() {
      return [...outbox];
    },
    async backfillOwnerId(uid: string) {
      vehicles = vehicles.map((v) =>
        v.owner_id === null ? { ...v, owner_id: uid } : v,
      );
    },
  } as unknown as LocalRepository;

  return { repo, getVehicles: () => vehicles, getOutbox: () => outbox };
}

describe("resolveVehicleSource", () => {
  it("returns 'catalog' when only initial_fuel_pct differs from the catalog entry", () => {
    expect(
      resolveVehicleSource(
        {
          model_name: "  Yamaha MT-07  ",
          fuel_type: "gasolina_95",
          tank_capacity_l: 14,
          avg_consumption_l_100km: 4.2,
        },
        CATALOG_ENTRY,
      ),
    ).toBe("catalog");
  });

  it("flips to 'manual' when any catalog field is modified or no entry is selected", () => {
    expect(
      resolveVehicleSource(
        {
          model_name: "Yamaha MT-07",
          fuel_type: "gasolina_95",
          tank_capacity_l: 14,
          avg_consumption_l_100km: 4.8,
        },
        CATALOG_ENTRY,
      ),
    ).toBe("manual");

    expect(
      resolveVehicleSource(
        {
          model_name: "Yamaha MT-07",
          fuel_type: "gasolina_95",
          tank_capacity_l: 14,
          avg_consumption_l_100km: 4.2,
        },
        null,
      ),
    ).toBe("manual");
  });
});

describe("validateVehicleDraft", () => {
  it("accepts valid combustion drafts", () => {
    const res = validateVehicleDraft(VALID_DRAFT);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.model_name).toBe("Yamaha MT-07");
      expect(res.value.fuel_type).toBe("gasolina_95");
    }
  });

  it("rejects empty model, electrico fuel in v1 UI, and out-of-range numbers", () => {
    const res = validateVehicleDraft({
      model_name: "   ",
      fuel_type: "electrico",
      tank_capacity_l: 0,
      avg_consumption_l_100km: -2,
      initial_fuel_pct: 120,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.fieldErrors.model_name).toBeDefined();
      expect(res.fieldErrors.fuel_type).toBeDefined();
      expect(res.fieldErrors.tank_capacity_l).toBeDefined();
      expect(res.fieldErrors.avg_consumption_l_100km).toBeDefined();
      expect(res.fieldErrors.initial_fuel_pct).toBeDefined();
    }
  });
});

describe("canAccessProfileSettings", () => {
  it("blocks drivers while driving and allows everyone else", () => {
    expect(canAccessProfileSettings({ isDriving: true, isCopilot: false })).toBe(
      false,
    );
    expect(canAccessProfileSettings({ isDriving: false, isCopilot: false })).toBe(
      true,
    );
    expect(canAccessProfileSettings({ isDriving: true, isCopilot: true })).toBe(
      true,
    );
    expect(canAccessProfileSettings({ isDriving: false, isCopilot: true })).toBe(
      true,
    );
  });
});

describe("VehicleService", () => {
  const OWNER_ID = "11111111-1111-4111-8111-111111111111";
  const ANON_ID = "22222222-2222-4222-8222-222222222222";
  let idCounter = 0;

  function makeService(repo: LocalRepository) {
    idCounter = 0;
    return new VehicleService(repo, {
      generateId: () => {
        idCounter += 1;
        return `aaaaaaaa-aaaa-4aaa-8aaa-${String(idCounter).padStart(12, "0")}`;
      },
      now: () => "2027-01-01T12:00:00.000Z",
    });
  }

  it("saves offline with owner_id = null and zero outbox events", async () => {
    const fake = createFakeRepo();
    const service = makeService(fake.repo);

    const saved = await service.saveVehicle(VALID_DRAFT, {
      ownerId: null,
      isRegistered: false,
      selectedCatalogEntry: CATALOG_ENTRY,
    });

    expect(saved.ok).toBe(true);
    if (saved.ok) {
      expect(saved.vehicle.owner_id).toBeNull();
      expect(saved.vehicle.source).toBe("catalog");
      expect(saved.vehicle.is_active).toBe(true);
      expect(saved.vehicle.updated_at).toBe("2027-01-01T12:00:00.000Z");
    }
    expect(fake.getVehicles()).toHaveLength(1);
    expect(fake.getOutbox()).toHaveLength(0);
  });

  it("replaces single active vehicle, flips source to manual, and preserves row on invalid save", async () => {
    const fake = createFakeRepo();
    const service = makeService(fake.repo);

    const first = await service.saveVehicle(VALID_DRAFT, {
      ownerId: null,
      isRegistered: false,
      selectedCatalogEntry: CATALOG_ENTRY,
    });
    expect(first.ok).toBe(true);
    const firstId = first.ok ? first.vehicle.id : "";

    const invalid = await service.saveVehicle(
      { ...VALID_DRAFT, tank_capacity_l: -5 },
      { ownerId: null, isRegistered: false, selectedCatalogEntry: CATALOG_ENTRY },
    );
    expect(invalid.ok).toBe(false);
    expect(fake.getVehicles()[0]?.tank_capacity_l).toBe(14);

    const updated = await service.saveVehicle(
      { ...VALID_DRAFT, avg_consumption_l_100km: 4.9 },
      { ownerId: null, isRegistered: false, selectedCatalogEntry: CATALOG_ENTRY },
    );
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.vehicle.id).toBe(firstId);
      expect(updated.vehicle.source).toBe("manual");
      expect(updated.vehicle.avg_consumption_l_100km).toBe(4.9);
    }
    expect(fake.getVehicles()).toHaveLength(1);
  });

  it("backfills owner_id without duplicating the row", async () => {
    const fake = createFakeRepo();
    const service = makeService(fake.repo);

    await service.saveVehicle(VALID_DRAFT, {
      ownerId: null,
      isRegistered: false,
      selectedCatalogEntry: CATALOG_ENTRY,
    });
    await service.backfillOwnerId(ANON_ID);

    expect(fake.getVehicles()).toHaveLength(1);
    expect(fake.getVehicles()[0]?.owner_id).toBe(ANON_ID);
  });

  it("deletes locally without queueing outbox events for anonymous/offline users", async () => {
    const fake = createFakeRepo();
    const service = makeService(fake.repo);

    await service.saveVehicle(VALID_DRAFT, {
      ownerId: ANON_ID,
      isRegistered: false,
      selectedCatalogEntry: CATALOG_ENTRY,
    });
    await service.deleteActiveVehicle({
      ownerId: ANON_ID,
      isRegistered: false,
    });

    expect(await service.getActiveVehicle()).toBeNull();
    expect(fake.getOutbox()).toHaveLength(0);
  });

  it("enqueues upsert and delete outbox events for registered users only", async () => {
    const fake = createFakeRepo();
    const service = makeService(fake.repo);

    const saved = await service.saveVehicle(VALID_DRAFT, {
      ownerId: OWNER_ID,
      isRegistered: true,
      selectedCatalogEntry: CATALOG_ENTRY,
    });
    expect(saved.ok).toBe(true);
    expect(fake.getOutbox()).toHaveLength(1);
    expect(fake.getOutbox()[0]).toMatchObject({
      entity_type: "vehicle",
      operation: "upsert",
      updated_at: "2027-01-01T12:00:00.000Z",
    });

    await service.deleteActiveVehicle({
      ownerId: OWNER_ID,
      isRegistered: true,
    });
    expect(await service.getActiveVehicle()).toBeNull();
    expect(fake.getOutbox()).toHaveLength(2);
    expect(fake.getOutbox()[1]).toMatchObject({
      entity_type: "vehicle",
      operation: "delete",
      updated_at: "2027-01-01T12:00:00.000Z",
    });
  });

  it("supports adding, updating, activating, and deleting multiple saved vehicles without initial_fuel_pct", async () => {
    const fake = createFakeRepo();
    const service = makeService(fake.repo);

    const first = await service.addVehicle(
      {
        model_name: "Yamaha MT-07",
        fuel_type: "gasolina_95",
        tank_capacity_l: 14,
        avg_consumption_l_100km: 4.2,
      },
      {
        ownerId: OWNER_ID,
        isRegistered: true,
        selectedCatalogEntry: CATALOG_ENTRY,
      },
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.vehicle.is_active).toBe(true);
    expect(first.vehicle.initial_fuel_pct).toBe(100);
    expect(first.vehicle.source).toBe("catalog");

    const second = await service.addVehicle(
      {
        model_name: "Honda CB500X",
        fuel_type: "gasolina_95",
        tank_capacity_l: 17.7,
        avg_consumption_l_100km: 3.6,
      },
      { ownerId: OWNER_ID, isRegistered: true, selectedCatalogEntry: null },
    );
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.vehicle.is_active).toBe(false);
    expect(second.vehicle.source).toBe("manual");
    expect(fake.getVehicles()).toHaveLength(2);

    const updated = await service.updateVehicle(
      second.vehicle.id,
      {
        model_name: "Honda NX500",
        fuel_type: "gasolina_95",
        tank_capacity_l: 17.5,
        avg_consumption_l_100km: 3.5,
      },
      { ownerId: OWNER_ID, isRegistered: true, selectedCatalogEntry: null },
    );
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.vehicle.model_name).toBe("Honda NX500");
    expect(updated.vehicle.is_active).toBe(false);

    const activated = await service.setActiveVehicle(second.vehicle.id, {
      ownerId: OWNER_ID,
      isRegistered: true,
    });
    expect(activated?.id).toBe(second.vehicle.id);
    expect(activated?.is_active).toBe(true);
    expect(fake.getVehicles().filter((v) => v.is_active)).toHaveLength(1);

    await service.deleteVehicle(first.vehicle.id, {
      ownerId: OWNER_ID,
      isRegistered: true,
    });
    expect(fake.getVehicles()).toHaveLength(1);
    expect(fake.getVehicles()[0]?.id).toBe(second.vehicle.id);
  });
});
