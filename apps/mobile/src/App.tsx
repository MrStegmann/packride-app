import { useCallback, useEffect, useState } from "react";
import NetInfo from "@react-native-community/netinfo";
import * as Linking from "expo-linking";
import * as SQLite from "expo-sqlite";
import { StatusBar } from "expo-status-bar";
import { Alert, StyleSheet, View } from "react-native";
import { parseGroupInviteUrl, type OutboxEventDTO } from "@packride/shared-types";
import { AccountSettingsScreen } from "./features/auth/components/AccountSettingsScreen.tsx";
import { createSupabaseAuthService } from "./features/auth/services/auth-service.ts";
import {
  getSupabaseClient,
  isSupabaseConfigured,
} from "./features/auth/services/supabase-client.ts";
import { createAuthStore } from "./features/auth/store/use-auth-store.ts";
import { GroupLobbyScreen } from "./features/groups/components/GroupLobbyScreen.tsx";
import { HomeGroupsScreen } from "./features/groups/components/HomeGroupsScreen.tsx";
import { JoinConfirmationModal } from "./features/groups/components/JoinConfirmationModal.tsx";
import { QrScannerScreen } from "./features/groups/components/QrScannerScreen.tsx";
import { createSupabaseGroupRealtimeManager } from "./features/groups/services/group-realtime.ts";
import { createSupabaseGroupService } from "./features/groups/services/group-service.ts";
import { createGroupStore } from "./features/groups/store/use-group-store.ts";
import { RoutePlanningScreen } from "./features/route-planning/components/RoutePlanningScreen.tsx";
import { createSupabaseGroupRouteRealtimeManager } from "./features/route-planning/services/group-route-realtime.ts";
import { createSupabaseGroupRouteService } from "./features/route-planning/services/group-route-service.ts";
import { downloadCorridorOffline } from "./features/route-planning/services/offline-corridor.ts";
import { createSupabaseRouteProxyClient } from "./features/route-planning/services/route-proxy-client.ts";
import { createRouteStore } from "./features/route-planning/store/use-route-store.ts";
import {
  LocalRepository,
  type SqliteExecutor,
} from "./features/sync/db/local-repository.ts";
import {
  SyncEngine,
  type SyncTransport,
} from "./features/sync/engine/sync-engine.ts";

