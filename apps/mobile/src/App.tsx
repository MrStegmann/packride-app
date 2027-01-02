import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import NetInfo from "@react-native-community/netinfo";
import * as Linking from "expo-linking";
import * as SQLite from "expo-sqlite";
import { StatusBar } from "expo-status-bar";
import { ActivityIndicator, Alert, StyleSheet, Text, View } from "react-native";
import {
  computeCumulativeDistances,
  decodePolyline6,
  evaluatePassedWaypoints,
  getLookaheadPoiCellTargets,
  getNearestStopRefreshPolicy,
  getOsmCellKey,
  haversineDistanceMeters,
  type LatLng,
  type NearestStopRefreshBand,
} from "@packride/geo-core";
import {
  parseGroupInviteUrl,
  type OutboxEventDTO,
  type PoiDTO,
  type RoutePoint,
} from "@packride/shared-types";
import { calculateEstimatedRangeKm } from "@packride/vehicle-catalog";
import { createSupabaseAuthService } from "./features/auth/services/auth-service.ts";
import {
  getSupabaseClient,
  getSupabaseEnvConfig,
  isSupabaseConfigured,
} from "./features/auth/services/supabase-client.ts";
import { createAuthStore } from "./features/auth/store/use-auth-store.ts";
import type { LiveRouteRerouter } from "./features/driving/services/live-route-rerouter.ts";
import type {
  LocationSampleMeta,
  LocationService,
} from "./features/driving/services/location-service.ts";
import type { SpeedLimitService } from "./features/driving/services/speed-limit-service.ts";
import type { TelemetryChannel } from "./features/driving/services/telemetry-channel.ts";
import type { TelemetryMapController } from "./features/driving/services/telemetry-map-controller.ts";
import { useDrivingStore } from "./features/driving/store/use-driving-store.ts";
import { HomeGroupsScreen } from "./features/groups/components/HomeGroupsScreen.tsx";
import { JoinConfirmationModal } from "./features/groups/components/JoinConfirmationModal.tsx";
import { createSupabaseGroupRealtimeManager } from "./features/groups/services/group-realtime.ts";
import { createSupabaseGroupService } from "./features/groups/services/group-service.ts";
import { createGroupStore } from "./features/groups/store/use-group-store.ts";
import { createOfflineVoiceInputAdapter } from "./features/pois/services/offline-voice-adapter.ts";
import { createPoisProxyClient } from "./features/pois/services/pois-proxy-client.ts";
import { createRefuelRepository } from "./features/pois/services/refuel-repository.ts";
import { createReminderSpeaker } from "./features/pois/services/reminder-speaker.ts";
import { createPoisStore } from "./features/pois/store/use-pois-store.ts";
import { getCurrentGpsPoint } from "./features/route-planning/services/current-location.ts";
import { createSupabaseGroupRouteRealtimeManager } from "./features/route-planning/services/group-route-realtime.ts";
import { createSupabaseGroupRouteService } from "./features/route-planning/services/group-route-service.ts";
import { downloadCorridorOffline } from "./features/route-planning/services/offline-corridor.ts";
import { createSupabaseRouteProxyClient } from "./features/route-planning/services/route-proxy-client.ts";
import { createRouteStore } from "./features/route-planning/store/use-route-store.ts";
import { createStopConsensusClient } from "./features/stop-consensus/services/stop-consensus-client.ts";
import {
  createSupabaseStopConsensusRealtimeManager,
  fetchPendingProposalWithVotes,
} from "./features/stop-consensus/services/stop-consensus-realtime.ts";
import {
  buildStopProposalFromPoi,
  buildStopProposalFromRoutePoint,
  formatProposalErrorMessage,
  generateIdempotencyKey,
} from "./features/stop-consensus/services/stop-proposal-payload.ts";
import { useStopConsensusStore } from "./features/stop-consensus/store/use-stop-consensus-store.ts";
import {
  LocalRepository,
  type SqliteExecutor,
} from "./features/sync/db/local-repository.ts";
import {
  SyncEngine,
  type SyncTransport,
} from "./features/sync/engine/sync-engine.ts";
import {
  VehicleService,
  canAccessProfileSettings,
} from "./features/vehicle/services/vehicle-service.ts";
import { createVehicleStore } from "./features/vehicle/store/use-vehicle-store.ts";
import { uiPrefs } from "./shared/mmkv-prefs.ts";

const LazyAccountSettingsScreen = lazy(() =>
  import("./features/auth/components/AccountSettingsScreen.tsx").then((m) => ({
    default: m.AccountSettingsScreen,
  })),
);
const LazyDrivingScreen = lazy(() =>
  import("./features/driving/components/DrivingScreen.tsx").then((m) => ({
    default: m.DrivingScreen,
  })),
);
const LazyGroupLobbyScreen = lazy(() =>
  import("./features/groups/components/GroupLobbyScreen.tsx").then((m) => ({
    default: m.GroupLobbyScreen,
  })),
);
const LazyQrScannerScreen = lazy(() =>
  import("./features/groups/components/QrScannerScreen.tsx").then((m) => ({
    default: m.QrScannerScreen,
  })),
);
const LazyRoutePlanningScreen = lazy(() =>
  import("./features/route-planning/components/RoutePlanningScreen.tsx").then(
    (m) => ({ default: m.RoutePlanningScreen }),
  ),
);
const LazyPreferencesSettingsScreen = lazy(() =>
  import("./features/vehicle/components/PreferencesSettingsScreen.tsx").then(
    (m) => ({ default: m.PreferencesSettingsScreen }),
  ),
);
const LazyProfileSettingsScreen = lazy(() =>
  import("./features/vehicle/components/ProfileSettingsScreen.tsx").then(
    (m) => ({ default: m.ProfileSettingsScreen }),
  ),
);

function ScreenLoadingFallback() {
  return (
    <View style={styles.lazyFallback}>
      <ActivityIndicator size="large" color="#111827" />
    </View>
  );
}

function createSqliteExecutor(): SqliteExecutor {
  const dbPromise = SQLite.openDatabaseAsync("packride.db").then(async (db) => {
    try {
      await db.execAsync("PRAGMA busy_timeout = 5000;");
      await db.execAsync("PRAGMA journal_mode = WAL;");
    } catch {
      // Keep default journal mode if platform SQLite build rejects PRAGMA.
    }
    return db;
  });
  return {
    async execAsync(sql) {
      const db = await dbPromise;
      await db.execAsync(sql);
    },
    async runAsync(sql, params) {
      const db = await dbPromise;
      const bindParams = (params ?? []) as SQLite.SQLiteBindParams;
      return db.runAsync(sql, bindParams);
    },
    async getAllAsync<T>(sql: string, params?: unknown[]) {
      const db = await dbPromise;
      const bindParams = (params ?? []) as SQLite.SQLiteBindParams;
      return db.getAllAsync<T>(sql, bindParams);
    },
    async getFirstAsync<T>(sql: string, params?: unknown[]) {
      const db = await dbPromise;
      const bindParams = (params ?? []) as SQLite.SQLiteBindParams;
      return db.getFirstAsync<T>(sql, bindParams);
    },
    async withTransactionAsync(task) {
      const db = await dbPromise;
      await db.withTransactionAsync(task);
    },
  };
}

const TABLE_BY_ENTITY: Record<OutboxEventDTO["entity_type"], string> = {
  profile: "profiles",
  vehicle: "vehicles",
  trip_log: "trip_logs",
};

function createSupabaseOutboxTransport(): SyncTransport {
  return async (event) => {
    try {
      const client = getSupabaseClient();
      const table = TABLE_BY_ENTITY[event.entity_type];

      if (event.operation === "delete") {
        const { error, status } = await client
          .from(table)
          .delete()
          .eq("id", event.entity_id);
        if (error) {
          return { ok: false, status, errorCode: error.code ?? null };
        }
        return { ok: true, status };
      }

      const { error, status } = await client
        .from(table)
        .upsert(event.payload, { onConflict: "id" });
      if (error) {
        return { ok: false, status, errorCode: error.code ?? null };
      }
      return { ok: true, status };
    } catch {
      return { ok: false, status: null, errorCode: "NETWORK_ERROR" };
    }
  };
}

const sqliteExecutor = createSqliteExecutor();
const localRepo = new LocalRepository(sqliteExecutor);
const refuelRepository = createRefuelRepository(sqliteExecutor);
const vehicleService = new VehicleService(localRepo);
const authService = createSupabaseAuthService();
const groupService = createSupabaseGroupService();
const groupRealtimeManager = createSupabaseGroupRealtimeManager();
const routeProxyClient = createSupabaseRouteProxyClient();
const poisProxyClient = createPoisProxyClient({
  supabaseUrl: getSupabaseEnvConfig().url,
  getAccessToken: async () => {
    if (!isSupabaseConfigured()) {
      return null;
    }
    const { data } = await getSupabaseClient().auth.getSession();
    return data.session?.access_token ?? null;
  },
  corridorCache: {
    get: (groupId) => uiPrefs.getPoiCorridorCache(groupId),
    set: (groupId, entry) => uiPrefs.setPoiCorridorCache(groupId, entry),
  },
});
const stopConsensusClient = createStopConsensusClient({
  baseUrl: getSupabaseEnvConfig().url,
  getAccessToken: async () => {
    if (!isSupabaseConfigured()) {
      return null;
    }
    const { data } = await getSupabaseClient().auth.getSession();
    return data.session?.access_token ?? null;
  },
});
const stopConsensusRealtimeManager = createSupabaseStopConsensusRealtimeManager();
const reminderSpeaker = createReminderSpeaker({
  isEnabled: () => useVehicleStore.getState().preferences.tts_feedback,
});
const offlineVoiceInputAdapter = createOfflineVoiceInputAdapter();

function addWaypointAndRecalculate(point: RoutePoint): void {
  void getCurrentGpsPoint()
    .then((gpsPoint) => {
      useRouteStore.getState().setOrigin(gpsPoint);
    })
    .catch(() => {
      // Keep existing origin if GPS lookup fails transiently.
    })
    .finally(() => {
      const latest = useRouteStore.getState();
      latest.addWaypoint(point);
      if (latest.origin && latest.destination) {
        void latest.recalculateRoute().then(() => {
          const updated = useRouteStore.getState();
          if (!updated.errorCode && updated.distanceM !== null) {
            useDrivingStore
              .getState()
              .setTripTotalDistanceM(updated.distanceM);
          }
        });
      }
    });
}

