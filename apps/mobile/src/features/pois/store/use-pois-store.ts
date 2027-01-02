import { create } from "zustand";
import {
  evaluateTop3Candidates,
  getTop3RefreshPolicy,
  projectPoisOntoRoute,
  type LatLng,
  type Top3Result,
} from "@packride/geo-core";
import { matchReminderIntent } from "@packride/voice-intents";
import type {
  PoiCategory,
  PoiDTO,
  RefuelLogLocal,
  RoutingMatrixRequest,
  RoutingMatrixResponse,
  Top3Layout,
} from "@packride/shared-types";
import type { PoisProxyClient } from "../services/pois-proxy-client.ts";
import {
  createInitialDwellDetectorState,
  evaluateDwellSample,
  type DwellDetectorState,
} from "../services/refuel-detector.ts";
import {
  parseDecimalInput,
  type RefuelRepository,
} from "../services/refuel-repository.ts";
import {
  acceptReminder,
  createInitialReminderState,
  dismissReminder,
  evaluateReminderTick,
  REMINDER_DEFAULTS,
  resetFuelCycleAfterRefuel,
  resetReminderAfterStop,
  snoozeReminder,
  type ReminderEvaluationInput,
  type ReminderState,
} from "../services/reminder-engine.ts";

export interface ReminderSpeaker {
  speak(text: string): void;
}

export interface RouteMatrixClient {
  calculateRouteDistances(
    payload: RoutingMatrixRequest,
    signal?: AbortSignal,
  ): Promise<RoutingMatrixResponse>;
}

export interface PoisStoreDeps {
  prefs?: {
    getPoiCategoryOverride(groupId: string): PoiCategory[] | null;
    setPoiCategoryOverride(groupId: string, categories: PoiCategory[] | null): void;
  };
  proxyClient?: PoisProxyClient;
  routeMatrixClient?: RouteMatrixClient;
  refuelRepo?: RefuelRepository;
  speaker?: ReminderSpeaker;
  onProposeStop?: (poi: PoiDTO) => Promise<void>;
  onUpdateVehicleFuel?: (nextFuelPct: number) => Promise<void> | void;
  createId?: () => string;
  now?: () => number;
}

export interface PoiRouteMetrics {
  distance_m: number | null;
  duration_sec: number | null;
}

export interface PoisStoreState {
  groupId: string | null;
  groupDefaultCategories: PoiCategory[];
  localCategoryOverride: PoiCategory[] | null;
  pois: PoiDTO[];
  routeMetricsByPoiId: Record<string, PoiRouteMetrics>;
  routePolyline: LatLng[];
  cumulativeDistances: number[];
  userProgressM: number;
  top3Layout: Top3Layout;
  isLoadingPois: boolean;
  fromCorridorCache: boolean;
  pricesOutOfCoverage: boolean;
  lastErrorCode: string | null;
  reminder: ReminderState;
  acceptedStopPoi: PoiDTO | null;
  dwellState: DwellDetectorState;
  refuelPromptVisible: boolean;
  refuelPromptStation: PoiDTO | null;
  noCandidateNotice: boolean;
  lastRefuelLog: RefuelLogLocal | null;

  initializeForGroup: (
    groupId: string,
    defaultCategories: PoiCategory[],
    layout?: Top3Layout,
    stopFrequencyKm?: number,
  ) => void;
  syncStopFrequency: (stopFrequencyKm: number) => void;
  resetReminder: (startDistanceKm?: number, stopFrequencyKm?: number) => void;
  setLocalCategoryOverride: (categories: PoiCategory[] | null) => void;
  toggleLocalCategory: (category: PoiCategory) => void;
  setPois: (pois: PoiDTO[]) => void;
  setRoutePolyline: (
    polyline: readonly LatLng[],
    cumulativeDistances?: readonly number[],
  ) => void;
  setUserProgressM: (progressM: number) => void;
  setTop3Layout: (layout: Top3Layout) => void;
  setAcceptedStopPoi: (poi: PoiDTO | null) => void;
  getEffectiveCategories: () => PoiCategory[];
  getVisiblePois: () => PoiDTO[];
  getTop3: () => Top3Result;
  getNearestTop3DistanceM: () => number | null;

  fetchPoisForLocation: (
    lat: number,
    lng: number,
    options?: { includePrices?: boolean; pricesOnly?: boolean },
  ) => Promise<boolean>;
  refreshPoiRouteDistances: (
    origin: LatLng,
    headingDeg?: number | null,
  ) => Promise<boolean>;

