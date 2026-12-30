import { useEffect, useState } from "react";
import NetInfo from "@react-native-community/netinfo";
import * as SQLite from "expo-sqlite";
import { StatusBar } from "expo-status-bar";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { AccountSettingsScreen } from "./features/auth/components/AccountSettingsScreen.tsx";
import { createSupabaseAuthService } from "./features/auth/services/auth-service.ts";
import { createAuthStore } from "./features/auth/store/use-auth-store.ts";
import {
  LocalRepository,
  type SqliteExecutor,
} from "./features/sync/db/local-repository.ts";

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

const localRepo = new LocalRepository(createSqliteExecutor());
const authService = createSupabaseAuthService();
export const useAuthStore = createAuthStore({
  authService,
  localRepo,
});

export default function App() {
  const [showSettings, setShowSettings] = useState(false);
  const status = useAuthStore((s) => s.status);
  const expiredGroupNotice = useAuthStore((s) => s.expiredGroupNotice);
  const dismissExpiredGroupNotice = useAuthStore((s) => s.dismissExpiredGroupNotice);

  // Never block initial P-01 render: run bootstrap & connectivity sync in background.
  useEffect(() => {
    void useAuthStore.getState().bootstrap();

    const unsubscribe = NetInfo.addEventListener((state) => {
      const isOnline = Boolean(state.isConnected && state.isInternetReachable !== false);
      void useAuthStore.getState().handleConnectivityChange(isOnline);
    });

    return () => {
      unsubscribe();
    };
  }, []);

  if (showSettings) {
    return (
      <AccountSettingsScreen
        useAuthStore={useAuthStore}
        onBack={() => setShowSettings(false)}
      />
    );
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>PackRide</Text>
      <Text style={styles.subtitle}>Estado de identidad: {status}</Text>

      {expiredGroupNotice ? (
        <View style={styles.notice}>
          <Text style={styles.noticeText}>
            Tu sesión anónima anterior expiró, pero tus datos locales están intactos.
          </Text>
          <Pressable onPress={dismissExpiredGroupNotice}>
            <Text style={styles.noticeAction}>Entendido</Text>
          </Pressable>
        </View>
      ) : null}

      <Pressable
        style={styles.button}
        onPress={() => setShowSettings(true)}
        accessibilityRole="button"
      >
        <Text style={styles.buttonText}>Cuenta y ajustes</Text>
      </Pressable>

      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#ffffff",
    padding: 24,
  },
  title: {
    fontSize: 28,
    fontWeight: "700",
    color: "#111827",
  },
  subtitle: {
    marginTop: 8,
    fontSize: 16,
    color: "#4b5563",
  },
  notice: {
    marginTop: 16,
    padding: 12,
    borderRadius: 8,
    backgroundColor: "#fef3c7",
    alignItems: "center",
  },
  noticeText: {
    color: "#92400e",
    textAlign: "center",
  },
  noticeAction: {
    marginTop: 8,
    color: "#1d4ed8",
    fontWeight: "600",
  },
  button: {
    marginTop: 24,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 8,
    backgroundColor: "#111827",
  },
  buttonText: {
    color: "#ffffff",
    fontSize: 16,
    fontWeight: "600",
  },
});
