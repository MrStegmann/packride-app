import type { PoiDTO } from "@packride/shared-types";
import type { NearestStopsResult } from "@packride/geo-core";

export const REMINDER_DEFAULTS = {
  stopFrequencyKm: 100,
  fuelPctThreshold: 20,
  fuelRangeKmThreshold: 50,
  maxSnoozes: 3,
  snoozeDistanceKm: 15,
  snoozeDurationMin: 15,
  alertTimeoutMs: 30_000,
} as const;

export type ReminderStatus = "idle" | "alert_shown" | "snoozed";
export type ReminderReason = "stop_interval" | "fuel_limit" | "consolidated";
export type ReminderSnoozeUnit = "km" | "min";

export interface ReminderState {
  status: ReminderStatus;
  reason: ReminderReason | null;
  snoozes: number;
  snooze_unit: ReminderSnoozeUnit | null;
  next_trigger_km: number | null;
  next_trigger_at_ms: number | null;
  shown_at_ms: number | null;
  fuel_limit_dismissed: boolean;
  last_anchor_km?: number;
  stop_frequency_km?: number;
}

export interface ReminderEvaluationInput {
  currentDistanceKm: number;
  nowMs: number;
  stopFrequencyKm?: number;
  autoSuggestFuelOnLimit?: boolean;
  isCopilot?: boolean;
  hasVehicle?: boolean;
  remainingFuelPct?: number | null;
  remainingRangeKm?: number | null;
  timeBasedTrip?: boolean;
}

export function createInitialReminderState(
  startDistanceKm = 0,
  stopFrequencyKm: number = REMINDER_DEFAULTS.stopFrequencyKm,
): ReminderState {
  return {
    status: "idle",
    reason: null,
    snoozes: 0,
    snooze_unit: null,
    next_trigger_km: startDistanceKm + stopFrequencyKm,
    next_trigger_at_ms: null,
    shown_at_ms: null,
    fuel_limit_dismissed: false,
    last_anchor_km: startDistanceKm,
    stop_frequency_km: stopFrequencyKm,
  };
}

/**
 * Evaluates whether a stop/fuel reminder should be shown or auto-hidden (30 s timeout).
 * - Consolidates simultaneous triggers prioritizing fuel (`consolidated`).
 * - Excludes copilots from personal fuel autonomy alerts.
 * - Timeout hides the alert WITHOUT consuming a snooze.
 */