function createSqliteExecutor(): SqliteExecutor {
  const dbPromise = SQLite.openDatabaseAsync("packride.db");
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

const localRepo = new LocalRepository(createSqliteExecutor());
const authService = createSupabaseAuthService();
const groupService = createSupabaseGroupService();
const groupRealtimeManager = createSupabaseGroupRealtimeManager();
const routeProxyClient = createSupabaseRouteProxyClient();
const groupRouteService = createSupabaseGroupRouteService();
const groupRouteRealtimeManager = createSupabaseGroupRouteRealtimeManager();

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

type Screen =
  | { name: "home" }
  | { name: "settings" }
  | { name: "scanner" }
  | { name: "lobby"; groupId: string }
  | { name: "map"; groupId: string; userMarkerColor: string | null };

export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: "home" });
  const [isOnline, setIsOnline] = useState(true);
  const [isJoiningInvite, setIsJoiningInvite] = useState(false);

  const authStatus = useAuthStore((s) => s.status);
  const currentUserId = useAuthStore((s) => s.userId);
  const expiredGroupNotice = useAuthStore((s) => s.expiredGroupNotice);
  const dismissExpiredGroupNotice = useAuthStore((s) => s.dismissExpiredGroupNotice);

  const invitationPreview = useGroupStore((s) => s.invitationPreview);
  const pendingInviteGroupId = useGroupStore((s) => s.pendingInviteGroupId);
  const activeMapGroupId = screen.name === "map" ? screen.groupId : null;
  const activeMapGroupLeaderId = useGroupStore((s) =>
    activeMapGroupId
      ? (s.groups.find((g) => g.id === activeMapGroupId)?.leader_id ?? null)
      : null,
  );
  const isSessionReady = authStatus === "AnonReady" || authStatus === "Registered";

  const handleOpenInviteGroupId = useCallback(
    async (groupId: string) => {
      const preview = await useGroupStore.getState().loadInvitationPreview(groupId);
      if (!preview) {
        return;
      }
      useGroupStore.getState().setPendingInviteGroupId(null);

      // Q5 / FR-006: already-claimed member bypasses confirmation modal directly to Lobby.
      if (preview.is_already_member) {
        useGroupStore.getState().clearInvitationPreview();
        setScreen({ name: "lobby", groupId: preview.group_id });
      }
    },
    [],
  );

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
          const isAnonymous = Boolean(sessionUser.is_anonymous);
          if (
            current.userId !== sessionUser.id ||
            current.status === "Init" ||
            current.status === "LocalOnly"
          ) {
            useAuthStore.setState({
              status: isAnonymous ? "AnonReady" : "Registered",
              userId: sessionUser.id,
              email: sessionUser.email ?? null,
              isAnonymous,
            });
          }
        }).data.subscription
      : null;

    const unsubscribe = NetInfo.addEventListener((state) => {
      const online = Boolean(state.isConnected && state.isInternetReachable !== false);
      setIsOnline(online);
      void useAuthStore.getState().handleConnectivityChange(online);
      void useGroupStore.getState().loadGroups(online);
    });

    return () => {
      authSubscription?.unsubscribe();
      unsubscribe();
    };
  }, []);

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

  const handleConfirmJoin = async (input: {
    displayName: string;
    claimMemberId: string | null;
  }) => {
    if (!invitationPreview || isJoiningInvite) {
      return;
    }
    setIsJoiningInvite(true);
    const ok = await useGroupStore.getState().joinGroup({
      groupId: invitationPreview.group_id,
      displayName: input.displayName,
      claimMemberId: input.claimMemberId,
    });
    setIsJoiningInvite(false);
    if (ok) {
      setScreen({ name: "lobby", groupId: invitationPreview.group_id });
    }
  };

  let content = (
    <HomeGroupsScreen
      useGroupStore={useGroupStore}
      defaultDisplayName="Piloto"
      expiredGroupNotice={expiredGroupNotice}
      onDismissExpiredNotice={dismissExpiredGroupNotice}
      onOpenSettings={() => setScreen({ name: "settings" })}
      onOpenScanner={() => setScreen({ name: "scanner" })}
      onOpenLobby={(groupId) => setScreen({ name: "lobby", groupId })}
    />
  );

  if (screen.name === "settings") {
    content = (
      <AccountSettingsScreen
        useAuthStore={useAuthStore}
        onBack={() => setScreen({ name: "home" })}
      />
    );
  } else if (screen.name === "scanner") {
    content = (
      <QrScannerScreen
        onInviteValidated={(groupId) => {
          setScreen({ name: "home" });
          useGroupStore.getState().setPendingInviteGroupId(groupId);
          if (isSessionReady) {
            void handleOpenInviteGroupId(groupId);
          }
        }}
        onCancel={() => setScreen({ name: "home" })}
      />
    );
  } else if (screen.name === "lobby") {
    content = (
      <GroupLobbyScreen
        groupId={screen.groupId}
        currentUserId={currentUserId}
        useGroupStore={useGroupStore}
        onBack={() => setScreen({ name: "home" })}
        onOpenMap={(groupId) => {
          const member = useGroupStore
            .getState()
            .lobbyMembers.find((m) => m.user_id === currentUserId);
          setScreen({
            name: "map",
            groupId,
            userMarkerColor: member?.marker_color ?? null,
          });
        }}
      />
    );
  } else if (screen.name === "map") {
    const isLeader = Boolean(
      activeMapGroupLeaderId && currentUserId && activeMapGroupLeaderId === currentUserId,
    );
    content = (
      <RoutePlanningScreen
        groupId={screen.groupId}
        currentUserId={currentUserId}
        userMarkerColor={screen.userMarkerColor}
        isLeader={isLeader}
        useRouteStore={useRouteStore}
        proxyClient={routeProxyClient}
        onBack={() => setScreen({ name: "lobby", groupId: screen.groupId })}
      />
    );
  }

  return (
    <View style={styles.root}>
      {content}

      <JoinConfirmationModal
        visible={Boolean(invitationPreview)}
        preview={invitationPreview}
        defaultDisplayName=""
        isSubmitting={isJoiningInvite}
        onAccept={(input) => void handleConfirmJoin(input)}
        onCancel={() => {
          useGroupStore.getState().clearInvitationPreview();
          useGroupStore.getState().setPendingInviteGroupId(null);
        }}
      />

      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
