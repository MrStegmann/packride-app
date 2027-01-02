import { useMemo, useState } from "react";
import {
  Alert,
  FlatList,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  V1_UI_FUEL_TYPES,
  type CombustionFuelType,
  type VehicleCatalogCategory,
  type VehicleCatalogEntry,
  type VehicleProfileDTO,
} from "@packride/shared-types";
import { searchVehicleCatalog } from "@packride/vehicle-catalog";
import type { StoreApi, UseBoundStore } from "zustand";
import {
  canAccessProfileSettings,
  type VehicleField,
} from "../services/vehicle-service.ts";
import type { VehicleStoreState } from "../store/use-vehicle-store.ts";

const FUEL_LABELS: Record<CombustionFuelType, string> = {
  gasolina_95: "Gasolina 95",
  gasolina_98: "Gasolina 98",
  diesel: "Diésel",
};

const CATEGORY_LABELS: Record<VehicleCatalogCategory, string> = {
  naked: "Naked",
  trail: "Trail",
  touring: "Touring",
  scooter: "Scooter",
  sport: "Sport",
};

const INITIAL_CATALOG_PREVIEW_COUNT = 6;

function normalizeFuelType(raw: string): CombustionFuelType {
  if (raw === "gasolina_98" || raw === "diesel") {
    return raw;
  }
  return "gasolina_95";
}

function parseNumericInput(raw: string): number {
  const normalized = raw.trim().replace(",", ".");
  if (normalized === "") {
    return Number.NaN;
  }
  return Number(normalized);
}

export interface ProfileSettingsScreenProps {
  useVehicleStore: UseBoundStore<StoreApi<VehicleStoreState>>;
  ownerId: string | null;
  isRegistered: boolean;
  isDriving: boolean;
  isCopilot: boolean;
  onBack: () => void;
  onVehicleAdded?: (vehicle: VehicleProfileDTO) => void;
}