  tickReminder: (input: ReminderEvaluationInput) => void;
  handleReminderYes: (currentDistanceKm: number, stopFrequencyKm?: number) => Promise<void>;
  handleReminderNo: (currentDistanceKm: number, stopFrequencyKm?: number) => void;
  handleReminderSnooze: (currentDistanceKm: number) => boolean;
  handleReminderVoice: (
    utterance: string,
    currentDistanceKm: number,
    stopFrequencyKm?: number,
  ) => Promise<boolean>;
  dismissNoCandidateNotice: () => void;

  processDwellSample: (input: {
    lat: number;
    lng: number;
    speedKmh: number;
    nowMs: number;
    isCopilot: boolean;
    currentDistanceKm: number;
    stopFrequencyKm?: number;
  }) => void;

  dismissRefuelPrompt: () => void;
  confirmRefuel: (input: {
    isFullTank: boolean;
    litersRaw?: string;
    totalPriceRaw?: string;
    vehicleId?: string | null;
    tankCapacityL?: number | null;
    currentFuelPct?: number | null;
  }) => Promise<{ ok: boolean; error?: string }>;
}

const DEFAULT_CATEGORIES: PoiCategory[] = ["fuel", "rest_area"];

function defaultUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function getReminderSpeech(reason: ReminderState["reason"]): string {
  if (reason === "fuel_limit") {
    return "Nivel de combustible bajo. ¿Quieres proponer la gasolinera más cercana?";
  }
  if (reason === "consolidated") {
    return "Toca parar y tienes combustible bajo. ¿Quieres proponer la próxima gasolinera?";
  }
  return "Has alcanzado tu intervalo de parada. ¿Quieres proponer la próxima parada?";
}

function createDefaultMemoryPrefs() {
  const map = new Map<string, PoiCategory[]>();
  return {
    getPoiCategoryOverride: (groupId: string) => map.get(groupId) ?? null,
    setPoiCategoryOverride: (groupId: string, categories: PoiCategory[] | null) => {
      if (categories === null) {
        map.delete(groupId);
      } else {
        map.set(groupId, categories);
      }
    },
  };
}

