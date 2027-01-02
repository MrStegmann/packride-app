import { create } from "zustand";
import {
  DEFAULT_ROUTE_OPTIONS,
  type ErrorCode,
  type ExclusionKey,
  type GroupRouteDTO,
  type RouteOptions,
  type RoutePoint,
  type RouteWaypointDTO,
  type RoutingProvider,
  type TripStatus,
} from "@packride/shared-types";
import {
  GroupRouteServiceError,
  type GroupRouteService,
} from "../services/group-route-service.ts";
import type { GroupRouteRealtimeManager } from "../services/group-route-realtime.ts";
import {
  RouteProxyError,
  type RouteProxyClient,
} from "../services/route-proxy-client.ts";

export interface RouteStoreState {
  groupId: string | null;
  currentUserId: string | null;
  routeId: string | null;
  status: TripStatus;
  options: RouteOptions;
  origin: RoutePoint | null;
  destination: RoutePoint | null;
  waypoints: RouteWaypointDTO[];
  polyline: string | null;
  distanceM: number | null;
  etaSec: number | null;
  provider: RoutingProvider | null;
  degraded: boolean;
  unappliedExclusions: ExclusionKey[];
  isLoading: boolean;
  isCalculating: boolean;
  isRerouting: boolean;
  isSaving: boolean;
  isStarting: boolean;
  isEnding: boolean;
  errorCode: ErrorCode | null;
  errorMessage: string | null;

  setContext(groupId: string, currentUserId: string | null): void;
  applySyncedRoute(route: GroupRouteDTO): void;
  loadActiveRoute(groupId: string): Promise<void>;
  subscribeToGroupRoute(
    groupId: string,
    callbacks?: {
      onRouteCompleted?: (route: GroupRouteDTO) => void;
      onActiveRouteCleared?: () => void;
    },
  ): () => void;
  setOrigin(point: RoutePoint): void;
  setDestination(point: RoutePoint): void;
  addWaypoint(point: RoutePoint): void;
  updateWaypoint(waypointId: string, point: RoutePoint): void;
  removeWaypoint(waypointId: string): void;
  moveWaypoint(fromIndex: number, toIndex: number): void;
  toggleExclusion(key: ExclusionKey): void;
  recalculateRoute(): Promise<void>;
  rerouteFromGps(
    currentPoint: RoutePoint,
    opts?: { syncToGroup?: boolean; headingDeg?: number | null },
  ): Promise<boolean>;
  startTrip(): Promise<boolean>;
  endTrip(): Promise<boolean>;
  clearError(): void;
  reset(): void;
}

export interface CreateRouteStoreDeps {
  proxyClient: RouteProxyClient;
  routeService: GroupRouteService;
  realtimeManager?: GroupRouteRealtimeManager;
  downloadOfflineCorridor?: (polyline: string, routeId: string) => Promise<void>;
}

let waypointSeq = 0;

function nextWaypointId(): string {
  waypointSeq += 1;
  return `wp-${Date.now()}-${waypointSeq}`;
}

function reindexWaypoints(list: RouteWaypointDTO[]): RouteWaypointDTO[] {
  return list.map((wp, idx) => ({ ...wp, order: idx + 1 }));
}

function createInitialData() {
  return {
    groupId: null as string | null,
    currentUserId: null as string | null,
    routeId: null as string | null,
    status: "planning" as TripStatus,
    options: { ...DEFAULT_ROUTE_OPTIONS },
    origin: null as RoutePoint | null,
    destination: null as RoutePoint | null,
    waypoints: [] as RouteWaypointDTO[],
    polyline: null as string | null,
    distanceM: null as number | null,
    etaSec: null as number | null,
    provider: null as RoutingProvider | null,
    degraded: false,
    unappliedExclusions: [] as ExclusionKey[],
    isLoading: false,
    isCalculating: false,
    isRerouting: false,
    isSaving: false,
    isStarting: false,
    isEnding: false,
    errorCode: null as ErrorCode | null,
    errorMessage: null as string | null,
  };
}