function removeWaypointAndRecalculate(waypointId: string): void {
  const targetWp = useRouteStore
    .getState()
    .waypoints.find((wp) => wp.id === waypointId);
  if (!targetWp) {
    return;
  }

  const acceptedPoi = usePoisStore.getState().acceptedStopPoi;
  if (
    acceptedPoi &&
    haversineDistanceMeters(
      { lat: targetWp.lat, lng: targetWp.lng },
      { lat: acceptedPoi.lat, lng: acceptedPoi.lng },
    ) < 50
  ) {
    usePoisStore.getState().setAcceptedStopPoi(null);
  }

  void getCurrentGpsPoint()
    .then((gpsPoint) => {
      useRouteStore.getState().setOrigin(gpsPoint);
    })
    .catch(() => {
      // Keep existing origin if GPS lookup fails transiently.
    })
    .finally(() => {
      const latest = useRouteStore.getState();
      latest.removeWaypoint(waypointId);
      if (latest.origin && latest.destination) {
        void latest.recalculateRoute().then(() => {
          const updated = useRouteStore.getState();
          if (!updated.errorCode && updated.distanceM !== null) {
            useDrivingStore
              .getState()
              .setTripTotalDistanceM(updated.distanceM);
          }
        });
      }
    });
}

async function sendGroupStopProposal(
  buildPayload: (groupId: string, routeId: string) => ReturnType<typeof buildStopProposalFromPoi>,
  onProposed?: () => void,
): Promise<void> {
  const drivingGroupId = useDrivingStore.getState().activeGroupId;
  const routeId = useRouteStore.getState().routeId;

  if (!drivingGroupId || !routeId) {
    Alert.alert(
      "No se pudo proponer la parada",
      "No hay una ruta activa sincronizada para enviar la propuesta al grupo.",
    );
    return;
  }

  const payload = buildPayload(drivingGroupId, routeId);
  const idempotencyKey = generateIdempotencyKey();
  const created = await useStopConsensusStore
    .getState()
    .proposeStop(stopConsensusClient, payload, idempotencyKey);

  if (!created) {
    const err = useStopConsensusStore.getState().lastError;
    Alert.alert(
      "No se pudo proponer la parada",
      formatProposalErrorMessage(
        err?.code ?? "UNKNOWN_ERROR",
        err?.message ?? "No se pudo enviar la propuesta al grupo.",
      ),
    );
    return;
  }

  onProposed?.();
}

function submitPoiStopProposal(poi: PoiDTO): void {
  const groupState = useGroupStore.getState();
  const drivingGroupId = useDrivingStore.getState().activeGroupId;
  const currentUid = useAuthStore.getState().userId;
  const members = drivingGroupId
    ? (groupState.membersByGroupId[drivingGroupId] ?? groupState.lobbyMembers)
    : [];
  const self = members.find((m) => m.user_id === currentUid);
  const isSoloRider = members.length <= 1;

  // Always ask for explicit confirmation to avoid accidental taps (both solo & group).
  if (isSoloRider) {
    Alert.alert(
      "Añadir parada",
      `¿Quieres añadir ${poi.name} como parada en tu ruta?`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Añadir",
          onPress: () => {
            if (!self?.is_copilot) {
              usePoisStore.getState().setAcceptedStopPoi(poi);
            }
            addWaypointAndRecalculate({
              lat: poi.lat,
              lng: poi.lng,
              label: poi.name,
            });
          },
        },
      ],
    );
    return;
  }

  // Group mode (> 1 member): never mutate `group_routes` unilaterally (`CONST-CTR-004`).
  // Copilots (`is_copilot = true`) CAN send stop proposals from Top 3 / map taps (FR-015).
  // Personal dwell/refuel detection only applies to non-copilot riders.
  Alert.alert(
    "Proponer parada",
    `¿Quieres proponer ${poi.name} como parada al grupo?`,
    [
      { text: "Cancelar", style: "cancel" },
      {
        text: "Proponer",
        onPress: () => {
          void sendGroupStopProposal(
            (groupId, routeId) =>
              buildStopProposalFromPoi({
                groupId,
                routeId,
                poi,
                polyline: latestDecodedRoutePolyline,
                cumulativeDistances: latestCumulativeRouteDistances,
                fallbackExitSM: useDrivingStore.getState().ownProgressSM,
              }),
            () => {
              if (!self?.is_copilot) {
                usePoisStore.getState().setAcceptedStopPoi(poi);
              }
            },
          );
        },
      },
    ],
  );
}

function submitRoutePointStopProposal(point: RoutePoint): void {
  Alert.alert(
    "Proponer parada",
    `¿Quieres proponer ${point.label} como parada al grupo?`,
    [
      { text: "Cancelar", style: "cancel" },
      {
        text: "Proponer",
        onPress: () => {
          void sendGroupStopProposal((groupId, routeId) =>
            buildStopProposalFromRoutePoint({
              groupId,
              routeId,
              point,
              polyline: latestDecodedRoutePolyline,
              cumulativeDistances: latestCumulativeRouteDistances,
              fallbackExitSM: useDrivingStore.getState().ownProgressSM,
            }),
          );
        },
      },
    ],
  );
}
const groupRouteService = createSupabaseGroupRouteService();
const groupRouteRealtimeManager = createSupabaseGroupRouteRealtimeManager();

let latestRoadMeta: LocationSampleMeta | null = null;
let latestDecodedRoutePolyline: LatLng[] = [];
let latestCumulativeRouteDistances: number[] = [];

// Lazy singletons for heavy driving services (C-01): never instantiated until driving starts.
let _locationService: LocationService | null = null;
let _telemetryChannel: TelemetryChannel | null = null;
let _liveRouteRerouter: LiveRouteRerouter | null = null;
let _speedLimitService: SpeedLimitService | null = null;
let _telemetryMapController: TelemetryMapController | null = null;

function getLocationService(): LocationService {
  if (!_locationService) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("./features/driving/services/location-service.ts") as typeof import("./features/driving/services/location-service.ts");
    _locationService = new mod.LocationService();
  }
  return _locationService;
}

function getTelemetryChannel(): TelemetryChannel {
  if (!_telemetryChannel) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("./features/driving/services/telemetry-channel.ts") as typeof import("./features/driving/services/telemetry-channel.ts");
    _telemetryChannel = mod.createSupabaseTelemetryChannel(() =>
      getSupabaseClient(),
    );
  }
  return _telemetryChannel;
}

function getLiveRouteRerouter(): LiveRouteRerouter {
  if (!_liveRouteRerouter) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("./features/driving/services/live-route-rerouter.ts") as typeof import("./features/driving/services/live-route-rerouter.ts");
    _liveRouteRerouter = new mod.LiveRouteRerouter({
      onReroute: (origin, meta) =>
        useRouteStore.getState().rerouteFromGps(origin, {
          headingDeg: meta?.headingDeg,
        }),
    });
  }
  return _liveRouteRerouter;
}

function getSpeedLimitService(): SpeedLimitService {
  if (!_speedLimitService) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("./features/driving/services/speed-limit-service.ts") as typeof import("./features/driving/services/speed-limit-service.ts");
    _speedLimitService = new mod.SpeedLimitService({
      onRoadMetaChange: (roadMeta) => {
        latestRoadMeta = roadMeta;
        getLocationService().updateRoadMeta(roadMeta);
      },
    });
  }
  return _speedLimitService;
}

function getTelemetryMapController(): TelemetryMapController {
  if (!_telemetryMapController) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("./features/driving/services/telemetry-map-controller.ts") as typeof import("./features/driving/services/telemetry-map-controller.ts");
    _telemetryMapController = new mod.TelemetryMapController({
      selfMemberId: null,
      onLaggingAlertChange: (alert) => {
        useDrivingStore.getState().setLaggingAlert(alert);
      },
    });
  }
  return _telemetryMapController;
}

function stopInitializedDrivingServices(): void {
  _locationService?.stop();
  _telemetryChannel?.unsubscribe();
  _telemetryMapController?.clear();
  _liveRouteRerouter?.reset();
  _speedLimitService?.reset();
  latestRoadMeta = null;
}

const syncEngine = new SyncEngine({
  localRepo,
  transport: createSupabaseOutboxTransport(),
  callbacks: {
    onWarning: (errorCode) => {
      const current = useAuthStore.getState();
      current.setSyncStatus(errorCode, current.isSyncPaused);
    },
    onPausedChange: (isPaused) => {
      const current = useAuthStore.getState();
      current.setSyncStatus(current.lastSyncWarning, isPaused);
    },
  },
});

export const useAuthStore = createAuthStore({
  authService,
  localRepo,
  onResumeSync: async () => {
    await syncEngine.resumePaused();
    await syncEngine.flush();
  },
});

export const useGroupStore = createGroupStore({
  groupService,
  localRepo,
  realtimeManager: groupRealtimeManager,
});

export const useRouteStore = createRouteStore({
  proxyClient: routeProxyClient,
  routeService: groupRouteService,
  realtimeManager: groupRouteRealtimeManager,
  downloadOfflineCorridor: (polyline, routeId) =>
    downloadCorridorOffline(polyline, routeId),
});

let isNetworkOnline = true;

export const useVehicleStore = createVehicleStore(vehicleService, uiPrefs, {
  onOutboxEnqueued: () => {
    if (isNetworkOnline) {
      void syncEngine.flush();
    }
  },
});

export const usePoisStore = createPoisStore({
  prefs: uiPrefs,
  proxyClient: poisProxyClient,
  routeMatrixClient: routeProxyClient,
  refuelRepo: refuelRepository,
  speaker: reminderSpeaker,
  onProposeStop: async (poi) => {
    submitPoiStopProposal(poi);
  },
  onUpdateVehicleFuel: async (nextFuelPct) => {
    const currentVehicle = useVehicleStore.getState().activeVehicle;
    const authState = useAuthStore.getState();
    if (!currentVehicle) {
      return;
    }
    await useVehicleStore.getState().updateVehicle(
      currentVehicle.id,
      {
        model_name: currentVehicle.model_name,
        fuel_type: currentVehicle.fuel_type,
        tank_capacity_l: currentVehicle.tank_capacity_l,
        avg_consumption_l_100km: currentVehicle.avg_consumption_l_100km,
        initial_fuel_pct: Math.min(100, Math.max(0, Math.round(nextFuelPct))),
      },
      {
        ownerId: authState.userId,
        isRegistered:
          authState.status === "Registered" &&
          !authState.isAnonymous &&
          authState.userId !== null,
      },
    );
  },
});