export function ProfileSettingsScreen({
  useVehicleStore,
  ownerId,
  isRegistered,
  isDriving,
  isCopilot,
  onBack,
  onVehicleAdded,
}: ProfileSettingsScreenProps) {
  const vehicles = useVehicleStore((s) => s.vehicles);
  const isLoading = useVehicleStore((s) => s.isLoading);
  const lastError = useVehicleStore((s) => s.lastError);
  const addVehicle = useVehicleStore((s) => s.addVehicle);
  const updateVehicle = useVehicleStore((s) => s.updateVehicle);
  const deleteVehicle = useVehicleStore((s) => s.deleteVehicle);

  const canEdit = canAccessProfileSettings({ isDriving, isCopilot });

  // Section 2: Catalog picker state
  const [catalogQuery, setCatalogQuery] = useState("");
  const [showAllCatalog, setShowAllCatalog] = useState(false);
  const [selectedCatalogEntry, setSelectedCatalogEntry] =
    useState<VehicleCatalogEntry | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  // Section 3 / Edit modal state (no tank fuel level field)
  const [formModalVisible, setFormModalVisible] = useState(false);
  const [editingVehicleId, setEditingVehicleId] = useState<string | null>(null);
  const [modelName, setModelName] = useState("");
  const [fuelType, setFuelType] = useState<CombustionFuelType>("gasolina_95");
  const [tankCapacityText, setTankCapacityText] = useState("");
  const [consumptionText, setConsumptionText] = useState("");
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<VehicleField, string>>
  >({});

  const filteredCatalog = useMemo(
    () => searchVehicleCatalog(catalogQuery),
    [catalogQuery],
  );
  const visibleCatalog = useMemo(
    () => filteredCatalog.slice(0, INITIAL_CATALOG_PREVIEW_COUNT),
    [filteredCatalog],
  );
  const hasMoreCatalogEntries =
    filteredCatalog.length > INITIAL_CATALOG_PREVIEW_COUNT;

  const openManualCreateForm = () => {
    setEditingVehicleId(null);
    setModelName("");
    setFuelType("gasolina_95");
    setTankCapacityText("");
    setConsumptionText("");
    setFieldErrors({});
    setFeedbackMsg(null);
    setFormModalVisible(true);
  };

  const openEditForm = (vehicle: VehicleProfileDTO) => {
    setEditingVehicleId(vehicle.id);
    setModelName(vehicle.model_name);
    setFuelType(normalizeFuelType(vehicle.fuel_type));
    setTankCapacityText(String(vehicle.tank_capacity_l));
    setConsumptionText(String(vehicle.avg_consumption_l_100km));
    setFieldErrors({});
    setFeedbackMsg(null);
    setFormModalVisible(true);
  };

  const closeFormModal = () => {
    setFormModalVisible(false);
    setEditingVehicleId(null);
    setFieldErrors({});
  };

  const handleAddFromCatalog = async () => {
    if (!selectedCatalogEntry) {
      return;
    }
    setFeedbackMsg(null);
    const result = await addVehicle(
      {
        model_name: selectedCatalogEntry.model_name,
        fuel_type: selectedCatalogEntry.fuel_type,
        tank_capacity_l: selectedCatalogEntry.tank_capacity_l,
        avg_consumption_l_100km: selectedCatalogEntry.avg_consumption_l_100km,
      },
      {
        ownerId,
        isRegistered,
        selectedCatalogEntry,
      },
    );

    if (result.ok) {
      setFeedbackMsg(
        `Añadido «${result.vehicle.model_name}» desde el catálogo.`,
      );
      setSelectedCatalogEntry(null);
      setShowAllCatalog(false);
      onVehicleAdded?.(result.vehicle);
    }
  };

  const handleSaveForm = async () => {
    setFeedbackMsg(null);
    const draft = {
      model_name: modelName,
      fuel_type: fuelType,
      tank_capacity_l: parseNumericInput(tankCapacityText),
      avg_consumption_l_100km: parseNumericInput(consumptionText),
    };

    const result = editingVehicleId
      ? await updateVehicle(editingVehicleId, draft, {
          ownerId,
          isRegistered,
          selectedCatalogEntry: null,
        })
      : await addVehicle(draft, {
          ownerId,
          isRegistered,
          selectedCatalogEntry: null,
        });

    if (result.ok) {
      setFieldErrors({});
      setFormModalVisible(false);
      setEditingVehicleId(null);
      setFeedbackMsg(
        editingVehicleId
          ? `Vehículo «${result.vehicle.model_name}» actualizado.`
          : `Vehículo «${result.vehicle.model_name}» añadido manualmente.`,
      );
      if (!editingVehicleId) {
        onVehicleAdded?.(result.vehicle);
      }
    } else {
      setFieldErrors(result.fieldErrors);
    }
  };

  const handleConfirmDelete = (vehicle: VehicleProfileDTO) => {
    Alert.alert(
      "Eliminar vehículo",
      `¿Eliminar «${vehicle.model_name}» de tus vehículos guardados?`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Eliminar",
          style: "destructive",
          onPress: () => {
            void deleteVehicle(vehicle.id, { ownerId, isRegistered }).then(
              () => {
                setFeedbackMsg(`Vehículo «${vehicle.model_name}» eliminado.`);
              },
            );
          },
        },
      ],
    );
  };

  const renderCatalogItem = (entry: VehicleCatalogEntry) => {
    const isSelected = selectedCatalogEntry?.id === entry.id;
    return (
      <Pressable
        key={entry.id}
        style={[
          styles.catalogItem,
          isSelected && styles.catalogItemSelected,
        ]}
        onPress={() => {
          setSelectedCatalogEntry(isSelected ? null : entry);
          setFeedbackMsg(null);
        }}
        accessibilityRole="button"
        accessibilityState={{ selected: isSelected }}
      >
        <Text style={styles.catalogItemTitle}>
          {entry.model_name}
        </Text>
        <Text style={styles.catalogItemMeta}>
          {entry.brand} · {CATEGORY_LABELS[entry.category]}
        </Text>

        {isSelected ? (
          <View style={styles.catalogDetailBox}>
            <Text style={styles.catalogDetailTitle}>
              Información técnica
            </Text>
            <Text style={styles.specText}>
              Combustible: {FUEL_LABELS[entry.fuel_type]}
            </Text>
            <Text style={styles.specText}>
              Capacidad del depósito: {entry.tank_capacity_l} L
            </Text>
            <Text style={styles.specText}>
              Consumo medio: {entry.avg_consumption_l_100km} L/100 km
            </Text>
            <Pressable
              style={[
                styles.primaryButton,
                styles.catalogAddButton,
                isLoading && styles.disabledButton,
              ]}
              onPress={() => void handleAddFromCatalog()}
              disabled={isLoading}
              accessibilityRole="button"
            >
              <Text style={styles.primaryButtonText}>Añadir</Text>
            </Pressable>
          </View>
        ) : null}
      </Pressable>
    );
  };

  if (!canEdit) {
    return (
      <View style={styles.container}>
        <View style={styles.header}>
          <Pressable
            onPress={onBack}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Volver"
          >
            <Text style={styles.backText}>← Volver</Text>
          </Pressable>
          <Text style={styles.headerTitle}>Vehículos</Text>
          <View style={styles.headerSpacer} />
        </View>
        <View style={styles.lockCard} accessibilityRole="alert">
          <Text style={styles.lockTitle}>Edición bloqueada en marcha</Text>
          <Text style={styles.lockBody}>
            Por seguridad vial, el conductor no puede modificar el perfil del
            vehículo mientras circula. Detente o cede la configuración al
            Copiloto.
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Pressable
          onPress={onBack}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Volver"
        >
          <Text style={styles.backText}>← Volver</Text>
        </Pressable>
        <Text style={styles.headerTitle}>Vehículos</Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {feedbackMsg ? (
          <Text style={styles.successBanner}>{feedbackMsg}</Text>
        ) : null}
        {lastError ? (
          <Text style={styles.errorBanner}>{lastError}</Text>
        ) : null}

        {/* 1. Primera sección: Vehículos guardados (ficha técnica) */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>
            Vehículos guardados ({vehicles.length})
          </Text>

          {vehicles.length === 0 ? (
            <Text style={styles.emptyText}>
              No tienes vehículos guardados todavía. Añade uno desde el catálogo
              o manualmente.
            </Text>
          ) : (
            <View style={styles.savedList}>
              {vehicles.map((vehicle) => (
                <View key={vehicle.id} style={styles.savedItem}>
                  <View style={styles.savedHeader}>
                    <Text style={styles.savedTitle}>{vehicle.model_name}</Text>
                  </View>

                  <View style={styles.specsGrid}>
                    <Text style={styles.specText}>
                      Combustible: {FUEL_LABELS[normalizeFuelType(vehicle.fuel_type)]}
                    </Text>
                    <Text style={styles.specText}>
                      Depósito: {vehicle.tank_capacity_l} L
                    </Text>
                    <Text style={styles.specText}>
                      Consumo medio: {vehicle.avg_consumption_l_100km} L/100 km
                    </Text>
                    <Text style={styles.specText}>
                      Origen: {vehicle.source === "catalog" ? "Catálogo" : "Manual"}
                    </Text>
                  </View>

                  <View style={styles.savedActions}>
                    <Pressable
                      style={styles.actionButton}
                      onPress={() => openEditForm(vehicle)}
                      disabled={isLoading}
                      accessibilityRole="button"
                    >
                      <Text style={styles.actionButtonText}>Editar</Text>
                    </Pressable>
                    <Pressable
                      style={styles.deleteChipButton}
                      onPress={() => handleConfirmDelete(vehicle)}
                      disabled={isLoading}
                      accessibilityRole="button"
                    >
                      <Text style={styles.deleteChipText}>Eliminar</Text>
                    </Pressable>
                  </View>
                </View>
              ))}
            </View>
          )}

          <Text style={styles.syncHint}>
            {isRegistered
              ? "Respaldo en la nube activado para tu cuenta registrada."
              : "Modo local offline: los datos se guardan solo en este dispositivo."}
          </Text>
        </View>

        {/* 2. Segunda sección: Catálogo de vehículos predefinidos */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>
            Catálogo de vehículos predefinidos
          </Text>
          <TextInput
            style={styles.input}
            placeholder="Buscar marca, modelo o tipo..."
            value={catalogQuery}
            onChangeText={setCatalogQuery}
            accessibilityLabel="Buscar en catálogo de vehículos"
          />
          <Text style={styles.catalogCountText}>
            {filteredCatalog.length}{" "}
            {filteredCatalog.length === 1 ? "modelo" : "modelos"}
          </Text>

          <View style={styles.catalogList}>
            {visibleCatalog.map(renderCatalogItem)}

            {hasMoreCatalogEntries ? (
              <Pressable
                style={styles.catalogToggleButton}
                onPress={() => setShowAllCatalog(true)}
                accessibilityRole="button"
              >
                <Text style={styles.catalogToggleText}>
                  {`Ver los ${filteredCatalog.length} modelos`}
                </Text>
              </Pressable>
            ) : null}

            {filteredCatalog.length === 0 ? (
              <Text style={styles.emptyCatalogText}>
                Sin coincidencias en el catálogo.
              </Text>
            ) : null}
          </View>
        </View>

        {/* 3. Última sección: ¿No encuentras tu modelo? Añádelo manualmente */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>¿No encuentras tu modelo?</Text>
          <Text style={styles.manualHint}>
            Introduce los datos técnicos de tu vehículo manualmente para
            guardarlo en tu lista.
          </Text>
          <Pressable
            style={styles.primaryButton}
            onPress={openManualCreateForm}
            disabled={isLoading}
            accessibilityRole="button"
          >
            <Text style={styles.primaryButtonText}>Añádelo manualmente</Text>
          </Pressable>
        </View>
      </ScrollView>

      {/* Full Catalog Virtualized Modal */}
      {showAllCatalog ? (
        <Modal
          visible
          transparent
          animationType="slide"
          onRequestClose={() => setShowAllCatalog(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.modalCard}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>
                  Catálogo ({filteredCatalog.length})
                </Text>
                <Pressable
                  onPress={() => setShowAllCatalog(false)}
                  accessibilityRole="button"
                >
                  <Text style={styles.backText}>Cerrar</Text>
                </Pressable>
              </View>
              <TextInput
                style={styles.input}
                placeholder="Buscar marca, modelo o tipo..."
                value={catalogQuery}
                onChangeText={setCatalogQuery}
                accessibilityLabel="Buscar en catálogo completo de vehículos"
              />
              <FlatList
                data={filteredCatalog}
                keyExtractor={(item) => item.id}
                renderItem={({ item }) => renderCatalogItem(item)}
                initialNumToRender={12}
                windowSize={5}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.catalogList}
                ListEmptyComponent={
                  <Text style={styles.emptyCatalogText}>
                    Sin coincidencias en el catálogo.
                  </Text>
                }
              />
            </View>
          </View>
        </Modal>
      ) : null}

      {/* Manual Create / Edit Modal (sin nivel de depósito) */}
      <Modal
        visible={formModalVisible}
        transparent
        animationType="slide"
        onRequestClose={closeFormModal}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {editingVehicleId
                  ? "Editar ficha técnica"
                  : "Añadir vehículo manualmente"}
              </Text>
              <Pressable onPress={closeFormModal} accessibilityRole="button">
                <Text style={styles.backText}>Cancelar</Text>
              </Pressable>
            </View>

            <ScrollView keyboardShouldPersistTaps="handled">
              <Text style={styles.label}>Modelo</Text>
              <TextInput
                style={styles.input}
                value={modelName}
                onChangeText={setModelName}
                placeholder="Ej. Yamaha MT-07"
              />
              {fieldErrors.model_name ? (
                <Text style={styles.errorText}>{fieldErrors.model_name}</Text>
              ) : null}

              <Text style={styles.label}>Combustible (v1)</Text>
              <View style={styles.segmentRow}>
                {V1_UI_FUEL_TYPES.map((ft) => (
                  <Pressable
                    key={ft}
                    style={[
                      styles.segmentButton,
                      fuelType === ft && styles.segmentButtonActive,
                    ]}
                    onPress={() => setFuelType(ft)}
                    accessibilityRole="button"
                  >
                    <Text
                      style={[
                        styles.segmentButtonText,
                        fuelType === ft && styles.segmentButtonTextActive,
                      ]}
                    >
                      {FUEL_LABELS[ft]}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {fieldErrors.fuel_type ? (
                <Text style={styles.errorText}>{fieldErrors.fuel_type}</Text>
              ) : null}

              <Text style={styles.label}>Capacidad del depósito (L)</Text>
              <TextInput
                style={styles.input}
                value={tankCapacityText}
                onChangeText={setTankCapacityText}
                keyboardType="decimal-pad"
                placeholder="Ej. 14"
              />
              {fieldErrors.tank_capacity_l ? (
                <Text style={styles.errorText}>
                  {fieldErrors.tank_capacity_l}
                </Text>
              ) : null}

              <Text style={styles.label}>Consumo medio (L/100 km)</Text>
              <TextInput
                style={styles.input}
                value={consumptionText}
                onChangeText={setConsumptionText}
                keyboardType="decimal-pad"
                placeholder="Ej. 4.2"
              />
              {fieldErrors.avg_consumption_l_100km ? (
                <Text style={styles.errorText}>
                  {fieldErrors.avg_consumption_l_100km}
                </Text>
              ) : null}

              <Pressable
                style={[
                  styles.primaryButton,
                  isLoading && styles.disabledButton,
                ]}
                onPress={() => void handleSaveForm()}
                disabled={isLoading}
                accessibilityRole="button"
              >
                <Text style={styles.primaryButtonText}>
                  {editingVehicleId ? "Guardar cambios" : "Guardar vehículo"}
                </Text>
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#f8fafc",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop:
      Platform.OS === "android"
        ? Math.max(52, (StatusBar.currentHeight ?? 24) + 16)
        : 52,
    paddingBottom: 14,
    backgroundColor: "#ffffff",
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
  },
  backText: {
    fontSize: 15,
    fontWeight: "600",
    color: "#2563eb",
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: "#0f172a",
  },
  headerSpacer: {
    width: 60,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 40,
    gap: 16,
  },
  card: {
    backgroundColor: "#ffffff",
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: "#e2e8f0",
  },
  lockCard: {
    margin: 16,
    backgroundColor: "#fef3c7",
    borderRadius: 12,
    padding: 20,
    borderWidth: 1,
    borderColor: "#f59e0b",
  },
  lockTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#92400e",
    marginBottom: 8,
  },
  lockBody: {
    fontSize: 15,
    lineHeight: 22,
    color: "#78350f",
  },
  successBanner: {
    backgroundColor: "#dcfce7",
    color: "#166534",
    borderRadius: 10,
    padding: 12,
    fontSize: 13,
    fontWeight: "600",
  },
  errorBanner: {
    backgroundColor: "#fee2e2",
    color: "#991b1b",
    borderRadius: 10,
    padding: 12,
    fontSize: 13,
    fontWeight: "600",
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#0f172a",
    marginBottom: 10,
  },
  emptyText: {
    fontSize: 14,
    color: "#64748b",
    lineHeight: 20,
  },
  savedList: {
    gap: 10,
  },
  savedItem: {
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 10,
    padding: 12,
    backgroundColor: "#f8fafc",
  },
  savedHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  savedTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: "#0f172a",
    flex: 1,
  },
  specsGrid: {
    marginTop: 8,
    gap: 3,
  },
  specText: {
    fontSize: 13,
    color: "#334155",
  },
  savedActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 10,
  },
  actionButton: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#ffffff",
  },
  actionButtonText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#0f172a",
  },
  deleteChipButton: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#fca5a5",
    backgroundColor: "#fef2f2",
  },
  deleteChipText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#b91c1c",
  },
  syncHint: {
    marginTop: 10,
    fontSize: 12,
    color: "#64748b",
  },
  label: {
    fontSize: 13,
    fontWeight: "600",
    color: "#334155",
    marginTop: 12,
    marginBottom: 6,
  },
  input: {
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    backgroundColor: "#ffffff",
    color: "#0f172a",
  },
  catalogCountText: {
    marginTop: 8,
    fontSize: 12,
    fontWeight: "600",
    color: "#64748b",
  },
  catalogList: {
    marginTop: 8,
    gap: 8,
  },
  catalogItem: {
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    backgroundColor: "#f8fafc",
  },
  catalogItemSelected: {
    borderColor: "#2563eb",
    backgroundColor: "#eff6ff",
  },
  catalogItemTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: "#0f172a",
  },
  catalogItemMeta: {
    fontSize: 12,
    color: "#64748b",
    marginTop: 2,
  },
  catalogDetailBox: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "#bfdbfe",
    gap: 4,
  },
  catalogDetailTitle: {
    fontSize: 12,
    fontWeight: "700",
    color: "#1e40af",
    marginBottom: 2,
  },
  catalogAddButton: {
    marginTop: 10,
    paddingVertical: 10,
  },
  catalogToggleButton: {
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#f8fafc",
    alignItems: "center",
  },
  catalogToggleText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#2563eb",
  },
  emptyCatalogText: {
    fontSize: 13,
    color: "#64748b",
    fontStyle: "italic",
  },
  manualHint: {
    fontSize: 13,
    color: "#475569",
    lineHeight: 19,
  },
  segmentRow: {
    flexDirection: "row",
    gap: 8,
    flexWrap: "wrap",
  },
  segmentButton: {
    flex: 1,
    minWidth: 70,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    alignItems: "center",
    backgroundColor: "#ffffff",
  },
  segmentButtonActive: {
    borderColor: "#2563eb",
    backgroundColor: "#2563eb",
  },
  segmentButtonText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#334155",
  },
  segmentButtonTextActive: {
    color: "#ffffff",
  },
  errorText: {
    marginTop: 4,
    fontSize: 12,
    color: "#dc2626",
  },
  primaryButton: {
    marginTop: 14,
    backgroundColor: "#2563eb",
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: "center",
  },
  disabledButton: {
    opacity: 0.6,
  },
  primaryButtonText: {
    fontSize: 15,
    fontWeight: "700",
    color: "#ffffff",
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.45)",
    justifyContent: "flex-end",
  },
  modalCard: {
    backgroundColor: "#ffffff",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    paddingBottom: 32,
    maxHeight: "88%",
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: "#0f172a",
    flex: 1,
    marginRight: 8,
  },
});