export function evaluateReminderTick(
  state: ReminderState,
  input: ReminderEvaluationInput,
): { state: ReminderState; didTrigger: boolean; didTimeout: boolean } {
  // Auto-hide after 30 s without consuming a snooze; advance cycle/suppress
  // so the next tick does not immediately re-trigger the dismissed alert.
  if (
    state.status === "alert_shown" &&
    state.shown_at_ms !== null &&
    input.nowMs - state.shown_at_ms >= REMINDER_DEFAULTS.alertTimeoutMs
  ) {
    const stopFrequencyKm = input.stopFrequencyKm ?? REMINDER_DEFAULTS.stopFrequencyKm;
    const timedOutFuel =
      state.reason === "fuel_limit" || state.reason === "consolidated";
    return {
      state: {
        ...state,
        status: "idle",
        reason: null,
        shown_at_ms: null,
        next_trigger_km: input.currentDistanceKm + stopFrequencyKm,
        next_trigger_at_ms: null,
        fuel_limit_dismissed: timedOutFuel ? true : state.fuel_limit_dismissed,
        last_anchor_km: input.currentDistanceKm,
        stop_frequency_km: stopFrequencyKm,
      },
      didTrigger: false,
      didTimeout: true,
    };
  }

  if (state.status === "alert_shown") {
    return { state, didTrigger: false, didTimeout: false };
  }

  const stopFrequencyKm =
    input.stopFrequencyKm ??
    state.stop_frequency_km ??
    REMINDER_DEFAULTS.stopFrequencyKm;
  const anchorKm = state.last_anchor_km ?? 0;
  const stopFrequencyChangedWhileIdle =
    state.status === "idle" &&
    input.stopFrequencyKm !== undefined &&
    input.stopFrequencyKm !== state.stop_frequency_km;
  const baseState: ReminderState = stopFrequencyChangedWhileIdle
    ? {
        ...state,
        next_trigger_km: anchorKm + input.stopFrequencyKm!,
        stop_frequency_km: input.stopFrequencyKm,
      }
    : state;

  const autoSuggestFuel = input.autoSuggestFuelOnLimit ?? true;
  const isCopilot = input.isCopilot ?? false;
  const hasVehicle = input.hasVehicle ?? false;

  const fuelDue =
    !isCopilot &&
    hasVehicle &&
    autoSuggestFuel &&
    !baseState.fuel_limit_dismissed &&
    ((input.remainingFuelPct !== null &&
      input.remainingFuelPct !== undefined &&
      input.remainingFuelPct <= REMINDER_DEFAULTS.fuelPctThreshold) ||
      (input.remainingRangeKm !== null &&
        input.remainingRangeKm !== undefined &&
        input.remainingRangeKm <= REMINDER_DEFAULTS.fuelRangeKmThreshold));

  const timeSnoozeDue =
    baseState.status === "snoozed" &&
    baseState.next_trigger_at_ms !== null &&
    input.nowMs >= baseState.next_trigger_at_ms;

  const kmTrigger = baseState.next_trigger_km ?? anchorKm + stopFrequencyKm;
  const distanceDue =
    baseState.status === "snoozed" && baseState.snooze_unit === "min"
      ? timeSnoozeDue
      : input.currentDistanceKm >= kmTrigger;

  // While snoozed, suppress ALL triggers (including fuel_limit/consolidated)
  // until the snooze distance or timestamp threshold is reached.
  if (baseState.status === "snoozed") {
    const snoozeDue =
      baseState.snooze_unit === "min" ? timeSnoozeDue : distanceDue;
    if (!snoozeDue) {
      return { state: baseState, didTrigger: false, didTimeout: false };
    }
  } else if (!fuelDue && !distanceDue && !timeSnoozeDue) {
    return { state: baseState, didTrigger: false, didTimeout: false };
  }

  const reason: ReminderReason =
    fuelDue && distanceDue
      ? "consolidated"
      : fuelDue
      ? "fuel_limit"
      : baseState.status === "snoozed" && baseState.reason
      ? baseState.reason
      : "stop_interval";

  const snoozeUnit: ReminderSnoozeUnit = input.timeBasedTrip ? "min" : "km";

  return {
    state: {
      ...baseState,
      status: "alert_shown",
      reason,
      snooze_unit: snoozeUnit,
      shown_at_ms: input.nowMs,
      next_trigger_at_ms: null,
    },
    didTrigger: true,
    didTimeout: false,
  };
}

/**
 * Snoozes an active reminder (+15 km or +15 min). Enforces strict max of 3 snoozes.
 */
export function snoozeReminder(
  state: ReminderState,
  currentDistanceKm: number,
  nowMs: number,
): { state: ReminderState; accepted: boolean } {
  if (state.status !== "alert_shown") {
    return { state, accepted: false };
  }
  if (state.snoozes >= REMINDER_DEFAULTS.maxSnoozes) {
    return { state, accepted: false };
  }

  const unit: ReminderSnoozeUnit = state.snooze_unit ?? "km";
  return {
    accepted: true,
    state: {
      ...state,
      status: "snoozed",
      snoozes: state.snoozes + 1,
      snooze_unit: unit,
      shown_at_ms: null,
      next_trigger_km:
        unit === "km"
          ? currentDistanceKm + REMINDER_DEFAULTS.snoozeDistanceKm
          : state.next_trigger_km,
      next_trigger_at_ms:
        unit === "min"
          ? nowMs + REMINDER_DEFAULTS.snoozeDurationMin * 60_000
          : null,
    },
  };
}