type Screen =
  | { name: "home" }
  | { name: "settings" }
  | { name: "vehicle-settings"; returnToGroupId?: string }
  | { name: "preferences-settings" }
  | { name: "scanner" }
  | { name: "lobby"; groupId: string }
  | { name: "map"; groupId: string; userMarkerColor: string | null }
  | { name: "driving"; groupId: string };

const TRIP_NOTICE_DURATION_MS = 6000;

function useIsCopilotForGroup(
  groupId: string | null,
  currentUserId: string | null,
): boolean {
  return useGroupStore((s) => {
    if (!groupId || !currentUserId) {
      return false;
    }
    const members = s.membersByGroupId[groupId] ?? s.lobbyMembers;
    return Boolean(
      members.find((m) => m.user_id === currentUserId)?.is_copilot,
    );
  });
}

function DrivingLifecycleHost({
  activeDrivingGroupId,
  currentUserId,
  isOnline,
  onTripEndedRemotely,
}: {
  activeDrivingGroupId: string;
  currentUserId: string | null;
  isOnline: boolean;
  onTripEndedRemotely: (groupId: string) => void;
}) {
  const fetchedPoiCellsRef = useRef<Map<string, number>>(new Map());
  const failedPoiCellsRef = useRef<Map<string, number>>(new Map());
  const lastPoiAttemptAtRef = useRef<number>(0);
  const lastPoiMatrixAtRef = useRef<number>(0);
  const lastPoiMatrixOriginRef = useRef<LatLng | null>(null);
  const lastPoiMatrixBandRef = useRef<NearestStopRefreshBand>("unknown");

  const activeVehicle = useVehicleStore((s) => s.activeVehicle);
  const groups = useGroupStore((s) => s.groups);
  const lobbyMembers = useGroupStore((s) => s.lobbyMembers);
  const membersByGroupId = useGroupStore((s) => s.membersByGroupId);
  const activeRoutePolyline = useRouteStore((s) => s.polyline);
  const activeRouteOrigin = useRouteStore((s) => s.origin);
  const activeRouteDestination = useRouteStore((s) => s.destination);
  const activeRouteWaypoints = useRouteStore((s) => s.waypoints);
  const activeRouteDistanceM = useRouteStore((s) => s.distanceM);
  const activeRouteEtaSec = useRouteStore((s) => s.etaSec);

  const activeTripMembers =
    membersByGroupId[activeDrivingGroupId] ?? lobbyMembers;
  const selfMember =
    activeTripMembers.find((m) => m.user_id === currentUserId) ?? null;
  const selfMemberId = selfMember?.id ?? null;
  const isCopilot = Boolean(selfMember?.is_copilot);

  const decodedActiveRoute = useMemo<LatLng[]>(
    () => (activeRoutePolyline ? decodePolyline6(activeRoutePolyline) : []),
    [activeRoutePolyline],
  );
  const activeRouteCumulativeDistances = useMemo<number[]>(
    () => computeCumulativeDistances(decodedActiveRoute),
    [decodedActiveRoute],
  );

  // Keep member directory & route polyline synchronized with the imperative telemetry controller
  // and dynamic GPS route rerouter.
  useEffect(() => {
    latestDecodedRoutePolyline = decodedActiveRoute;
    latestCumulativeRouteDistances = activeRouteCumulativeDistances;
    getTelemetryMapController().setRoutePolyline(decodedActiveRoute, {
      distanceM: activeRouteDistanceM,
      etaSec: activeRouteEtaSec,
      cumulativeDistances: activeRouteCumulativeDistances,
    });
    getLocationService().updateRoute(
      decodedActiveRoute,
      undefined,
      activeRouteCumulativeDistances,
    );
    usePoisStore
      .getState()
      .setRoutePolyline(decodedActiveRoute, activeRouteCumulativeDistances);
    const waypointsKey = activeRouteWaypoints
      .map((w) => `${w.id}:${w.lat.toFixed(6)},${w.lng.toFixed(6)}`)
      .join("|");
    getLiveRouteRerouter().updateRoute({
      destination: activeRouteDestination,
      polyline: decodedActiveRoute,
      cumulativeDistances: activeRouteCumulativeDistances,
      waypointsKey,
    });
  }, [
    decodedActiveRoute,
    activeRouteCumulativeDistances,
    activeRouteDestination,
    activeRouteWaypoints,
    activeRouteDistanceM,
    activeRouteEtaSec,
  ]);

  useEffect(() => {
    const controller = getTelemetryMapController();
    const self = activeTripMembers.find((m) => m.user_id === currentUserId);
    if (self?.id) {
      controller.setSelfMemberId(self.id);
    }
    controller.setMemberDirectory(
      activeTripMembers.map((m) => ({
        memberId: m.id,
        displayName: m.display_name,
        role: m.role,
        isCopilot: m.is_copilot,
        isHiddenOnMap: m.is_hidden_on_map,
        markerColor: m.marker_color,
      })),
    );
    const activeGroupRow = groups.find((g) => g.id === activeDrivingGroupId);
    if (activeGroupRow?.settings) {
      controller.setGroupSettings({
        peerOpacity: activeGroupRow.settings.peer_marker_opacity,
        laggingThresholdKm: activeGroupRow.settings.lagging_threshold_km,
      });
      usePoisStore.getState().initializeForGroup(
        activeDrivingGroupId,
        ["fuel"],
        activeGroupRow.settings.stop_frequency_km,
      );
    }
  }, [activeTripMembers, currentUserId, groups, activeDrivingGroupId]);

  // Keep member directory hydrated while driving (even after leaving Lobby or on cold start).
  useEffect(() => {
    void useGroupStore.getState().loadGroupMembers(activeDrivingGroupId);
  }, [activeDrivingGroupId]);

  // Hydrate active route & subscribe to updates when entering driving mode directly (e.g. after restart).
  useEffect(() => {
    const routeStore = useRouteStore.getState();
    if (routeStore.groupId !== activeDrivingGroupId || !routeStore.routeId) {
      routeStore.setContext(activeDrivingGroupId, currentUserId);
      void routeStore.loadActiveRoute(activeDrivingGroupId);
    }
    return routeStore.subscribeToGroupRoute(activeDrivingGroupId, {
      onRouteCompleted: () => {
        onTripEndedRemotely(activeDrivingGroupId);
      },
      onActiveRouteCleared: () => {
        onTripEndedRemotely(activeDrivingGroupId);
      },
    });
  }, [activeDrivingGroupId, currentUserId, onTripEndedRemotely]);

  // Subscribe to stop consensus proposals & votes via Supabase Realtime (FEAT-008).
  useEffect(() => {
    if (!isSupabaseConfigured()) {
      return;
    }
    let cancelled = false;
    const subscription = stopConsensusRealtimeManager.subscribe(
      activeDrivingGroupId,
      {
        onProposalChange: (proposal) => {
          useStopConsensusStore.getState().applyProposalEvent(proposal);
        },
        onVoteChange: (vote) => {
          useStopConsensusStore.getState().applyVoteEvent(vote);
        },
        onSubscribed: () => {
          void fetchPendingProposalWithVotes(activeDrivingGroupId).then(
            (snapshot) => {
              if (cancelled || !snapshot) {
                return;
              }
              const store = useStopConsensusStore.getState();
              store.applyProposalEvent(snapshot.proposal);
              for (const vote of snapshot.votes) {
                store.applyVoteEvent(vote);
              }
            },
          );
        },
      },
    );
    return () => {
      cancelled = true;
      subscription.unsubscribe();
      useStopConsensusStore.getState().reset();
    };
  }, [activeDrivingGroupId]);

  // Persistent lifecycle: GPS & Broadcast telemetry stay alive when navigating back to Lobby (FR-015).
  useEffect(() => {
    const locationService = getLocationService();
    const telemetryChannel = getTelemetryChannel();
    const telemetryMapController = getTelemetryMapController();
    const liveRouteRerouter = getLiveRouteRerouter();
    const speedLimitService = getSpeedLimitService();

    const decoded: LatLng[] = useRouteStore.getState().polyline
      ? decodePolyline6(useRouteStore.getState().polyline!)
      : [];

    const unsubChannel = isSupabaseConfigured()
      ? telemetryChannel.subscribe(activeDrivingGroupId, {
          onFrame: (frame) => {
            telemetryMapController.ingestFrame(frame);
          },
          onStatusChange: (connected) => {
            useDrivingStore.getState().setChannelConnected(connected);
          },
        })
      : () => undefined;

    if (selfMemberId) {
      const initialEstimatedRangeKm = calculateEstimatedRangeKm(
        useVehicleStore.getState().activeVehicle,
        useDrivingStore.getState().ownProgressSM / 1000,
      );
      void locationService.start({
        memberId: selfMemberId,
        routePolyline: decoded,
        estimatedRangeKm: initialEstimatedRangeKm,
        callbacks: {
          onLocalFrame: (frame, meta) => {
            telemetryMapController.setSelfMemberId(frame.member_id);
            telemetryMapController.ingestFrame(frame);
            void liveRouteRerouter.handleGpsLocation(
              {
                lat: frame.lat,
                lng: frame.lng,
              },
              undefined,
              {
                headingDeg: frame.heading_deg,
                speedKmh: frame.speed_kmh,
                accuracyM: meta?.accuracyM,
              },
            );
            void speedLimitService.handleLocation(
              {
                lat: frame.lat,
                lng: frame.lng,
              },
              {
                headingDeg: frame.heading_deg,
                speedKmh: frame.speed_kmh,
              },
            );
            const activeGroupRow = useGroupStore
              .getState()
              .groups.find((g) => g.id === activeDrivingGroupId);
            const stopFreqKm = activeGroupRow?.settings?.stop_frequency_km;
            if (isSupabaseConfigured() && isNetworkOnline) {
              const nowMs = Date.now();
              const currentCellKey = getOsmCellKey(frame.lat, frame.lng);
              const candidateCells = [
                { cellKey: currentCellKey, lat: frame.lat, lng: frame.lng },
                ...getLookaheadPoiCellTargets(
                  latestDecodedRoutePolyline,
                  frame.progress_s_m,
                  {
                    cumulativeDistances: latestCumulativeRouteDistances,
                  },
                ),
              ];
              const nextCellTarget = candidateCells.find((target) => {
                if (fetchedPoiCellsRef.current.has(target.cellKey)) {
                  return false;
                }
                const lastFailAt = failedPoiCellsRef.current.get(target.cellKey);
                if (lastFailAt !== undefined && nowMs - lastFailAt < 15_000) {
                  return false;
                }
                return true;
              });
              if (nextCellTarget && nowMs - lastPoiAttemptAtRef.current >= 1_000) {
                fetchedPoiCellsRef.current.set(nextCellTarget.cellKey, nowMs);
                lastPoiAttemptAtRef.current = nowMs;
                void usePoisStore
                  .getState()
                  .fetchPoisForLocation(nextCellTarget.lat, nextCellTarget.lng, {
                    includePrices: true,
                  })
                  .then((ok) => {
                    if (!ok) {
                      fetchedPoiCellsRef.current.delete(nextCellTarget.cellKey);
                      failedPoiCellsRef.current.set(
                        nextCellTarget.cellKey,
                        Date.now(),
                      );
                      if (__DEV__) {
                        console.warn(
                          "[POIs] fetch failed:",
                          usePoisStore.getState().lastErrorCode,
                        );
                      }
                      return;
                    }
                    failedPoiCellsRef.current.delete(nextCellTarget.cellKey);
                    const poisState = usePoisStore.getState();
                    lastPoiMatrixAtRef.current = Date.now();
                    lastPoiMatrixOriginRef.current = {
                      lat: frame.lat,
                      lng: frame.lng,
                    };
                    lastPoiMatrixBandRef.current = getNearestStopRefreshPolicy(
                      poisState.getNearestStopDistanceM(),
                    ).band;
                    void poisState.refreshPoiRouteDistances(
                      { lat: frame.lat, lng: frame.lng },
                      frame.heading_deg,
                    );
                  });
              } else {
                const poisState = usePoisStore.getState();
                const policy = getNearestStopRefreshPolicy(
                  poisState.getNearestStopDistanceM(),
                );
                const bandRank: Record<NearestStopRefreshBand, number> = {
                  very_far: 4,
                  far: 3,
                  mid: 2,
                  near: 1,
                  unknown: 5,
                };
                const crossedCloserBand =
                  bandRank[policy.band] < bandRank[lastPoiMatrixBandRef.current];
                const movedSinceMatrixM = lastPoiMatrixOriginRef.current
                  ? haversineDistanceMeters(lastPoiMatrixOriginRef.current, {
                      lat: frame.lat,
                      lng: frame.lng,
                    })
                  : Number.POSITIVE_INFINITY;
                const elapsedMatrixMs = nowMs - lastPoiMatrixAtRef.current;
                const shouldRefreshMatrix =
                  (elapsedMatrixMs >= policy.networkMinIntervalMs &&
                    movedSinceMatrixM >= policy.networkDistanceM) ||
                  (crossedCloserBand && elapsedMatrixMs >= 6_000);
                if (shouldRefreshMatrix) {
                  lastPoiMatrixAtRef.current = nowMs;
                  lastPoiMatrixOriginRef.current = {
                    lat: frame.lat,
                    lng: frame.lng,
                  };
                  lastPoiMatrixBandRef.current = policy.band;
                  void poisState.refreshPoiRouteDistances(
                    { lat: frame.lat, lng: frame.lng },
                    frame.heading_deg,
                  );
                }
              }
            }
            usePoisStore.getState().setUserProgressM(frame.progress_s_m);
            usePoisStore.getState().processDwellSample({
              lat: frame.lat,
              lng: frame.lng,
              speedKmh: frame.speed_kmh,
              nowMs: Date.now(),
              isCopilot,
              currentDistanceKm: frame.progress_s_m / 1000,
              stopFrequencyKm: stopFreqKm,
            });
            const routeState = useRouteStore.getState();
            const groupState = useGroupStore.getState();
            const tripMembers =
              groupState.membersByGroupId[activeDrivingGroupId] ??
              groupState.lobbyMembers;
            const isSoloOrLeader =
              tripMembers.length <= 1 ||
              tripMembers.some(
                (m) => m.user_id === currentUserId && m.role === "leader",
              );
            if (
              isSoloOrLeader &&
              routeState.waypoints.length > 0 &&
              latestDecodedRoutePolyline.length >= 2
            ) {
              const { passedWaypointIds } = evaluatePassedWaypoints({
                waypoints: routeState.waypoints,
                userPoint: { lat: frame.lat, lng: frame.lng },
                polyline: latestDecodedRoutePolyline,
                cumulativeDistances: latestCumulativeRouteDistances,
                roadClass: latestRoadMeta?.roadClass,
                speedLimitKmh: latestRoadMeta?.maxspeedKmh,
              });
              if (passedWaypointIds.length > 0) {
                const passedSet = new Set(passedWaypointIds);
                const acceptedPoi = usePoisStore.getState().acceptedStopPoi;
                for (const wp of routeState.waypoints) {
                  if (!passedSet.has(wp.id)) continue;
                  routeState.removeWaypoint(wp.id);
                  if (
                    acceptedPoi &&
                    haversineDistanceMeters(
                      { lat: wp.lat, lng: wp.lng },
                      { lat: acceptedPoi.lat, lng: acceptedPoi.lng },
                    ) < 50
                  ) {
                    usePoisStore.getState().setAcceptedStopPoi(null);
                  }
                }
              }
            }
          },
          onFrame: (frame) => {
            void telemetryChannel.sendFrame(frame);
          },
          onHudUpdate: (hud) => {
            const store = useDrivingStore.getState();
            store.setIsDriving(hud.isDriving);
            store.setSamplingIntervalMs(hud.samplingIntervalMs);
            store.setHudTelemetry({
              currentSpeedKmh: hud.currentSpeedKmh,
              speedLimitKmh: hud.speedLimitKmh,
              isSpeeding: hud.isSpeeding,
              ownProgressSM: hud.ownProgressSM,
            });
            store.setOwnSeq(hud.ownSeq);
          },
          onPermissionChange: (status) => {
            useDrivingStore.getState().setGpsPermissionStatus(status);
          },
        },
      });
    }

    return () => {
      locationService.stop();
      unsubChannel();
    };
  }, [activeDrivingGroupId, currentUserId, selfMemberId, isCopilot]);

  // Recompute deterministic remaining range and push scalar update to LocationService
  // without subscribing App to high-frequency ownProgressSM updates (FR-007, FR-008, FR-009).
  useEffect(() => {
    const syncProgressAndReminder = (progressSM: number) => {
      const estimatedRangeKm = calculateEstimatedRangeKm(
        activeVehicle,
        progressSM / 1000,
      );
      getLocationService().setEstimatedRangeKm(estimatedRangeKm);
      const activeGroupRow = groups.find((g) => g.id === activeDrivingGroupId);
      const fullRangeKm =
        activeVehicle?.tank_capacity_l && activeVehicle?.avg_consumption_l_100km
          ? (activeVehicle.tank_capacity_l /
              activeVehicle.avg_consumption_l_100km) *
            100
          : null;
      const remainingFuelPct =
        estimatedRangeKm !== null && fullRangeKm !== null && fullRangeKm > 0
          ? Math.min(100, Math.max(0, (estimatedRangeKm / fullRangeKm) * 100))
          : null;
      usePoisStore.getState().setUserProgressM(progressSM);
      usePoisStore.getState().tickReminder({
        currentDistanceKm: progressSM / 1000,
        nowMs: Date.now(),
        stopFrequencyKm: activeGroupRow?.settings?.stop_frequency_km,
        autoSuggestFuelOnLimit:
          activeGroupRow?.settings?.auto_suggest_fuel_on_limit ?? true,
        isCopilot,
        hasVehicle: Boolean(activeVehicle),
        remainingFuelPct,
        remainingRangeKm: estimatedRangeKm,
      });
    };

    syncProgressAndReminder(useDrivingStore.getState().ownProgressSM);

    const unsubscribe = useDrivingStore.subscribe((state, prevState) => {
      if (state.ownProgressSM !== prevState.ownProgressSM) {
        syncProgressAndReminder(state.ownProgressSM);
      }
    });

    return unsubscribe;
  }, [activeVehicle, activeDrivingGroupId, groups, isCopilot]);

  // Periodically evaluate reminder auto-hide timeout (30 s) & fetch POIs when online in driving mode.
  useEffect(() => {
    const origin = activeRouteOrigin;
    if (origin && isSupabaseConfigured() && isOnline) {
      const originCellKey = getOsmCellKey(origin.lat, origin.lng);
      if (!fetchedPoiCellsRef.current.has(originCellKey)) {
        fetchedPoiCellsRef.current.set(originCellKey, Date.now());
        lastPoiAttemptAtRef.current = Date.now();
        void usePoisStore
          .getState()
          .fetchPoisForLocation(origin.lat, origin.lng, {
            includePrices: true,
          })
          .then((ok) => {
            if (!ok) {
              fetchedPoiCellsRef.current.delete(originCellKey);
              failedPoiCellsRef.current.set(originCellKey, Date.now());
              if (__DEV__) {
                console.warn(
                  "[POIs] origin fetch failed:",
                  usePoisStore.getState().lastErrorCode,
                );
              }
              return;
            }
            failedPoiCellsRef.current.delete(originCellKey);
            lastPoiMatrixAtRef.current = Date.now();
            lastPoiMatrixOriginRef.current = {
              lat: origin.lat,
              lng: origin.lng,
            };
            void usePoisStore
              .getState()
              .refreshPoiRouteDistances({ lat: origin.lat, lng: origin.lng });
          });
      }
    }
    const timer = setInterval(() => {
      const activeGroupRow = useGroupStore
        .getState()
        .groups.find((g) => g.id === activeDrivingGroupId);
      const currentProgressKm = useDrivingStore.getState().ownProgressSM / 1000;
      const vehicle = useVehicleStore.getState().activeVehicle;
      const estimatedRangeKm = calculateEstimatedRangeKm(
        vehicle,
        currentProgressKm,
      );
      const fullRangeKm =
        vehicle?.tank_capacity_l && vehicle?.avg_consumption_l_100km
          ? (vehicle.tank_capacity_l / vehicle.avg_consumption_l_100km) * 100
          : null;
      const remainingFuelPct =
        estimatedRangeKm !== null && fullRangeKm !== null && fullRangeKm > 0
          ? Math.min(100, Math.max(0, (estimatedRangeKm / fullRangeKm) * 100))
          : null;
      usePoisStore.getState().tickReminder({
        currentDistanceKm: currentProgressKm,
        nowMs: Date.now(),
        stopFrequencyKm: activeGroupRow?.settings?.stop_frequency_km,
        autoSuggestFuelOnLimit:
          activeGroupRow?.settings?.auto_suggest_fuel_on_limit ?? true,
        isCopilot,
        hasVehicle: Boolean(vehicle),
        remainingFuelPct,
        remainingRangeKm: estimatedRangeKm,
      });
    }, 5_000);
    return () => clearInterval(timer);
  }, [activeDrivingGroupId, activeRouteOrigin, isOnline, isCopilot]);

  return null;
}