export function createPoisStore(deps: PoisStoreDeps = {}) {
  const prefs = deps.prefs ?? createDefaultMemoryPrefs();
  const createId = deps.createId ?? defaultUuid;
  const now = deps.now ?? (() => Date.now());

  return create<PoisStoreState>((set, get) => ({
    groupId: null,
    groupDefaultCategories: [...DEFAULT_CATEGORIES],
    localCategoryOverride: null,
    pois: [],
    routeMetricsByPoiId: {},
    routePolyline: [],
    cumulativeDistances: [],
    userProgressM: 0,
    top3Layout: "separated",
    isLoadingPois: false,
    fromCorridorCache: false,
    pricesOutOfCoverage: false,
    lastErrorCode: null,
    reminder: createInitialReminderState(0, REMINDER_DEFAULTS.stopFrequencyKm),
    acceptedStopPoi: null,
    dwellState: createInitialDwellDetectorState(),
    refuelPromptVisible: false,
    refuelPromptStation: null,
    noCandidateNotice: false,
    lastRefuelLog: null,

    initializeForGroup(groupId, defaultCategories, layout, stopFrequencyKm) {
      const override = prefs.getPoiCategoryOverride(groupId);
      const isSwitchingGroup = get().groupId !== groupId;
      const currentReminder = get().reminder;
      let nextReminder = currentReminder;
      if (isSwitchingGroup) {
        nextReminder = createInitialReminderState(
          0,
          stopFrequencyKm ?? REMINDER_DEFAULTS.stopFrequencyKm,
        );
      } else if (
        stopFrequencyKm !== undefined &&
        currentReminder.status === "idle" &&
        currentReminder.stop_frequency_km !== stopFrequencyKm
      ) {
        const anchorKm = currentReminder.last_anchor_km ?? 0;
        nextReminder = {
          ...currentReminder,
          next_trigger_km: anchorKm + stopFrequencyKm,
          stop_frequency_km: stopFrequencyKm,
        };
      }
      set({
        groupId,
        groupDefaultCategories:
          defaultCategories.length > 0 ? [...defaultCategories] : [...DEFAULT_CATEGORIES],
        localCategoryOverride: override,
        ...(layout ? { top3Layout: layout } : {}),
        noCandidateNotice: false,
        reminder: nextReminder,
      });
    },

    syncStopFrequency(stopFrequencyKm) {
      const currentReminder = get().reminder;
      if (
        currentReminder.status !== "idle" ||
        currentReminder.stop_frequency_km === stopFrequencyKm
      ) {
        return;
      }
      const anchorKm = currentReminder.last_anchor_km ?? 0;
      set({
        reminder: {
          ...currentReminder,
          next_trigger_km: anchorKm + stopFrequencyKm,
          stop_frequency_km: stopFrequencyKm,
        },
      });
    },

    resetReminder(
      startDistanceKm = 0,
      stopFrequencyKm = REMINDER_DEFAULTS.stopFrequencyKm,
    ) {
      set({
        reminder: createInitialReminderState(startDistanceKm, stopFrequencyKm),
        noCandidateNotice: false,
      });
    },

    setLocalCategoryOverride(categories) {
      const { groupId } = get();
      const next = categories ? Array.from(new Set(categories)) : null;
      if (groupId) {
        prefs.setPoiCategoryOverride(groupId, next);
      }
      set({ localCategoryOverride: next });
    },

    toggleLocalCategory(category) {
      const effective = new Set(get().getEffectiveCategories());
      if (effective.has(category)) {
        effective.delete(category);
      } else {
        effective.add(category);
      }
      get().setLocalCategoryOverride(Array.from(effective));
    },

    setPois(pois) {
      const { routePolyline, cumulativeDistances } = get();
      set({
        pois:
          routePolyline.length >= 2
            ? projectPoisOntoRoute(
                pois,
                routePolyline,
                undefined,
                cumulativeDistances,
              )
            : pois,
        routeMetricsByPoiId: {},
      });
    },

    setRoutePolyline(polyline, cumulativeDistances) {
      const nextPolyline = [...polyline];
      const nextCum =
        cumulativeDistances && cumulativeDistances.length === nextPolyline.length
          ? [...cumulativeDistances]
          : [];
      const { pois } = get();
      set({
        routePolyline: nextPolyline,
        cumulativeDistances: nextCum,
        pois:
          nextPolyline.length >= 2 && pois.length > 0
            ? projectPoisOntoRoute(pois, nextPolyline, undefined, nextCum, {
                forceReproject: true,
              })
            : pois,
      });
    },

    setUserProgressM(progressM) {
      const safeProgressM = Math.max(0, progressM);
      const nearestM = get().getNearestTop3DistanceM();
      const stepM = getTop3RefreshPolicy(nearestM).localStepM;
      const quantized = Math.round(safeProgressM / stepM) * stepM;
      if (quantized === get().userProgressM) {
        return;
      }
      set({ userProgressM: quantized });
    },

    setTop3Layout(layout) {
      set({ top3Layout: layout });
    },

    setAcceptedStopPoi(poi) {
      set({
        acceptedStopPoi: poi,
        dwellState: createInitialDwellDetectorState(),
      });
    },

    getEffectiveCategories() {
      const { localCategoryOverride, groupDefaultCategories } = get();
      return localCategoryOverride ?? groupDefaultCategories;
    },

    getVisiblePois() {
      const activeSet = new Set(get().getEffectiveCategories());
      return get().pois.filter((poi) => activeSet.has(poi.category));
    },

    getTop3() {
      const { pois, routeMetricsByPoiId, userProgressM, top3Layout } = get();
      const hasMetrics = Object.keys(routeMetricsByPoiId).length > 0;
      const poisForRanking = hasMetrics
        ? pois.map((poi) => {
            const metrics = routeMetricsByPoiId[poi.id];
            if (!metrics) {
              return poi;
            }
            return {
              ...poi,
              route_distance_m: metrics.distance_m,
              route_duration_sec: metrics.duration_sec,
            };
          })
        : pois;
      return evaluateTop3Candidates(
        poisForRanking,
        userProgressM,
        get().getEffectiveCategories(),
        top3Layout,
      );
    },

    getNearestTop3DistanceM() {
      const { pois, routeMetricsByPoiId, userProgressM } = get();
      if (pois.length === 0) {
        return null;
      }
      const activeSet = new Set(get().getEffectiveCategories());
      let nearest = Number.POSITIVE_INFINITY;
      for (const poi of pois) {
        if (poi.category !== "fuel" && !activeSet.has(poi.category)) {
          continue;
        }
        if (poi.oneway_opposite) {
          continue;
        }
        if (poi.exit_s_m !== null && userProgressM > poi.exit_s_m + 30) {
          continue;
        }
        const metricDist = routeMetricsByPoiId[poi.id]?.distance_m;
        const dist =
          typeof metricDist === "number" &&
          Number.isFinite(metricDist) &&
          metricDist >= 0
            ? metricDist
            : poi.exit_s_m !== null && Number.isFinite(poi.exit_s_m)
              ? Math.max(0, poi.exit_s_m - userProgressM)
              : Number.POSITIVE_INFINITY;
        if (dist < nearest) {
          nearest = dist;
        }
      }
      return Number.isFinite(nearest) ? nearest : null;
    },

    async fetchPoisForLocation(lat, lng, options) {
      if (!deps.proxyClient) {
        return false;
      }
      const groupId = get().groupId ?? "default";
      const categories = get().getEffectiveCategories();
      set({ isLoadingPois: true, lastErrorCode: null });

      const result = await deps.proxyClient.fetchPois({
        groupId,
        lat,
        lng,
        categories,
        includePrices: options?.includePrices,
        pricesOnly: options?.pricesOnly,
      });

      const currentPois = get().pois;
      const shouldKeepExistingPois =
        result.errorCode !== null &&
        result.pois.length === 0 &&
        currentPois.length > 0;
      const { routePolyline, cumulativeDistances } = get();
      const enrichedPois = shouldKeepExistingPois
        ? currentPois
        : routePolyline.length >= 2
          ? projectPoisOntoRoute(
              result.pois,
              routePolyline,
              undefined,
              cumulativeDistances,
            )
          : result.pois;

      set({
        pois: enrichedPois,
        ...(shouldKeepExistingPois ? {} : { routeMetricsByPoiId: {} }),
        isLoadingPois: false,
        fromCorridorCache: shouldKeepExistingPois
          ? get().fromCorridorCache
          : result.fromCorridorCache,
        pricesOutOfCoverage: result.outOfCoverage,
        lastErrorCode: result.errorCode,
      });

      return result.errorCode === null;
    },

    async refreshPoiRouteDistances(origin, headingDeg) {
      if (!deps.routeMatrixClient) {
        return false;
      }
      const { pois, userProgressM } = get();
      if (pois.length === 0) {
        return false;
      }
      const activeSet = new Set(get().getEffectiveCategories());
      // Select up to 25 forward active candidates (fuel prioritized) for road-route calculation.
      const eligible = pois
        .filter((poi) => {
          if (poi.category !== "fuel" && !activeSet.has(poi.category)) {
            return false;
          }
          if (poi.oneway_opposite) {
            return false;
          }
          if (poi.exit_s_m !== null && userProgressM > poi.exit_s_m + 30) {
            return false;
          }
          return true;
        })
        .sort((a, b) => {
          if (a.category === "fuel" && b.category !== "fuel") {
            return -1;
          }
          if (b.category === "fuel" && a.category !== "fuel") {
            return 1;
          }
          return (a.exit_s_m ?? Infinity) - (b.exit_s_m ?? Infinity);
        })
        .slice(0, 25);

      if (eligible.length === 0) {
        return false;
      }

      const normalizedHeading =
        typeof headingDeg === "number" && Number.isFinite(headingDeg)
          ? ((headingDeg % 360) + 360) % 360
          : undefined;

      try {
        const response = await deps.routeMatrixClient.calculateRouteDistances({
          origin: { lat: origin.lat, lng: origin.lng },
          ...(normalizedHeading !== undefined
            ? { origin_heading_deg: normalizedHeading }
            : {}),
          targets: eligible.map((poi) => ({
            id: poi.id,
            lat: poi.lat,
            lng: poi.lng,
          })),
        });

        set((state) => {
          const nextMetrics: Record<string, PoiRouteMetrics> = {
            ...state.routeMetricsByPoiId,
          };
          for (const r of response.results) {
            nextMetrics[r.id] = {
              distance_m: r.distance_m,
              duration_sec: r.duration_sec,
            };
          }
          return { routeMetricsByPoiId: nextMetrics };
        });
        return true;
      } catch {
        return false;
      }
    },

    tickReminder(input) {
      const prev = get().reminder;
      const res = evaluateReminderTick(prev, input);
      if (res.state !== prev) {
        set({ reminder: res.state });
      }
      if (res.didTrigger && deps.speaker) {
        deps.speaker.speak(getReminderSpeech(res.state.reason));
      }
    },

    async handleReminderYes(currentDistanceKm, stopFrequencyKm) {
      const top3 = get().getTop3();
      const { state, proposedPoi } = acceptReminder(
        get().reminder,
        currentDistanceKm,
        top3,
        stopFrequencyKm,
      );
      set({
        reminder: state,
        noCandidateNotice: proposedPoi === null,
      });
      if (proposedPoi && deps.onProposeStop) {
        await deps.onProposeStop(proposedPoi);
      }
    },

    handleReminderNo(currentDistanceKm, stopFrequencyKm) {
      const next = dismissReminder(
        get().reminder,
        currentDistanceKm,
        stopFrequencyKm,
      );
      set({ reminder: next, noCandidateNotice: false });
    },

    dismissNoCandidateNotice() {
      if (get().noCandidateNotice) {
        set({ noCandidateNotice: false });
      }
    },

    handleReminderSnooze(currentDistanceKm) {
      const res = snoozeReminder(get().reminder, currentDistanceKm, now());
      if (res.accepted) {
        set({ reminder: res.state });
      }
      return res.accepted;
    },

    async handleReminderVoice(utterance, currentDistanceKm, stopFrequencyKm) {
      const intent = matchReminderIntent(utterance);
      if (!intent) {
        return false;
      }
      if (intent === "VOTE_YES") {
        await get().handleReminderYes(currentDistanceKm, stopFrequencyKm);
        return true;
      }
      if (intent === "VOTE_NO") {
        get().handleReminderNo(currentDistanceKm, stopFrequencyKm);
        return true;
      }
      return get().handleReminderSnooze(currentDistanceKm);
    },

    processDwellSample(input) {
      const prevDwell = get().dwellState;
      const res = evaluateDwellSample(prevDwell, {
        lat: input.lat,
        lng: input.lng,
        speedKmh: input.speedKmh,
        nowMs: input.nowMs,
        acceptedStopPoi: get().acceptedStopPoi,
        knownPois: get().pois,
        isCopilot: input.isCopilot,
      });

      const dwellChanged =
        prevDwell.stopStartedAtMs !== res.state.stopStartedAtMs ||
        prevDwell.refuelStartedAtMs !== res.state.refuelStartedAtMs ||
        prevDwell.activeStation?.id !== res.state.activeStation?.id ||
        prevDwell.stopCompletedEmitted !== res.state.stopCompletedEmitted ||
        prevDwell.refuelPromptEmitted !== res.state.refuelPromptEmitted;

      if (!dwellChanged && !res.emitStopCompleted && !res.emitRefuelPrompt) {
        return;
      }

      const patch: Partial<PoisStoreState> = {};
      if (dwellChanged) {
        patch.dwellState = res.state;
      }
      if (res.emitStopCompleted) {
        patch.reminder = resetReminderAfterStop(
          get().reminder,
          input.currentDistanceKm,
          input.stopFrequencyKm,
        );
      }
      if (res.emitRefuelPrompt) {
        patch.refuelPromptVisible = true;
        patch.refuelPromptStation = res.station;
      }
      set(patch);
    },

    dismissRefuelPrompt() {
      set({ refuelPromptVisible: false, refuelPromptStation: null });
    },

    async confirmRefuel(input) {
      let liters: number | null = null;
      if (!input.isFullTank) {
        const parsedLiters = parseDecimalInput(input.litersRaw ?? "");
        if (parsedLiters === null || parsedLiters <= 0) {
          return { ok: false, error: "Introduce litros válidos (> 0)." };
        }
        liters = parsedLiters;
      }

      let totalPriceEur: number | null = null;
      if (input.totalPriceRaw && input.totalPriceRaw.trim().length > 0) {
        const parsedPrice = parseDecimalInput(input.totalPriceRaw);
        if (parsedPrice === null || parsedPrice < 0) {
          return { ok: false, error: "Precio total inválido (>= 0)." };
        }
        totalPriceEur = parsedPrice;
      }

      const station = get().refuelPromptStation;
      const log: RefuelLogLocal = {
        id: createId(),
        vehicle_id: input.vehicleId ?? null,
        group_id: get().groupId,
        is_full_tank: input.isFullTank,
        liters,
        total_price_eur: totalPriceEur,
        station_poi_id: station?.id ?? null,
        station_name: station?.name ?? null,
        created_at: new Date(now()).toISOString(),
      };

      if (deps.refuelRepo) {
        await deps.refuelRepo.save(log);
      }

      if (
        deps.onUpdateVehicleFuel &&
        input.tankCapacityL &&
        input.tankCapacityL > 0
      ) {
        const nextPct = input.isFullTank
          ? 100
          : Math.min(
              100,
              Math.max(
                0,
                (input.currentFuelPct ?? 0) +
                  ((liters ?? 0) / input.tankCapacityL) * 100,
              ),
            );
        await deps.onUpdateVehicleFuel(nextPct);
      }

      set({
        lastRefuelLog: log,
        refuelPromptVisible: false,
        refuelPromptStation: null,
        reminder: resetFuelCycleAfterRefuel(get().reminder),
      });

      return { ok: true };
    },
  }));
}

export const usePoisStore = createPoisStore();