/**
 * Dismisses the active reminder (NO): resets cycle and snoozes = 0.
 */
export function dismissReminder(
  state: ReminderState,
  currentDistanceKm: number,
  stopFrequencyKm: number = REMINDER_DEFAULTS.stopFrequencyKm,
): ReminderState {
  const dismissFuel =
    state.reason === "fuel_limit" || state.reason === "consolidated";
  return {
    status: "idle",
    reason: null,
    snoozes: 0,
    snooze_unit: null,
    next_trigger_km: currentDistanceKm + stopFrequencyKm,
    next_trigger_at_ms: null,
    shown_at_ms: null,
    fuel_limit_dismissed: dismissFuel ? true : state.fuel_limit_dismissed,
    last_anchor_km: currentDistanceKm,
    stop_frequency_km: stopFrequencyKm,
  };
}

/**
 * Picks the primary valid POI candidate to propose when the user answers YES.
 * - For `fuel_limit` and `consolidated` reminders: selects `nearestStops.fuel.poi`
 *   (**never** `next_fuel` automatically).
 * - For `stop_interval` reminders: selects the closest primary valid candidate
 *   among `fuel`, `restaurant`, and `rest_area`.
 */
export function selectPrimaryReminderCandidate(
  reason: ReminderReason | null,
  nearestStops: NearestStopsResult<PoiDTO>,
): PoiDTO | null {
  const wantsFuel = reason === "fuel_limit" || reason === "consolidated";
  if (wantsFuel) {
    return nearestStops.fuel?.poi ?? null;
  }

  const candidates = [
    nearestStops.fuel,
    nearestStops.restaurant,
    nearestStops.rest_area,
  ].filter((c): c is NonNullable<typeof c> => c !== null);

  if (candidates.length === 0) {
    return null;
  }

  candidates.sort((a, b) => a.distance_to_exit_m - b.distance_to_exit_m);
  return candidates[0]!.poi;
}

/**
 * Accepts the active reminder (YES): resets snoozes = 0 and selects the primary valid POI.
 */
export function acceptReminder(
  state: ReminderState,
  currentDistanceKm: number,
  nearestStops: NearestStopsResult<PoiDTO>,
  stopFrequencyKm: number = REMINDER_DEFAULTS.stopFrequencyKm,
): { state: ReminderState; proposedPoi: PoiDTO | null } {
  const proposedPoi = selectPrimaryReminderCandidate(state.reason, nearestStops);
  return {
    proposedPoi,
    state: {
      ...state,
      status: "idle",
      reason: null,
      snoozes: 0,
      snooze_unit: null,
      next_trigger_km: currentDistanceKm + stopFrequencyKm,
      next_trigger_at_ms: null,
      shown_at_ms: null,
      last_anchor_km: currentDistanceKm,
      stop_frequency_km: stopFrequencyKm,
    },
  };
}

/**
 * Resets snooze counter after completing a real stop.
 */
export function resetReminderAfterStop(
  state: ReminderState,
  currentDistanceKm: number,
  stopFrequencyKm: number = REMINDER_DEFAULTS.stopFrequencyKm,
): ReminderState {
  return {
    ...state,
    status: "idle",
    reason: null,
    snoozes: 0,
    snooze_unit: null,
    next_trigger_km: currentDistanceKm + stopFrequencyKm,
    next_trigger_at_ms: null,
    shown_at_ms: null,
    last_anchor_km: currentDistanceKm,
    stop_frequency_km: stopFrequencyKm,
  };
}

/**
 * Resets fuel reminder cycle after confirming a refuel.
 */
export function resetFuelCycleAfterRefuel(state: ReminderState): ReminderState {
  return {
    ...state,
    fuel_limit_dismissed: false,
    snoozes: 0,
  };
}