function HomeRouteContainer({
  onOpenSettings,
  onOpenScanner,
  onOpenLobby,
}: {
  onOpenSettings: () => void;
  onOpenScanner: () => void;
  onOpenLobby: (groupId: string) => void;
}) {
  const expiredGroupNotice = useAuthStore((s) => s.expiredGroupNotice);
  const dismissExpiredGroupNotice = useAuthStore(
    (s) => s.dismissExpiredGroupNotice,
  );

  return (
    <HomeGroupsScreen
      useGroupStore={useGroupStore}
      defaultDisplayName="Piloto"
      expiredGroupNotice={expiredGroupNotice}
      onDismissExpiredNotice={dismissExpiredGroupNotice}
      onOpenSettings={onOpenSettings}
      onOpenScanner={onOpenScanner}
      onOpenLobby={onOpenLobby}
    />
  );
}

function SettingsRouteContainer({
  currentUserId,
  onBack,
  onOpenVehicleSettings,
  onOpenPreferencesSettings,
}: {
  currentUserId: string | null;
  onBack: () => void;
  onOpenVehicleSettings: () => void;
  onOpenPreferencesSettings: () => void;
}) {
  const isDriving = useDrivingStore((s) => s.isDriving);
  const activeDrivingGroupId = useDrivingStore((s) => s.activeGroupId);
  const isCopilot = useIsCopilotForGroup(activeDrivingGroupId, currentUserId);
  const canOpenVehicleSettings = canAccessProfileSettings({
    isDriving,
    isCopilot,
  });

  const handleOpenVehicle = useCallback(() => {
    if (canOpenVehicleSettings) {
      onOpenVehicleSettings();
    }
  }, [canOpenVehicleSettings, onOpenVehicleSettings]);

  const handleOpenPreferences = useCallback(() => {
    if (canOpenVehicleSettings) {
      onOpenPreferencesSettings();
    }
  }, [canOpenVehicleSettings, onOpenPreferencesSettings]);

  return (
    <Suspense fallback={<ScreenLoadingFallback />}>
      <LazyAccountSettingsScreen
        useAuthStore={useAuthStore}
        onBack={onBack}
        onOpenVehicleSettings={handleOpenVehicle}
        onOpenPreferencesSettings={handleOpenPreferences}
        vehicleSettingsLocked={!canOpenVehicleSettings}
        preferencesSettingsLocked={!canOpenVehicleSettings}
      />
    </Suspense>
  );
}

