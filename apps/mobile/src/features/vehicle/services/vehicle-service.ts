import {
  CombustionFuelTypeSchema,
  OutboxEventDTOSchema,
  VehicleProfileDTOSchema,
  type CombustionFuelType,
  type VehicleCatalogEntry,
  type VehicleProfileDTO,
  type VehicleSource,
} from "@packride/shared-types";
import type { LocalRepository } from "../../sync/db/local-repository.ts";

export interface VehicleDraftInput {
  model_name: string;
  fuel_type: string;
  tank_capacity_l: number;
  avg_consumption_l_100km: number;
  initial_fuel_pct: number;
}

export interface ValidatedVehicleDraft {
  model_name: string;
  fuel_type: CombustionFuelType;
  tank_capacity_l: number;
  avg_consumption_l_100km: number;
  initial_fuel_pct: number;
}

export type VehicleField = keyof ValidatedVehicleDraft;

export type VehicleValidationResult =
  | { ok: true; value: ValidatedVehicleDraft }
  | { ok: false; fieldErrors: Partial<Record<VehicleField, string>> };

export interface VehicleWriteContext {
  ownerId: string | null;
  isRegistered: boolean;
  selectedCatalogEntry?: VehicleCatalogEntry | null;
}

export interface VehicleServiceOptions {
  generateId?: () => string;
  now?: () => string;
}

