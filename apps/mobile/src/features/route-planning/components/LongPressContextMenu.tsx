import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import type { RoutePoint } from "@packride/shared-types";

export interface LongPressContextMenuProps {
  visible: boolean;
  point: RoutePoint | null;
  canAddWaypoint?: boolean;
  onSetOrigin(point: RoutePoint): void;
  onSetDestination(point: RoutePoint): void;
  onAddWaypoint(point: RoutePoint): void;
  onClose(): void;
}

export function LongPressContextMenu({
  visible,
  point,
  canAddWaypoint = true,
  onSetOrigin,
  onSetDestination,
  onAddWaypoint,
  onClose,
}: LongPressContextMenuProps) {
  if (!visible || !point) {
    return null;
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <View style={styles.sheet}>
          <Text style={styles.title} numberOfLines={2}>
            {point.label}
          </Text>
          <Text style={styles.coords}>
            {point.lat.toFixed(5)}, {point.lng.toFixed(5)}
          </Text>

          <Pressable
            style={styles.actionBtn}
            accessibilityRole="button"
            onPress={() => {
              onSetOrigin(point);
              onClose();
            }}
          >
            <Text style={styles.actionText}>Fijar origen</Text>
          </Pressable>

          <Pressable
            style={styles.actionBtn}
            accessibilityRole="button"
            onPress={() => {
              onSetDestination(point);
              onClose();
            }}
          >
            <Text style={styles.actionText}>Fijar destino</Text>
          </Pressable>

          {canAddWaypoint ? (
            <Pressable
              style={styles.actionBtn}
              accessibilityRole="button"
              onPress={() => {
                onAddWaypoint(point);
                onClose();
              }}
            >
              <Text style={styles.actionText}>Añadir parada</Text>
            </Pressable>
          ) : null}

          <Pressable
            style={[styles.actionBtn, styles.cancelBtn]}
            accessibilityRole="button"
            onPress={onClose}
          >
            <Text style={styles.cancelText}>Cancelar</Text>
          </Pressable>
        </View>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.4)",
    justifyContent: "flex-end",
    padding: 16,
  },
  sheet: {
    backgroundColor: "#ffffff",
    borderRadius: 16,
    padding: 16,
    gap: 8,
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
    color: "#111827",
  },
  coords: {
    fontSize: 12,
    color: "#6b7280",
    marginBottom: 8,
  },
  actionBtn: {
    backgroundColor: "#f3f4f6",
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  actionText: {
    fontSize: 15,
    fontWeight: "600",
    color: "#111827",
    textAlign: "center",
  },
  cancelBtn: {
    backgroundColor: "transparent",
    marginTop: 4,
  },
  cancelText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#6b7280",
    textAlign: "center",
  },
});