function VehicleSettingsRouteContainer({
  currentUserId,
  isRegistered,
  returnToGroupId,
  onBackToLobby,
  onBackToSettings,
}: {
  currentUserId: string | null;
  isRegistered: boolean;
  returnToGroupId?: string;
  onBackToLobby: (groupId: string) => void;
  onBackToSettings: () => void;
}) {
  const isDriving = useDrivingStore((s) => s.isDriving);
  const activeDrivingGroupId = useDrivingStore((s) => s.activeGroupId);
  const isCopilot = useIsCopilotForGroup(activeDrivingGroupId, currentUserId);

  const handleBack = useCallback(() => {
    if (returnToGroupId) {
      onBackToLobby(returnToGroupId);
    } else {
      onBackToSettings();
    }
  }, [returnToGroupId, onBackToLobby, onBackToSettings]);

  const handleVehicleAdded = useCallback(
    (vehicle: Parameters<NonNullable<Parameters<typeof LazyProfileSettingsScreen>[0]["onVehicleAdded"]>>[0]) => {
      if (!returnToGroupId) {
        return;
      }
      const groupState = useGroupStore.getState();
      const member = (
        groupState.membersByGroupId[returnToGroupId] ??
        groupState.lobbyMembers
      ).find((m) => m.user_id === currentUserId);
      void useVehicleStore
        .getState()
        .setActiveVehicle(vehicle.id, {
          ownerId: currentUserId,
          isRegistered,
        })
        .then((activated) => {
          if (member) {
            void groupState.setMemberVehicle({
              groupId: returnToGroupId,
              memberId: member.id,
              vehicleId: vehicle.id,
              vehicle: activated ?? vehicle,
            });
          }
        });
    },
    [returnToGroupId, currentUserId, isRegistered],
  );

  return (
    <Suspense fallback={<ScreenLoadingFallback />}>
      <LazyProfileSettingsScreen
        useVehicleStore={useVehicleStore}
        ownerId={currentUserId}
        isRegistered={isRegistered}
        isDriving={isDriving}
        isCopilot={isCopilot}
        onBack={handleBack}
        onVehicleAdded={handleVehicleAdded}
      />
    </Suspense>
  );
}

function PreferencesSettingsRouteContainer({
  currentUserId,
  onBack,
}: {
  currentUserId: string | null;
  onBack: () => void;
}) {
  const isDriving = useDrivingStore((s) => s.isDriving);
  const activeDrivingGroupId = useDrivingStore((s) => s.activeGroupId);
  const isCopilot = useIsCopilotForGroup(activeDrivingGroupId, currentUserId);

  return (
    <Suspense fallback={<ScreenLoadingFallback />}>
      <LazyPreferencesSettingsScreen
        useVehicleStore={useVehicleStore}
        isDriving={isDriving}
        isCopilot={isCopilot}
        onBack={onBack}
      />
    </Suspense>
  );
}

function LobbyRouteContainer({
  groupId,
  currentUserId,
  isRegistered,
  tripNoticeMessage,
  clearTripNoticeTimer,
  setTripNotice,
  notifiedTripGroupIdsRef,
  showTripNoticeOnce,
  onBack,
  onOpenAddVehicle,
  onEnterDriving,
  onOpenMap,
}: {
  groupId: string;
  currentUserId: string | null;
  isRegistered: boolean;
  tripNoticeMessage: string | null;
  clearTripNoticeTimer: () => void;
  setTripNotice: React.Dispatch<
    React.SetStateAction<{ groupId: string; message: string } | null>
  >;
  notifiedTripGroupIdsRef: React.MutableRefObject<Set<string>>;
  showTripNoticeOnce: (groupId: string, leaderId: string | null) => void;
  onBack: () => void;
  onOpenAddVehicle: (groupId: string) => void;
  onEnterDriving: (groupId: string) => void;
  onOpenMap: (groupId: string, userMarkerColor: string | null) => void;
}) {
  const vehicles = useVehicleStore((s) => s.vehicles);
  const activeVehicle = useVehicleStore((s) => s.activeVehicle);
  const activeGroup = useGroupStore((s) => s.activeGroup);
  const groups = useGroupStore((s) => s.groups);
  const isDriving = useDrivingStore((s) => s.isDriving);
  const activeDrivingGroupId = useDrivingStore((s) => s.activeGroupId);
  const refuelPromptVisible = usePoisStore((s) => s.refuelPromptVisible);
  const refuelPromptStation = usePoisStore((s) => s.refuelPromptStation);
  const isCopilot = useIsCopilotForGroup(
    activeDrivingGroupId ?? groupId,
    currentUserId,
  );

  const lobbyGroup =
    activeGroup?.id === groupId
      ? activeGroup
      : groups.find((g) => g.id === groupId);
  const activeLobbyGroupStatus = lobbyGroup?.status ?? null;
  const activeLobbyGroupLeaderId = lobbyGroup?.leader_id ?? null;

  // Show a one-time temporary notice in the Lobby when the leader starts the trip.
  // Only shown to non-leader devices; NEVER auto-opens the map or driving mode.
  useEffect(() => {
    if (activeLobbyGroupStatus !== "driving") {
      notifiedTripGroupIdsRef.current.delete(groupId);
      setTripNotice((prev) => {
        if (prev?.groupId === groupId) {
          clearTripNoticeTimer();
          return null;
        }
        return prev;
      });
      return;
    }

    const drivingStore = useDrivingStore.getState();
    if (drivingStore.isTripActive && drivingStore.activeGroupId === groupId) {
      // User already entered driving mode and returned to Lobby (FR-015): do not notify again.
      notifiedTripGroupIdsRef.current.add(groupId);
      return;
    }

    showTripNoticeOnce(groupId, activeLobbyGroupLeaderId);
  }, [
    groupId,
    activeLobbyGroupStatus,
    activeLobbyGroupLeaderId,
    clearTripNoticeTimer,
    setTripNotice,
    notifiedTripGroupIdsRef,
    showTripNoticeOnce,
  ]);

  const handleSelectGroupVehicle = useCallback(
    async (
      gid: string,
      memberId: string,
      vehicle: (typeof vehicles)[number] | null,
    ) => {
      let activatedVehicle = vehicle;
      if (vehicle) {
        activatedVehicle =
          (await useVehicleStore.getState().setActiveVehicle(vehicle.id, {
            ownerId: currentUserId,
            isRegistered,
          })) ?? vehicle;
      }
      await useGroupStore.getState().setMemberVehicle({
        groupId: gid,
        memberId,
        vehicleId: vehicle?.id ?? null,
        vehicle: activatedVehicle,
      });
    },
    [currentUserId, isRegistered],
  );

  const handleConfirmRefuel = useCallback(
    (payload: Parameters<ReturnType<typeof usePoisStore.getState>["confirmRefuel"]>[0]) => {
      const fullRangeKm =
        activeVehicle?.tank_capacity_l &&
        activeVehicle?.avg_consumption_l_100km
          ? (activeVehicle.tank_capacity_l /
              activeVehicle.avg_consumption_l_100km) *
            100
          : null;
      const estRangeKm = calculateEstimatedRangeKm(
        activeVehicle,
        useDrivingStore.getState().ownProgressSM / 1000,
      );
      const currentFuelPct =
        estRangeKm !== null && fullRangeKm !== null && fullRangeKm > 0
          ? Math.min(100, Math.max(0, (estRangeKm / fullRangeKm) * 100))
          : null;
      return usePoisStore.getState().confirmRefuel({
        ...payload,
        vehicleId: activeVehicle?.id ?? null,
        tankCapacityL: activeVehicle?.tank_capacity_l ?? null,
        avgConsumptionL100km: activeVehicle?.avg_consumption_l_100km ?? null,
        currentFuelPct,
      });
    },
    [activeVehicle],
  );

  const handleOpenMap = useCallback(
    (gid: string) => {
      const drivingStore = useDrivingStore.getState();
      const routeStore = useRouteStore.getState();
      const isGroupDriving =
        (drivingStore.isTripActive && drivingStore.activeGroupId === gid) ||
        lobbyGroup?.status === "driving" ||
        (routeStore.groupId === gid &&
          routeStore.status === "driving" &&
          !routeStore.isEnding);

      if (isGroupDriving) {
        onEnterDriving(gid);
        return;
      }

      const groupState = useGroupStore.getState();
      const member = (
        groupState.membersByGroupId[gid] ?? groupState.lobbyMembers
      ).find((m) => m.user_id === currentUserId);
      onOpenMap(gid, member?.marker_color ?? null);
    },
    [lobbyGroup?.status, currentUserId, onEnterDriving, onOpenMap],
  );

  return (
    <Suspense fallback={<ScreenLoadingFallback />}>
      <LazyGroupLobbyScreen
        groupId={groupId}
        currentUserId={currentUserId}
        useGroupStore={useGroupStore}
        leaderTripNotice={tripNoticeMessage}
        vehicles={vehicles}
        activeVehicleId={activeVehicle?.id ?? null}
        hasPromptedVehicle={uiPrefs.hasPromptedVehicleForGroup(groupId)}
        onMarkVehiclePrompted={(gid) => {
          uiPrefs.markVehiclePromptedForGroup(gid);
        }}
        onSelectGroupVehicle={handleSelectGroupVehicle}
        onOpenAddVehicle={onOpenAddVehicle}
        isGpsDriving={isDriving}
        refuelPromptVisible={!isCopilot && refuelPromptVisible}
        refuelStationName={refuelPromptStation?.name ?? null}
        onDismissRefuelPrompt={() =>
          usePoisStore.getState().dismissRefuelPrompt()
        }
        onConfirmRefuel={handleConfirmRefuel}
        onBack={onBack}
        onOpenMap={handleOpenMap}
      />
    </Suspense>
  );
}

