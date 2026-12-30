import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import type { ConflictChoice } from "../services/conflict-resolver.ts";
import type { ConflictSnapshot } from "../store/use-auth-store.ts";

export interface ConflictResolutionModalProps {
  visible: boolean;
  snapshot: ConflictSnapshot | null;
  onSelect: (choice: ConflictChoice) => void;
}

/**
 * Mandatory explicit conflict resolution modal shown on Log In when the device
 * already contains local data (CONST-ARCH-003). Dismissal via back button does
 * not mutate data — it maps safely to `cancel`.
 */
export function ConflictResolutionModal({
  visible,
  snapshot,
  onSelect,
}: ConflictResolutionModalProps) {
  const localVehicles = snapshot?.local.vehicles.length ?? 0;
  const remoteVehicles = snapshot?.remote.vehicles.length ?? 0;
  const localLogs = snapshot?.local.tripLogs.length ?? 0;
  const remoteLogs = snapshot?.remote.tripLogs.length ?? 0;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => onSelect("cancel")}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>Datos locales detectados</Text>
          <Text style={styles.description}>
            Este dispositivo tiene {localVehicles} vehículo(s) y {localLogs} bitácora(s).
            Tu cuenta en la nube tiene {remoteVehicles} vehículo(s) y {remoteLogs}{" "}
            bitácora(s). Elige cómo continuar:
          </Text>

          <Pressable
            style={[styles.button, styles.primary]}
            onPress={() => onSelect("restore_cloud")}
          >
            <Text style={styles.primaryText}>Restaurar nube</Text>
          </Pressable>

          <Pressable
            style={[styles.button, styles.secondary]}
            onPress={() => onSelect("merge")}
          >
            <Text style={styles.secondaryText}>Fusionar</Text>
          </Pressable>

          <Pressable
            style={[styles.button, styles.secondary]}
            onPress={() => onSelect("keep_local")}
          >
            <Text style={styles.secondaryText}>Mantener local</Text>
          </Pressable>

          <Pressable
            style={[styles.button, styles.cancel]}
            onPress={() => onSelect("cancel")}
          >
            <Text style={styles.cancelText}>Cancelar</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  card: {
    width: "100%",
    maxWidth: 400,
    backgroundColor: "#ffffff",
    borderRadius: 12,
    padding: 20,
    gap: 10,
  },
  title: {
    fontSize: 18,
    fontWeight: "700",
    color: "#111827",
  },
  description: {
    fontSize: 14,
    color: "#374151",
    marginBottom: 8,
  },
  button: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 8,
    alignItems: "center",
  },
  primary: {
    backgroundColor: "#111827",
  },
  primaryText: {
    color: "#ffffff",
    fontWeight: "600",
  },
  secondary: {
    backgroundColor: "#f3f4f6",
  },
  secondaryText: {
    color: "#111827",
    fontWeight: "600",
  },
  cancel: {
    backgroundColor: "transparent",
  },
  cancelText: {
    color: "#6b7280",
    fontWeight: "500",
  },
});