export function createRouteStore(deps: CreateRouteStoreDeps) {
  return create<RouteStoreState>((set, get) => ({
    ...createInitialData(),

    setContext(groupId, currentUserId) {
      set({ groupId, currentUserId });
    },

    applySyncedRoute(route) {
      if (route.status === "completed") {
        const current = get();
        if (current.routeId && current.routeId !== route.id) {
          return;
        }
        set({
          ...createInitialData(),
          groupId: route.group_id,
          currentUserId: current.currentUserId,
        });
        return;
      }

      set({
        groupId: route.group_id,
        routeId: route.id,
        status: route.status,
        options: { ...route.options },
        origin: route.origin,
        destination: route.destination,
        waypoints: reindexWaypoints(route.waypoints),
        polyline: route.polyline,
        distanceM: route.distance_m,
        etaSec: route.eta_sec,
        provider: route.provider,
        degraded: route.degraded,
        unappliedExclusions: [...route.unapplied_exclusions],
      });
    },

    async loadActiveRoute(groupId) {
      if (get().isEnding) {
        return;
      }
      set({ isLoading: true, errorCode: null, errorMessage: null, groupId });
      try {
        const route = await deps.routeService.getActiveRoute(groupId);
        if (get().isEnding) {
          return;
        }
        if (route) {
          get().applySyncedRoute(route);
        } else if (get().groupId === groupId && get().routeId !== null) {
          set({
            ...createInitialData(),
            groupId,
            currentUserId: get().currentUserId,
          });
        }
      } catch (err) {
        if (get().isEnding) {
          return;
        }
        if (err instanceof GroupRouteServiceError) {
          set({ errorCode: err.code, errorMessage: err.message });
        } else {
          set({
            errorCode: "VALIDATION_ERROR",
            errorMessage: "No se pudo cargar la ruta del grupo.",
          });
        }
      } finally {
        set({ isLoading: false });
      }
    },

    subscribeToGroupRoute(groupId, callbacks) {
      if (!deps.realtimeManager) {
        return () => undefined;
      }
      const sub = deps.realtimeManager.subscribe(
        groupId,
        (route) => {
          if (route.status === "completed") {
            const currentRouteId = get().routeId;
            get().applySyncedRoute(route);
            if (!currentRouteId || currentRouteId === route.id) {
              callbacks?.onRouteCompleted?.(route);
            }
            return;
          }
          get().applySyncedRoute(route);
        },
        () => {
          const hadRouteId = get().groupId === groupId && get().routeId !== null;
          void get()
            .loadActiveRoute(groupId)
            .then(() => {
              if (
                hadRouteId &&
                get().groupId === groupId &&
                get().routeId === null &&
                !get().isEnding
              ) {
                callbacks?.onActiveRouteCleared?.();
              }
            });
        },
      );
      return () => sub.unsubscribe();
    },

    setOrigin(point) {
      set({ origin: point, errorCode: null, errorMessage: null });
    },

    setDestination(point) {
      set({ destination: point, errorCode: null, errorMessage: null });
    },

    addWaypoint(point) {
      const current = get().waypoints;
      if (current.length >= 20) {
        set({
          errorCode: "VALIDATION_ERROR",
          errorMessage: "Se permite un máximo de 20 paradas intermedias.",
        });
        return;
      }
      const next: RouteWaypointDTO[] = reindexWaypoints([
        ...current,
        {
          id: nextWaypointId(),
          order: current.length + 1,
          lat: point.lat,
          lng: point.lng,
          label: point.label,
        },
      ]);
      set({ waypoints: next, errorCode: null, errorMessage: null });
    },

    updateWaypoint(waypointId, point) {
      const next = get().waypoints.map((wp) =>
        wp.id === waypointId
          ? { ...wp, lat: point.lat, lng: point.lng, label: point.label }
          : wp,
      );
      set({ waypoints: next, errorCode: null, errorMessage: null });
    },

    removeWaypoint(waypointId) {
      const next = reindexWaypoints(
        get().waypoints.filter((wp) => wp.id !== waypointId),
      );
      set({ waypoints: next, errorCode: null, errorMessage: null });
    },

    moveWaypoint(fromIndex, toIndex) {
      const current = [...get().waypoints];
      if (
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= current.length ||
        toIndex >= current.length ||
        fromIndex === toIndex
      ) {
        return;
      }
      const [moved] = current.splice(fromIndex, 1);
      if (!moved) {
        return;
      }
      current.splice(toIndex, 0, moved);
      set({ waypoints: reindexWaypoints(current), errorCode: null, errorMessage: null });
    },

    toggleExclusion(key) {
      const prev = get().options;
      set({
        options: {
          ...prev,
          [key]: !prev[key],
        },
        errorCode: null,
        errorMessage: null,
      });
    },

    async recalculateRoute() {
      const { groupId, currentUserId, routeId, origin, destination, waypoints, options } =
        get();
      if (!origin || !destination) {
        return;
      }

      set({ isCalculating: true, errorCode: null, errorMessage: null });

      let proxyResult;
      try {
        proxyResult = await deps.proxyClient.calculateRoute({
          origin,
          destination,
          waypoints: waypoints.map((w) => ({
            lat: w.lat,
            lng: w.lng,
            label: w.label,
          })),
          options,
          mode: "planning",
        });
      } catch (err) {
        if (err instanceof RouteProxyError) {
          set({
            isCalculating: false,
            errorCode: err.code,
            errorMessage: err.message,
          });
        } else {
          set({
            isCalculating: false,
            errorCode: "UPSTREAM_ROUTING_ERROR",
            errorMessage: "No se pudo calcular la ruta. Se conserva la última ruta válida.",
          });
        }
        return;
      }

      set({
        isCalculating: false,
        polyline: proxyResult.polyline,
        distanceM: proxyResult.distance_m,
        etaSec: proxyResult.eta_sec,
        provider: proxyResult.provider,
        degraded: proxyResult.degraded,
        unappliedExclusions: [...proxyResult.unapplied_exclusions],
      });

      if (!groupId || !currentUserId || get().status === "completed") {
        return;
      }

      set({ isSaving: true });
      try {
        const saved = await deps.routeService.savePlanningRoute({
          routeId,
          groupId,
          updatedBy: currentUserId,
          origin,
          destination,
          waypoints,
          options,
          polyline: proxyResult.polyline,
          distance_m: proxyResult.distance_m,
          eta_sec: proxyResult.eta_sec,
          degraded: proxyResult.degraded,
          unapplied_exclusions: proxyResult.unapplied_exclusions,
          provider: proxyResult.provider,
        });
        get().applySyncedRoute(saved);
      } catch (err) {
        // Keep synced/local route intact on 403 FORBIDDEN_NOT_LEADER or save errors.
        if (err instanceof GroupRouteServiceError) {
          set({ errorCode: err.code, errorMessage: err.message });
        } else {
          set({
            errorCode: "VALIDATION_ERROR",
            errorMessage: "No se pudo sincronizar la ruta con el grupo.",
          });
        }
      } finally {
        set({ isSaving: false });
      }
    },

    async rerouteFromGps(currentPoint, opts) {
      const {
        groupId,
        currentUserId,
        routeId,
        destination,
        waypoints,
        options,
        status,
        isRerouting,
      } = get();

      if (!destination || status === "completed" || isRerouting) {
        return false;
      }

      const targetDestLat = destination.lat;
      const targetDestLng = destination.lng;
      const targetWaypointsKey = waypoints
        .map((w) => `${w.id}:${w.lat.toFixed(6)},${w.lng.toFixed(6)}`)
        .join("|");

      set({ isRerouting: true });

      const normalizedHeading =
        typeof opts?.headingDeg === "number" &&
        Number.isFinite(opts.headingDeg) &&
        opts.headingDeg >= 0
          ? ((opts.headingDeg % 360) + 360) % 360
          : undefined;

      let proxyResult;
      try {
        proxyResult = await deps.proxyClient.calculateRoute({
          origin: currentPoint,
          destination,
          waypoints: waypoints.map((w) => ({
            lat: w.lat,
            lng: w.lng,
            label: w.label,
          })),
          options,
          mode: "detour_check",
          ...(normalizedHeading !== undefined
            ? { origin_heading_deg: normalizedHeading }
            : {}),
        });
      } catch {
        set({ isRerouting: false });
        return false;
      }

      // Discard stale reroute if the fixed destination or waypoints changed while in flight.
      const latest = get();
      const latestDest = latest.destination;
      const latestWaypointsKey = latest.waypoints
        .map((w) => `${w.id}:${w.lat.toFixed(6)},${w.lng.toFixed(6)}`)
        .join("|");
      if (
        latest.status === "completed" ||
        !latestDest ||
        latestDest.lat !== targetDestLat ||
        latestDest.lng !== targetDestLng ||
        latestWaypointsKey !== targetWaypointsKey
      ) {
        set({ isRerouting: false });
        return false;
      }

      // Origin adapts to live GPS; destination remains strictly fixed and immutable.
      set({
        isRerouting: false,
        origin: currentPoint,
        polyline: proxyResult.polyline,
        distanceM: proxyResult.distance_m,
        etaSec: proxyResult.eta_sec,
        provider: proxyResult.provider,
        degraded: proxyResult.degraded,
        unappliedExclusions: [...proxyResult.unapplied_exclusions],
      });

      if (opts?.syncToGroup && groupId && currentUserId) {
        set({ isSaving: true });
        try {
          const saved = await deps.routeService.savePlanningRoute({
            routeId,
            groupId,
            updatedBy: currentUserId,
            origin: currentPoint,
            destination: latestDest,
            waypoints: latest.waypoints,
            options: latest.options,
            polyline: proxyResult.polyline,
            distance_m: proxyResult.distance_m,
            eta_sec: proxyResult.eta_sec,
            degraded: proxyResult.degraded,
            unapplied_exclusions: proxyResult.unapplied_exclusions,
            provider: proxyResult.provider,
          });
          get().applySyncedRoute(saved);
        } catch {
          // Keep local adapted route intact if group sync fails.
        } finally {
          set({ isSaving: false });
        }
      }

      return true;
    },

    async startTrip() {
      let { routeId, status, polyline } = get();
      const {
        groupId,
        currentUserId,
        origin,
        destination,
        waypoints,
        options,
        distanceM,
        etaSec,
        degraded,
        unappliedExclusions,
        provider,
      } = get();

      if (!polyline || !origin || !destination) {
        set({
          errorCode: "VALIDATION_ERROR",
          errorMessage: "Debes trazar una ruta válida antes de iniciar el viaje.",
        });
        return false;
      }

      set({ isStarting: true, errorCode: null, errorMessage: null });
      try {
        // Ensure the route is persisted before transitioning to driving.
        if (!routeId && groupId && currentUserId) {
          const saved = await deps.routeService.savePlanningRoute({
            routeId: null,
            groupId,
            updatedBy: currentUserId,
            origin,
            destination,
            waypoints,
            options,
            polyline,
            distance_m: distanceM ?? 0,
            eta_sec: etaSec ?? 0,
            degraded,
            unapplied_exclusions: unappliedExclusions,
            provider: provider ?? "valhalla",
          });
          get().applySyncedRoute(saved);
          routeId = saved.id;
          status = saved.status;
          polyline = saved.polyline;
        }

        if (!routeId) {
          set({
            errorCode: "INVALID_ROUTE_TRANSITION",
            errorMessage: "No se pudo guardar la ruta antes de iniciar el viaje.",
          });
          return false;
        }

        // If already active/driving in DB (e.g. previous route reused), enter driving directly.
        const started =
          status === "driving"
            ? await deps.routeService.savePlanningRoute({
                routeId,
                groupId: groupId!,
                updatedBy: currentUserId!,
                origin,
                destination,
                waypoints,
                options,
                polyline,
                distance_m: distanceM ?? 0,
                eta_sec: etaSec ?? 0,
                degraded,
                unapplied_exclusions: unappliedExclusions,
                provider: provider ?? "valhalla",
              })
            : await deps.routeService.startGroupRoute(routeId);

        get().applySyncedRoute(started);

        // Non-blocking background offline corridor download (± 2 km)
        const targetPolyline = started.polyline || polyline;
        if (targetPolyline && deps.downloadOfflineCorridor) {
          void deps.downloadOfflineCorridor(targetPolyline, started.id).catch(() => {
            // Non-fatal: driving state must never revert on offline tile download failure.
          });
        }
        return true;
      } catch (err) {
        if (err instanceof GroupRouteServiceError) {
          set({ errorCode: err.code, errorMessage: err.message });
        } else {
          set({
            errorCode: "INVALID_ROUTE_TRANSITION",
            errorMessage: "No se pudo iniciar el viaje.",
          });
        }
        return false;
      } finally {
        set({ isStarting: false });
      }
    },

    async endTrip() {
      const { routeId, status, groupId, currentUserId } = get();
      if (!routeId || status === "completed") {
        set({ ...createInitialData(), groupId, currentUserId });
        return true;
      }

      set({ isEnding: true, errorCode: null, errorMessage: null });
      try {
        await deps.routeService.completeGroupRoute(routeId);
        set({ ...createInitialData(), groupId, currentUserId });
        return true;
      } catch (err) {
        if (err instanceof GroupRouteServiceError) {
          set({ errorCode: err.code, errorMessage: err.message });
        } else {
          set({
            errorCode: "INVALID_ROUTE_TRANSITION",
            errorMessage: "No se pudo finalizar el viaje en el servidor.",
          });
        }
        // Reset local route state so the leader is never trapped on the driving screen.
        set({ ...createInitialData(), groupId, currentUserId });
        return false;
      } finally {
        set({ isEnding: false });
      }
    },

    clearError() {
      set({ errorCode: null, errorMessage: null });
    },

    reset() {
      set(createInitialData());
    },
  }));
}

export type RouteStoreHook = ReturnType<typeof createRouteStore>;