function MapRouteContainer({
  groupId,
  currentUserId,
  userMarkerColor,
  isSessionReady,
  isOnline,
  notifiedTripGroupIdsRef,
  setTripNotice,
  dismissTripNotice,
  onBack,
  onEnterDriving,
}: {
  groupId: string;
  currentUserId: string | null;
  userMarkerColor: string | null;
  isSessionReady: boolean;
  isOnline: boolean;
  notifiedTripGroupIdsRef: React.MutableRefObject<Set<string>>;
  setTripNotice: React.Dispatch<
    React.SetStateAction<{ groupId: string; message: string } | null>
  >;
  dismissTripNotice: () => void;
  onBack: () => void;
  onEnterDriving: (groupId: string, routeId?: string | null) => void;
}) {
  const activeMapGroupLeaderId = useGroupStore(
    (s) => s.groups.find((g) => g.id === groupId)?.leader_id ?? null,
  );
  const activeRouteId = useRouteStore((s) => s.routeId);
  const activeRouteGroupId = useRouteStore((s) => s.groupId);
  const activeRouteStatus = useRouteStore((s) => s.status);
  const isRouteEnding = useRouteStore((s) => s.isEnding);
  const isLeader = Boolean(
    activeMapGroupLeaderId &&
      currentUserId &&
      activeMapGroupLeaderId === currentUserId,
  );

  // Automatically enter driving mode for non-leader members already viewing the map
  // when the synced group route transitions to `driving`.
  useEffect(() => {
    if (
      !isLeader &&
      activeRouteGroupId === groupId &&
      activeRouteStatus === "driving" &&
      !isRouteEnding
    ) {
      onEnterDriving(groupId, activeRouteId);
    }
  }, [
    isLeader,
    activeRouteGroupId,
    groupId,
    activeRouteStatus,
    activeRouteId,
    isRouteEnding,
    onEnterDriving,
  ]);

  // Keep group state & active route synchronized while viewing the planning map.
  // If the leader starts the trip, non-leader members already on the map enter driving mode automatically.
  useEffect(() => {
    if (!isSessionReady || !isSupabaseConfigured()) {
      return;
    }
    const sub = groupRealtimeManager.subscribe(groupId, {
      onGroupChange: () => {
        void useGroupStore
          .getState()
          .loadGroups(isOnline, { force: true })
          .then(() => {
            const updatedGroup = useGroupStore
              .getState()
              .groups.find((g) => g.id === groupId);
            if (updatedGroup?.status === "driving") {
              const routeStore = useRouteStore.getState();
              routeStore.setContext(groupId, currentUserId);
              void routeStore.loadActiveRoute(groupId);
              if (!isLeader) {
                onEnterDriving(
                  groupId,
                  routeStore.groupId === groupId ? routeStore.routeId : null,
                );
              }
            } else {
              notifiedTripGroupIdsRef.current.delete(groupId);
              setTripNotice((prev) =>
                prev?.groupId === groupId ? null : prev,
              );
            }
          });
      },
      onMemberChange: () => {
        void useGroupStore.getState().loadGroupMembers(groupId);
      },
    });

    return () => {
      sub.unsubscribe();
    };
  }, [
    groupId,
    isSessionReady,
    isOnline,
    currentUserId,
    isLeader,
    onEnterDriving,
    notifiedTripGroupIdsRef,
    setTripNotice,
  ]);

  const handleTripStarted = useCallback(
    (routeId?: string | null) => {
      onEnterDriving(groupId, routeId ?? activeRouteId);
    },
    [groupId, activeRouteId, onEnterDriving],
  );

  const handleEndTrip = useCallback(() => {
    notifiedTripGroupIdsRef.current.delete(groupId);
    dismissTripNotice();
    void useRouteStore
      .getState()
      .endTrip()
      .finally(() => {
        void useGroupStore.getState().loadGroups(isOnline, { force: true });
      });
    useDrivingStore.getState().endTrip();
    usePoisStore.getState().resetReminder();
  }, [groupId, isOnline, notifiedTripGroupIdsRef, dismissTripNotice]);

  return (
    <Suspense fallback={<ScreenLoadingFallback />}>
      <LazyRoutePlanningScreen
        groupId={groupId}
        currentUserId={currentUserId}
        userMarkerColor={userMarkerColor}
        isLeader={isLeader}
        useRouteStore={useRouteStore}
        proxyClient={routeProxyClient}
        onBack={onBack}
        onTripStarted={handleTripStarted}
        onEndTrip={handleEndTrip}
      />
    </Suspense>
  );
}