function defaultGenerateId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (char) => {
    const r = Math.floor(Math.random() * 16);
    const v = char === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Road-safety guard for `P-02` (FR-011, CONST-CTR-004).
 * Blocks editing for drivers while actively driving; Copilots retain access.
 */
export function canAccessProfileSettings(params: {
  isDriving: boolean;
  isCopilot: boolean;
}): boolean {
  return !params.isDriving || params.isCopilot;
}

/**
 * Determines `source` for a saved vehicle profile (FR-001).
 * Keeps `"catalog"` only when a catalog entry is selected and all 4 catalog
 * technical fields match unchanged (ignoring `initial_fuel_pct`).
 */
export function resolveVehicleSource(
  input: Pick<
    ValidatedVehicleDraft,
    "model_name" | "fuel_type" | "tank_capacity_l" | "avg_consumption_l_100km"
  >,
  selectedCatalogEntry: VehicleCatalogEntry | null | undefined,
): VehicleSource {
  if (!selectedCatalogEntry) {
    return "manual";
  }

  if (
    input.model_name.trim() === selectedCatalogEntry.model_name &&
    input.fuel_type === selectedCatalogEntry.fuel_type &&
    input.tank_capacity_l === selectedCatalogEntry.tank_capacity_l &&
    input.avg_consumption_l_100km === selectedCatalogEntry.avg_consumption_l_100km
  ) {
    return "catalog";
  }

  return "manual";
}

/**
 * Validates a vehicle profile draft against domain constraints plus the
 * v1 UI combustion fuel subset (`gasolina_95`, `gasolina_98`, `diesel`).
 */
export function validateVehicleDraft(
  draft: VehicleDraftInput,
): VehicleValidationResult {
  const fieldErrors: Partial<Record<VehicleField, string>> = {};
  const trimmedModel = draft.model_name.trim();

  if (!trimmedModel) {
    fieldErrors.model_name = "Introduce el nombre o modelo del vehículo.";
  }

  const fuelParsed = CombustionFuelTypeSchema.safeParse(draft.fuel_type);
  if (!fuelParsed.success) {
    fieldErrors.fuel_type =
      "Selecciona un combustible válido (gasolina 95, gasolina 98 o diésel).";
  }

  if (
    !Number.isFinite(draft.tank_capacity_l) ||
    draft.tank_capacity_l <= 0
  ) {
    fieldErrors.tank_capacity_l =
      "La capacidad del depósito debe ser mayor que 0 L.";
  }

  if (
    !Number.isFinite(draft.avg_consumption_l_100km) ||
    draft.avg_consumption_l_100km <= 0
  ) {
    fieldErrors.avg_consumption_l_100km =
      "El consumo medio debe ser mayor que 0 L/100 km.";
  }

  if (
    !Number.isFinite(draft.initial_fuel_pct) ||
    draft.initial_fuel_pct < 0 ||
    draft.initial_fuel_pct > 100
  ) {
    fieldErrors.initial_fuel_pct =
      "El combustible inicial debe estar entre 0% y 100%.";
  }

  if (Object.keys(fieldErrors).length > 0 || !fuelParsed.success) {
    return { ok: false, fieldErrors };
  }

  return {
    ok: true,
    value: {
      model_name: trimmedModel,
      fuel_type: fuelParsed.data,
      tank_capacity_l: draft.tank_capacity_l,
      avg_consumption_l_100km: draft.avg_consumption_l_100km,
      initial_fuel_pct: draft.initial_fuel_pct,
    },
  };
}

export type SaveVehicleResult =
  | { ok: true; vehicle: VehicleProfileDTO }
  | { ok: false; fieldErrors: Partial<Record<VehicleField, string>> };

/**
 * Local-first service for managing the single active vehicle profile in v1.
 * Works 100% offline without `uid` or network. Outbox cloud sync events are
 * enqueued exclusively for registered users (`isRegistered && ownerId !== null`).
 */
export class VehicleService {
  private readonly repository: LocalRepository;
  private readonly generateId: () => string;
  private readonly now: () => string;

  constructor(
    repository: LocalRepository,
    options: VehicleServiceOptions = {},
  ) {
    this.repository = repository;
    this.generateId = options.generateId ?? defaultGenerateId;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  async getActiveVehicle(): Promise<VehicleProfileDTO | null> {
    const vehicles = await this.repository.listVehicles();
    return vehicles.find((v) => v.is_active) ?? null;
  }

  async saveVehicle(
    draft: VehicleDraftInput,
    context: VehicleWriteContext,
  ): Promise<SaveVehicleResult> {
    const validation = validateVehicleDraft(draft);
    if (!validation.ok) {
      return { ok: false, fieldErrors: validation.fieldErrors };
    }

    const existingActive = await this.getActiveVehicle();
    const updatedAt = this.now();
    const source = resolveVehicleSource(
      validation.value,
      context.selectedCatalogEntry,
    );

    const vehicle = VehicleProfileDTOSchema.parse({
      id: existingActive?.id ?? this.generateId(),
      owner_id: context.ownerId,
      is_active: true,
      source,
      model_name: validation.value.model_name,
      fuel_type: validation.value.fuel_type,
      tank_capacity_l: validation.value.tank_capacity_l,
      avg_consumption_l_100km: validation.value.avg_consumption_l_100km,
      initial_fuel_pct: validation.value.initial_fuel_pct,
      updated_at: updatedAt,
    });

    // Enforce v1 single-active-vehicle invariant locally.
    await this.repository.replaceVehicles([vehicle]);

    // Queue cloud backup only for registered users (FR-012).
    if (context.isRegistered && context.ownerId !== null) {
      const event = OutboxEventDTOSchema.parse({
        id: this.generateId(),
        entity_type: "vehicle",
        entity_id: vehicle.id,
        operation: "upsert",
        payload: { ...vehicle },
        status: "pending",
        attempts: 0,
        next_retry_at: null,
        last_error_code: null,
        created_at: updatedAt,
        updated_at: updatedAt,
      });
      await this.repository.enqueueOutboxEvent(event);
    }

    return { ok: true, vehicle };
  }

  async deleteActiveVehicle(
    context: Pick<VehicleWriteContext, "ownerId" | "isRegistered">,
  ): Promise<void> {
    const existingActive = await this.getActiveVehicle();
    if (!existingActive) {
      return;
    }

    const updatedAt = this.now();
    await this.repository.deleteVehicle(existingActive.id);

    if (context.isRegistered && context.ownerId !== null) {
      const event = OutboxEventDTOSchema.parse({
        id: this.generateId(),
        entity_type: "vehicle",
        entity_id: existingActive.id,
        operation: "delete",
        payload: { id: existingActive.id },
        status: "pending",
        attempts: 0,
        next_retry_at: null,
        last_error_code: null,
        created_at: updatedAt,
        updated_at: updatedAt,
      });
      await this.repository.enqueueOutboxEvent(event);
    }
  }

  async backfillOwnerId(uid: string): Promise<void> {
    await this.repository.backfillOwnerId(uid);
  }
}
