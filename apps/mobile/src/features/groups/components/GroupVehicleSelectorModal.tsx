import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { VehicleProfileDTO } from "@packride/shared-types";

const FUEL_LABELS: Record<string, string> = {
  gasolina_95: "Gasolina 95",
  gasolina_98: "Gasolina 98",
  diesel: "Diésel",
};

export interface GroupVehicleSelectorModalProps {
  visible: boolean;
  vehicles: VehicleProfileDTO[];
  currentVehicleId: string | null;
  isFirstEntry: boolean;
  onSelectVehicle: (vehicle: VehicleProfileDTO) => void;
  onAddVehicle: () => void;
  onSkipOrClear: () => void;
  onClose: () => void;
}

export function GroupVehicleSelectorModal({
  visible,
  vehicles,
  currentVehicleId,
  isFirstEntry,
  onSelectVehicle,
  onAddVehicle,
  onSkipOrClear,
  onClose,
}: GroupVehicleSelectorModalProps) {
  const hasVehicles = vehicles.length > 0;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={isFirstEntry ? onSkipOrClear : onClose}
    >
      <View style={styles.overlay}>
        <View style={styles.card}>
          <Text style={styles.title}>
            {isFirstEntry
              ? "¿Qué vehículo usarás para este viaje?"
              : "Cambiar vehículo del grupo"}
          </Text>
          <Text style={styles.subtitle}>
            {hasVehicles
              ? "Selecciona uno de tus vehículos guardados, añade otro o continúa sin vehículo."
              : "No tienes vehículos guardados todavía. Puedes añadir uno ahora o continuar sin vehículo."}
          </Text>

          {hasVehicles ? (
            <ScrollView style={styles.listScroll} contentContainerStyle={styles.listContent}>
              {vehicles.map((vehicle) => {
                const isSelected =
                  !isFirstEntry && currentVehicleId === vehicle.id;
                const fuelLabel =
                  FUEL_LABELS[vehicle.fuel_type] ?? vehicle.fuel_type;
                return (
                  <View
                    key={vehicle.id}
                    style={[
                      styles.vehicleOption,
                      isSelected && styles.vehicleOptionSelected,
                    ]}
                  >
                    <View style={styles.optionRow}>
                      <View style={styles.optionInfo}>
                        <View style={styles.optionHeader}>
                          <Text
                            style={[
                              styles.vehicleName,
                              isSelected && styles.vehicleNameSelected,
                            ]}
                          >
                            {vehicle.model_name}
                          </Text>
                          {isSelected ? (
                            <Text style={styles.selectedBadge}>En uso</Text>
                          ) : null}
                        </View>
                        <Text style={styles.vehicleSpecs}>
                          {fuelLabel} · {vehicle.tank_capacity_l} L ·{" "}
                          {vehicle.avg_consumption_l_100km} L/100 km
                        </Text>
                      </View>
                      <Pressable
                        style={styles.useButton}
                        onPress={() => onSelectVehicle(vehicle)}
                        accessibilityRole="button"
                        accessibilityLabel={`Usar ${vehicle.model_name}`}
                        accessibilityState={{ selected: isSelected }}
                      >
                        <Text style={styles.useButtonText}>Usar</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </ScrollView>
          ) : null}

          <View style={styles.actions}>
            <Pressable
              style={styles.addNewButton}
              onPress={onAddVehicle}
              accessibilityRole="button"
            >
              <Text style={styles.addNewButtonText}>Añadir nuevo vehículo</Text>
            </Pressable>

            <Pressable
              style={styles.secondaryButton}
              onPress={onSkipOrClear}
              accessibilityRole="button"
            >
              <Text style={styles.secondaryButtonText}>No añadir vehículo</Text>
            </Pressable>

            {!isFirstEntry ? (
              <Pressable
                style={styles.closeButton}
                onPress={onClose}
                accessibilityRole="button"
              >
                <Text style={styles.closeButtonText}>Cerrar</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.5)",
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  card: {
    backgroundColor: "#ffffff",
    borderRadius: 16,
    padding: 20,
    maxHeight: "82%",
  },
  title: {
    fontSize: 18,
    fontWeight: "700",
    color: "#0f172a",
    marginBottom: 6,
  },
  subtitle: {
    fontSize: 14,
    lineHeight: 20,
    color: "#475569",
    marginBottom: 14,
  },
  listScroll: {
    maxHeight: 260,
    marginBottom: 14,
  },
  listContent: {
    gap: 8,
  },
  vehicleOption: {
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 10,
    padding: 12,
    backgroundColor: "#f8fafc",
  },
  vehicleOptionSelected: {
    borderColor: "#2563eb",
    backgroundColor: "#eff6ff",
  },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  optionInfo: {
    flex: 1,
  },
  optionHeader: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  vehicleName: {
    fontSize: 15,
    fontWeight: "700",
    color: "#0f172a",
    flexShrink: 1,
  },
  vehicleNameSelected: {
    color: "#1e40af",
  },
  selectedBadge: {
    fontSize: 11,
    fontWeight: "700",
    color: "#1d4ed8",
    backgroundColor: "#dbeafe",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  vehicleSpecs: {
    marginTop: 3,
    fontSize: 12,
    color: "#475569",
  },
  useButton: {
    backgroundColor: "#2563eb",
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  useButtonText: {
    color: "#ffffff",
    fontSize: 13,
    fontWeight: "700",
  },
  actions: {
    gap: 8,
  },
  addNewButton: {
    borderWidth: 1,
    borderColor: "#2563eb",
    backgroundColor: "#eff6ff",
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: "center",
  },
  addNewButtonText: {
    color: "#1d4ed8",
    fontSize: 15,
    fontWeight: "700",
  },
  secondaryButton: {
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
    backgroundColor: "#f8fafc",
  },
  secondaryButtonText: {
    color: "#334155",
    fontSize: 14,
    fontWeight: "600",
  },
  closeButton: {
    paddingVertical: 8,
    alignItems: "center",
  },
  closeButtonText: {
    color: "#2563eb",
    fontSize: 14,
    fontWeight: "600",
  },
});