function DrivingRouteContainer({
  groupId,
  currentUserId,
  onBackToLobby,
  onEndTrip,
}: {
  groupId: string;
  currentUserId: string | null;
  onBackToLobby: () => void;
  onEndTrip: () => void;
}) {
  const activeVehicle = useVehicleStore((s) => s.activeVehicle);
  const groups = useGroupStore((s) => s.groups);
  const lobbyMembers = useGroupStore((s) => s.lobbyMembers);
  const membersByGroupId = useGroupStore((s) => s.membersByGroupId);
  const activeRoutePolyline = useRouteStore((s) => s.polyline);
  const activeRouteOrigin = useRouteStore((s) => s.origin);
  const activeRouteDestination = useRouteStore((s) => s.destination);
  const activeRouteWaypoints = useRouteStore((s) => s.waypoints);
  const activeRouteOptions = useRouteStore((s) => s.options);
  const activeRouteDistanceM = useRouteStore((s) => s.distanceM);
  const activeRouteEtaSec = useRouteStore((s) => s.etaSec);
  const activeRouteIsCalculating = useRouteStore((s) => s.isCalculating);
  const activeRouteIsRerouting = useRouteStore((s) => s.isRerouting);

  const decodedActiveRoute = useMemo<LatLng[]>(
    () => (activeRoutePolyline ? decodePolyline6(activeRoutePolyline) : []),
    [activeRoutePolyline],
  );
  const activeRouteCumulativeDistances = useMemo<number[]>(
    () => computeCumulativeDistances(decodedActiveRoute),
    [decodedActiveRoute],
  );
  const drivingBiasCoords = useMemo(
    () =>
      activeRouteOrigin
        ? { lat: activeRouteOrigin.lat, lng: activeRouteOrigin.lng }
        : null,
    [activeRouteOrigin],
  );

  const drivingGroup = groups.find((g) => g.id === groupId);
  const drivingMembers = membersByGroupId[groupId] ?? lobbyMembers;
  const selfMember =
    drivingMembers.find((m) => m.user_id === currentUserId) ?? null;
  const isCopilot = Boolean(selfMember?.is_copilot);
  const isSoloRider = drivingMembers.length <= 1;
  const isLeader = Boolean(
    drivingGroup?.leader_id &&
      currentUserId &&
      drivingGroup.leader_id === currentUserId,
  );

  const handleDrivingProposePoiStop = useCallback((poi: PoiDTO) => {
    submitPoiStopProposal(poi);
  }, []);

  const handleDrivingProposeRoutePoint = useCallback((point: RoutePoint) => {
    submitRoutePointStopProposal(point);
  }, []);

  const activeProposal = useStopConsensusStore((s) => s.activeProposal);
  const proposalVotesByMember = useStopConsensusStore((s) => s.votesByMember);
  const proposalTally = useStopConsensusStore((s) => s.tally);
  const proposalIsSubmitting = useStopConsensusStore((s) => s.isSubmitting);
  const proposalProposerName = useMemo(() => {
    if (!activeProposal) {
      return null;
    }
    const member = drivingMembers.find(
      (m) => m.id === activeProposal.proposed_by_member_id,
    );
    return member?.display_name ?? null;
  }, [activeProposal, drivingMembers]);

  const handleVoteProposal = useCallback(
    (proposalId: string, vote: "yes" | "no") => {
      void useStopConsensusStore
        .getState()
        .castVote(stopConsensusClient, proposalId, vote)
        .then((ok) => {
          if (!ok) {
            const err = useStopConsensusStore.getState().lastError;
            Alert.alert(
              "No se pudo registrar el voto",
              formatProposalErrorMessage(
                err?.code ?? "UNKNOWN_ERROR",
                err?.message ?? "No se pudo enviar tu voto.",
              ),
            );
          }
        });
    },
    [],
  );

  const handleExpireProposal = useCallback((proposalId: string) => {
    void useStopConsensusStore
      .getState()
      .resolveExpiredProposal(stopConsensusClient, proposalId);
  }, []);

  const handleDismissProposal = useCallback(() => {
    useStopConsensusStore.getState().reset();
  }, []);

  const handleDrivingToggleExclusion = useCallback(
    (
      key: Parameters<
        ReturnType<typeof useRouteStore.getState>["toggleExclusion"]
      >[0],
    ) => {
      const store = useRouteStore.getState();
      store.toggleExclusion(key);
      void getCurrentGpsPoint()
        .then((gpsPoint) => {
          useRouteStore.getState().setOrigin(gpsPoint);
        })
        .catch(() => {
          // Keep existing origin if GPS lookup fails transiently.
        })
        .finally(() => {
          const latest = useRouteStore.getState();
          if (latest.origin && latest.destination) {
            void latest.recalculateRoute().then(() => {
              const updated = useRouteStore.getState();
              if (!updated.errorCode && updated.distanceM !== null) {
                useDrivingStore
                  .getState()
                  .setTripTotalDistanceM(updated.distanceM);
              }
            });
          }
        });
    },
    [],
  );

  const handleDrivingChangeDestination = useCallback((point: RoutePoint) => {
    void getCurrentGpsPoint()
      .then((gpsPoint) => {
        useRouteStore.getState().setOrigin(gpsPoint);
      })
      .catch(() => {
        // Keep existing origin if GPS lookup fails transiently.
      })
      .finally(() => {
        const latest = useRouteStore.getState();
        latest.setDestination(point);
        if (latest.origin) {
          void latest.recalculateRoute().then(() => {
            const updated = useRouteStore.getState();
            if (!updated.errorCode && updated.distanceM !== null) {
              useDrivingStore
                .getState()
                .setTripTotalDistanceM(updated.distanceM);
            }
          });
        }
      });
  }, []);

  return (
    <Suspense fallback={<ScreenLoadingFallback />}>
      <LazyDrivingScreen
        routePolyline={decodedActiveRoute}
        cumulativeDistances={activeRouteCumulativeDistances}
        waypoints={activeRouteWaypoints}
        controller={getTelemetryMapController()}
        useDrivingStore={useDrivingStore}
        usePoisStore={usePoisStore}
        voiceInputAdapter={offlineVoiceInputAdapter}
        isCopilot={isCopilot}
        isSoloRider={isSoloRider}
        stopFrequencyKm={drivingGroup?.settings?.stop_frequency_km}
        vehicleId={activeVehicle?.id ?? null}
        tankCapacityL={activeVehicle?.tank_capacity_l ?? null}
        activeVehicle={activeVehicle}
        onProposePoiStop={handleDrivingProposePoiStop}
        isLeader={isLeader}
        isRerouting={activeRouteIsRerouting || activeRouteIsCalculating}
        destination={activeRouteDestination}
        destinationLabel={activeRouteDestination?.label ?? null}
        totalDistanceM={activeRouteDistanceM}
        etaSec={activeRouteEtaSec}
        proxyClient={routeProxyClient}
        biasCoords={drivingBiasCoords}
        routeOptions={activeRouteOptions}
        isCalculatingRoute={activeRouteIsCalculating}
        onToggleExclusion={handleDrivingToggleExclusion}
        onChangeDestination={handleDrivingChangeDestination}
        onAddWaypoint={
          isSoloRider ? addWaypointAndRecalculate : handleDrivingProposeRoutePoint
        }
        onRemoveWaypoint={
          isLeader || isSoloRider ? removeWaypointAndRecalculate : undefined
        }
        activeProposal={activeProposal}
        proposalProposerName={proposalProposerName}
        proposalVotesByMember={proposalVotesByMember}
        proposalTally={proposalTally}
        proposalIsSubmitting={proposalIsSubmitting}
        currentMemberId={selfMember?.id ?? null}
        onVoteProposal={handleVoteProposal}
        onExpireProposal={handleExpireProposal}
        onDismissProposal={handleDismissProposal}
        onBackToLobby={onBackToLobby}
        onEndTrip={onEndTrip}
      />
    </Suspense>
  );
}

