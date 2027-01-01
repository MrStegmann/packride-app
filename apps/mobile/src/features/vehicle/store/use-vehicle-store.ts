import { create } from "zustand";
import {
  DEFAULT_USER_PREFERENCES,
  type UserPreferences,
  type VehicleProfileDTO,
} from "@packride/shared-types";
import { safeLogger } from "../../../shared/safe-logger.ts";
import type {
  SaveVehicleResult,
  VehicleDraftInput,
  VehicleService,
  VehicleWriteContext,
} from "../services/vehicle-service.ts";

export interface VehiclePreferencesStorage {
  getUserPreferences(): UserPreferences;
  saveUserPreferences(patch: Partial<UserPreferences>): UserPreferences;
}

export interface VehicleStoreState {
  activeVehicle: VehicleProfileDTO | null;
  preferences: UserPreferences;
  isLoading: boolean;
  lastError: string | null;

  loadVehicle(): Promise<void>;
  saveVehicle(
    draft: VehicleDraftInput,
    context: VehicleWriteContext,
  ): Promise<SaveVehicleResult>;
  deleteActiveVehicle(
    context: Pick<VehicleWriteContext, "ownerId" | "isRegistered">,
  ): Promise<void>;
  backfillOwnerId(uid: string): Promise<void>;

  loadPreferences(): void;
  updatePreferences(patch: Partial<UserPreferences>): UserPreferences;
  clearError(): void;
}

export function createVehicleStore(
  service: VehicleService,
  prefsStorage: VehiclePreferencesStorage,
) {
  return create<VehicleStoreState>((set, get) => ({
    activeVehicle: null,
    preferences: { ...DEFAULT_USER_PREFERENCES },
    isLoading: false,
    lastError: null,

    async loadVehicle() {
      set({ isLoading: true, lastError: null });
      try {
        const activeVehicle = await service.getActiveVehicle();
        set({ activeVehicle, isLoading: false });
      } catch (error) {
        safeLogger.warn("vehicle_load_failed");
        set({
          isLoading: false,
          lastError:
            error instanceof Error
              ? error.message
              : "No se pudo cargar el vehículo.",
        });
      }
    },

    async saveVehicle(draft, context) {
      set({ isLoading: true, lastError: null });
      try {
        const result = await service.saveVehicle(draft, context);
        if (result.ok) {
          set({ activeVehicle: result.vehicle, isLoading: false });
        } else {
          set({ isLoading: false });
        }
        return result;
      } catch (error) {
        safeLogger.warn("vehicle_save_failed");
        const message =
          error instanceof Error
            ? error.message
            : "No se pudo guardar el vehículo.";
        set({ isLoading: false, lastError: message });
        return { ok: false, fieldErrors: {} };
      }
    },

    async deleteActiveVehicle(context) {
      set({ isLoading: true, lastError: null });
      try {
        await service.deleteActiveVehicle(context);
        set({ activeVehicle: null, isLoading: false });
      } catch (error) {
        safeLogger.warn("vehicle_delete_failed");
        set({
          isLoading: false,
          lastError:
            error instanceof Error
              ? error.message
              : "No se pudo eliminar el vehículo.",
        });
      }
    },

    async backfillOwnerId(uid) {
      try {
        await service.backfillOwnerId(uid);
        const activeVehicle = await service.getActiveVehicle();
        set({ activeVehicle });
      } catch {
        safeLogger.warn("vehicle_backfill_owner_failed");
      }
    },

    loadPreferences() {
      try {
        const preferences = prefsStorage.getUserPreferences();
        set({ preferences });
      } catch {
        safeLogger.warn("user_preferences_load_failed");
        set({ preferences: { ...DEFAULT_USER_PREFERENCES } });
      }
    },

    updatePreferences(patch) {
      try {
        const preferences = prefsStorage.saveUserPreferences(patch);
        set({ preferences, lastError: null });
        return preferences;
      } catch (error) {
        safeLogger.warn("user_preferences_save_failed");
        set({
          lastError:
            error instanceof Error
              ? error.message
              : "No se pudieron guardar las preferencias.",
        });
        return get().preferences;
      }
    },

    clearError() {
      set({ lastError: null });
    },
  }));
}