export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: "home" });
  const [isOnline, setIsOnline] = useState(true);
  const [isJoiningInvite, setIsJoiningInvite] = useState(false);
  const [tripNotice, setTripNotice] = useState<{
    groupId: string;
    message: string;
  } | null>(null);
  const notifiedTripGroupIdsRef = useRef<Set<string>>(new Set());
  const tripNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const authStatus = useAuthStore((s) => s.status);
  const currentUserId = useAuthStore((s) => s.userId);
  const isAnonymous = useAuthStore((s) => s.isAnonymous);
  const invitationPreview = useGroupStore((s) => s.invitationPreview);
  const pendingInviteGroupId = useGroupStore((s) => s.pendingInviteGroupId);
  const isTripActive = useDrivingStore((s) => s.isTripActive);
  const activeDrivingGroupId = useDrivingStore((s) => s.activeGroupId);

  const isRegistered =
    authStatus === "Registered" && !isAnonymous && currentUserId !== null;
  const isSessionReady =
    authStatus === "AnonReady" || authStatus === "Registered";

  const clearTripNoticeTimer = useCallback(() => {
    if (tripNoticeTimerRef.current) {
      clearTimeout(tripNoticeTimerRef.current);
      tripNoticeTimerRef.current = null;
    }
  }, []);

  const dismissTripNotice = useCallback(() => {
    clearTripNoticeTimer();
    setTripNotice(null);
  }, [clearTripNoticeTimer]);

  const showTripNoticeOnce = useCallback(
    (groupId: string, leaderId: string | null) => {
      // Only show to non-leader group members, once per active trip, never auto-opening the map.
      if (!leaderId || !currentUserId || leaderId === currentUserId) {
        return;
      }
      if (notifiedTripGroupIdsRef.current.has(groupId)) {
        return;
      }
      notifiedTripGroupIdsRef.current.add(groupId);
      setTripNotice({
        groupId,
        message: "El líder ha iniciado el viaje",
      });
      clearTripNoticeTimer();
      tripNoticeTimerRef.current = setTimeout(() => {
        tripNoticeTimerRef.current = null;
        setTripNotice((prev) => (prev?.groupId === groupId ? null : prev));
      }, TRIP_NOTICE_DURATION_MS);
    },
    [currentUserId, clearTripNoticeTimer],
  );

  useEffect(() => {
    return () => {
      clearTripNoticeTimer();
    };
  }, [clearTripNoticeTimer]);

  // Stop any initialized driving singletons if trip becomes inactive.
  useEffect(() => {
    if (!isTripActive || !activeDrivingGroupId) {
      stopInitializedDrivingServices();
    }
  }, [isTripActive, activeDrivingGroupId]);

  const enterDrivingMode = useCallback(
    (groupId: string, routeId?: string | null) => {
      notifiedTripGroupIdsRef.current.add(groupId);
      dismissTripNotice();
      const routeStore = useRouteStore.getState();
      const drivingStore = useDrivingStore.getState();
      const resolvedRouteId =
        routeId ??
        (routeStore.groupId === groupId ? routeStore.routeId : null);

      if (
        !drivingStore.isTripActive ||
        drivingStore.activeGroupId !== groupId
      ) {
        drivingStore.startTrip({
          groupId,
          routeId: resolvedRouteId,
          totalDistanceM:
            routeStore.groupId === groupId ? routeStore.distanceM : null,
        });
      }
      void useGroupStore.getState().loadGroupMembers(groupId);
      setScreen({ name: "driving", groupId });
    },
    [dismissTripNotice],
  );

  const handleOpenInviteGroupId = useCallback(async (groupId: string) => {
    const preview = await useGroupStore
      .getState()
      .loadInvitationPreview(groupId);
    if (!preview) {
      return;
    }
    useGroupStore.getState().setPendingInviteGroupId(null);

    // Q5 / FR-006: already-claimed member bypasses confirmation modal directly to Lobby.
    if (preview.is_already_member) {
      useGroupStore.getState().clearInvitationPreview();
      setScreen({ name: "lobby", groupId: preview.group_id });
    }
  }, []);

  const handleIncomingUrl = useCallback(
    (rawUrl: string) => {
      const parsed = parseGroupInviteUrl(rawUrl);
      if (!parsed.ok) {
        Alert.alert("Invitación no válida", parsed.message);
        return;
      }
      // Buffer until anonymous/authenticated session holds a valid JWT (cold-start guard).
      useGroupStore.getState().setPendingInviteGroupId(parsed.invite.group_id);
      if (isSessionReady) {
        void handleOpenInviteGroupId(parsed.invite.group_id);
      }
    },
    [isSessionReady, handleOpenInviteGroupId],
  );

  // Bootstrap identity, connectivity listener, and offline-first Home groups.
  useEffect(() => {
    void useAuthStore.getState().bootstrap();

    const authSubscription = isSupabaseConfigured()
      ? getSupabaseClient().auth.onAuthStateChange((_event, session) => {
          const sessionUser = session?.user;
          if (!sessionUser?.id) {
            return;
          }
          const current = useAuthStore.getState();
          const nextIsAnonymous = Boolean(sessionUser.is_anonymous);
          if (
            current.userId !== sessionUser.id ||
            current.status === "Init" ||
            current.status === "LocalOnly"
          ) {
            useAuthStore.setState({
              status: nextIsAnonymous ? "AnonReady" : "Registered",
              userId: sessionUser.id,
              email: sessionUser.email ?? null,
              isAnonymous: nextIsAnonymous,
            });
          }
        }).data.subscription
      : null;

    const unsubscribe = NetInfo.addEventListener((state) => {
      const online = Boolean(
        state.isConnected && state.isInternetReachable !== false,
      );
      if (online === isNetworkOnline) {
        return;
      }
      isNetworkOnline = online;
      setIsOnline(online);
      void useAuthStore.getState().handleConnectivityChange(online);
      void useGroupStore.getState().loadGroups(online);
    });

    return () => {
      authSubscription?.unsubscribe();
      unsubscribe();
    };
  }, []);

  // Load offline vehicle profile & MMKV preferences on startup.
  useEffect(() => {
    void useVehicleStore.getState().loadVehicle();
    useVehicleStore.getState().loadPreferences();
  }, []);

  // Backfill LocalOnly vehicle owner_id once per user when identity arrives.
  useEffect(() => {
    if (
      isSessionReady &&
      currentUserId &&
      !uiPrefs.hasBackfilledVehicleOwner(currentUserId)
    ) {
      void useVehicleStore
        .getState()
        .backfillOwnerId(currentUserId)
        .then(() => {
          uiPrefs.markVehicleOwnerBackfilled(currentUserId);
        });
    }
  }, [isSessionReady, currentUserId]);

  // Refresh Home groups when session becomes ready.
  useEffect(() => {
    if (isSessionReady) {
      void useGroupStore.getState().loadGroups(isOnline);
    }
  }, [isSessionReady, isOnline]);

  // Listen to initial & runtime deep links / Universal Links (FR-005).
  useEffect(() => {
    void Linking.getInitialURL().then((url) => {
      if (url) {
        handleIncomingUrl(url);
      }
    });

    const sub = Linking.addEventListener("url", (event) => {
      handleIncomingUrl(event.url);
    });

    return () => {
      sub.remove();
    };
  }, [handleIncomingUrl]);

  // Flush buffered cold-start invite once JWT session is ready.
  useEffect(() => {
    if (isSessionReady && pendingInviteGroupId) {
      void handleOpenInviteGroupId(pendingInviteGroupId);
    }
  }, [isSessionReady, pendingInviteGroupId, handleOpenInviteGroupId]);

  const handleConfirmJoin = useCallback(
    async (input: {
      displayName: string;
      claimMemberId: string | null;
      isCopilot: boolean;
    }) => {
      if (!invitationPreview || isJoiningInvite) {
        return;
      }
      setIsJoiningInvite(true);
      const ok = await useGroupStore.getState().joinGroup({
        groupId: invitationPreview.group_id,
        displayName: input.displayName,
        claimMemberId: input.claimMemberId,
        isCopilot: input.isCopilot,
      });
      setIsJoiningInvite(false);
      if (ok) {
        setScreen({ name: "lobby", groupId: invitationPreview.group_id });
      }
    },
    [invitationPreview, isJoiningInvite],
  );

  const handleCancelJoin = useCallback(() => {
    useGroupStore.getState().clearInvitationPreview();
    useGroupStore.getState().setPendingInviteGroupId(null);
  }, []);

  const handleGoHome = useCallback(() => setScreen({ name: "home" }), []);
  const handleGoSettings = useCallback(
    () => setScreen({ name: "settings" }),
    [],
  );
  const handleGoScanner = useCallback(
    () => setScreen({ name: "scanner" }),
    [],
  );
  const handleGoVehicleSettings = useCallback(
    () => setScreen({ name: "vehicle-settings" }),
    [],
  );
  const handleGoPreferencesSettings = useCallback(
    () => setScreen({ name: "preferences-settings" }),
    [],
  );
  const handleOpenLobby = useCallback(
    (groupId: string) => setScreen({ name: "lobby", groupId }),
    [],
  );
  const handleOpenAddVehicle = useCallback(
    (gid: string) =>
      setScreen({ name: "vehicle-settings", returnToGroupId: gid }),
    [],
  );
  const handleOpenMap = useCallback(
    (groupId: string, userMarkerColor: string | null) =>
      setScreen({ name: "map", groupId, userMarkerColor }),
    [],
  );
  const handleInviteValidated = useCallback(
    (groupId: string) => {
      setScreen({ name: "home" });
      useGroupStore.getState().setPendingInviteGroupId(groupId);
      if (isSessionReady) {
        void handleOpenInviteGroupId(groupId);
      }
    },
    [isSessionReady, handleOpenInviteGroupId],
  );
  const handleDrivingBackToLobby = useCallback(() => {
    // FR-015: Returning to Lobby keeps trip, GPS, and telemetry alive.
    setScreen((prev) =>
      prev.name === "driving"
        ? { name: "lobby", groupId: prev.groupId }
        : prev,
    );
  }, []);
  const handleRemoteTripEnded = useCallback(
    (groupId: string) => {
      notifiedTripGroupIdsRef.current.delete(groupId);
      dismissTripNotice();
      useDrivingStore.getState().endTrip();
      usePoisStore.getState().resetReminder();
      void useGroupStore.getState().loadGroups(isOnline, { force: true });
      setScreen((prev) => {
        if (prev.name !== "driving" || prev.groupId !== groupId) {
          return prev;
        }
        const groupState = useGroupStore.getState();
        const member = (
          groupState.membersByGroupId[groupId] ?? groupState.lobbyMembers
        ).find((m) => m.user_id === currentUserId);
        return {
          name: "map",
          groupId,
          userMarkerColor: member?.marker_color ?? null,
        };
      });
    },
    [dismissTripNotice, currentUserId, isOnline],
  );

  const handleDrivingEndTrip = useCallback(() => {
    setScreen((prev) => {
      if (prev.name !== "driving") {
        return prev;
      }
      const groupId = prev.groupId;
      notifiedTripGroupIdsRef.current.delete(groupId);
      dismissTripNotice();
      const groupState = useGroupStore.getState();
      const member = (
        groupState.membersByGroupId[groupId] ?? groupState.lobbyMembers
      ).find((m) => m.user_id === currentUserId);
      void useRouteStore
        .getState()
        .endTrip()
        .finally(() => {
          void useGroupStore.getState().loadGroups(isOnline, { force: true });
        });
      useDrivingStore.getState().endTrip();
      usePoisStore.getState().resetReminder();
      return {
        name: "map",
        groupId,
        userMarkerColor: member?.marker_color ?? null,
      };
    });
  }, [dismissTripNotice, currentUserId, isOnline]);

  let content = (
    <HomeRouteContainer
      onOpenSettings={handleGoSettings}
      onOpenScanner={handleGoScanner}
      onOpenLobby={handleOpenLobby}
    />
  );

  if (screen.name === "settings") {
    content = (
      <SettingsRouteContainer
        currentUserId={currentUserId}
        onBack={handleGoHome}
        onOpenVehicleSettings={handleGoVehicleSettings}
        onOpenPreferencesSettings={handleGoPreferencesSettings}
      />
    );
  } else if (screen.name === "vehicle-settings") {
    content = (
      <VehicleSettingsRouteContainer
        currentUserId={currentUserId}
        isRegistered={isRegistered}
        returnToGroupId={screen.returnToGroupId}
        onBackToLobby={handleOpenLobby}
        onBackToSettings={handleGoSettings}
      />
    );
  } else if (screen.name === "preferences-settings") {
    content = (
      <PreferencesSettingsRouteContainer
        currentUserId={currentUserId}
        onBack={handleGoSettings}
      />
    );
  } else if (screen.name === "scanner") {
    content = (
      <Suspense fallback={<ScreenLoadingFallback />}>
        <LazyQrScannerScreen
          onInviteValidated={handleInviteValidated}
          onCancel={handleGoHome}
        />
      </Suspense>
    );
  } else if (screen.name === "lobby") {
    content = (
      <LobbyRouteContainer
        groupId={screen.groupId}
        currentUserId={currentUserId}
        isRegistered={isRegistered}
        tripNoticeMessage={
          tripNotice?.groupId === screen.groupId ? tripNotice.message : null
        }
        clearTripNoticeTimer={clearTripNoticeTimer}
        setTripNotice={setTripNotice}
        notifiedTripGroupIdsRef={notifiedTripGroupIdsRef}
        showTripNoticeOnce={showTripNoticeOnce}
        onBack={handleGoHome}
        onOpenAddVehicle={handleOpenAddVehicle}
        onEnterDriving={enterDrivingMode}
        onOpenMap={handleOpenMap}
      />
    );
  } else if (screen.name === "map") {
    content = (
      <MapRouteContainer
        groupId={screen.groupId}
        currentUserId={currentUserId}
        userMarkerColor={screen.userMarkerColor}
        isSessionReady={isSessionReady}
        isOnline={isOnline}
        notifiedTripGroupIdsRef={notifiedTripGroupIdsRef}
        setTripNotice={setTripNotice}
        dismissTripNotice={dismissTripNotice}
        onBack={() => handleOpenLobby(screen.groupId)}
        onEnterDriving={enterDrivingMode}
      />
    );
  } else if (screen.name === "driving") {
    content = (
      <DrivingRouteContainer
        groupId={screen.groupId}
        currentUserId={currentUserId}
        onBackToLobby={handleDrivingBackToLobby}
        onEndTrip={handleDrivingEndTrip}
      />
    );
  }

  return (
    <View style={styles.root}>
      {isTripActive && activeDrivingGroupId ? (
        <DrivingLifecycleHost
          activeDrivingGroupId={activeDrivingGroupId}
          currentUserId={currentUserId}
          isOnline={isOnline}
          onTripEndedRemotely={handleRemoteTripEnded}
        />
      ) : null}

      {content}

      {screen.name === "map" && tripNotice?.groupId === screen.groupId ? (
        <View style={styles.floatingTripNotice} accessibilityRole="alert">
          <View style={styles.floatingTripNoticeTextWrap}>
            <Text style={styles.floatingTripNoticeTitle}>
              {tripNotice.message}
            </Text>
            <Text style={styles.floatingTripNoticeSubtitle}>
              Pulsa Abrir Mapa cuando estés listo
            </Text>
          </View>
        </View>
      ) : null}

      <JoinConfirmationModal
        visible={Boolean(invitationPreview)}
        preview={invitationPreview}
        defaultDisplayName=""
        isSubmitting={isJoiningInvite}
        onAccept={(input) => void handleConfirmJoin(input)}
        onCancel={handleCancelJoin}
      />

      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  lazyFallback: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#f9fafb",
  },
  floatingTripNotice: {
    position: "absolute",
    top: 56,
    left: 16,
    right: 16,
    backgroundColor: "#dbeafe",
    borderWidth: 1,
    borderColor: "#93c5fd",
    padding: 12,
    borderRadius: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    zIndex: 50,
    elevation: 6,
  },
  floatingTripNoticeTextWrap: {
    flex: 1,
  },
  floatingTripNoticeTitle: {
    color: "#1e3a8a",
    fontSize: 14,
    fontWeight: "700",
  },
  floatingTripNoticeSubtitle: {
    color: "#1d4ed8",
    fontSize: 12,
    marginTop: 2,
  },
});
