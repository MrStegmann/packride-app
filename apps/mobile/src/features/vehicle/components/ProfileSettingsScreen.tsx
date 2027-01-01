import { useMemo, useState } from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  V1_UI_FUEL_TYPES,
  type CombustionFuelType,
  type SnoozeIntervalMin,
  type Top3Layout,
  type VehicleCatalogEntry,
} from "@packride/shared-types";
import {
  calculateInitialRangeKm,
  searchVehicleCatalog,
} from "@packride/vehicle-catalog";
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

const OPACITY_PRESETS = [25, 50, 75, 100] as const;
const SNOOZE_PRESETS: readonly SnoozeIntervalMin[] = [5, 10, 15];
const INITIAL_CATALOG_PREVIEW_COUNT = 6;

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
}

export function ProfileSettingsScreen({
  useVehicleStore,
  ownerId,
  isRegistered,
  isDriving,
  isCopilot,
  onBack,
}: ProfileSettingsScreenProps) {
  const activeVehicle = useVehicleStore((s) => s.activeVehicle);
  const preferences = useVehicleStore((s) => s.preferences);
  const isLoading = useVehicleStore((s) => s.isLoading);
  const lastError = useVehicleStore((s) => s.lastError);
  const saveVehicle = useVehicleStore((s) => s.saveVehicle);
  const deleteActiveVehicle = useVehicleStore((s) => s.deleteActiveVehicle);
  const updatePreferences = useVehicleStore((s) => s.updatePreferences);

  const canEdit = canAccessProfileSettings({ isDriving, isCopilot });

  const [catalogQuery, setCatalogQuery] = useState("");
  const [showAllCatalog, setShowAllCatalog] = useState(false);
  const [selectedCatalogEntry, setSelectedCatalogEntry] =
    useState<VehicleCatalogEntry | null>(null);

  const [modelName, setModelName] = useState(activeVehicle?.model_name ?? "");
  const [fuelType, setFuelType] = useState<CombustionFuelType>(() => {
    const current = activeVehicle?.fuel_type;
    if (
      current === "gasolina_95" ||
      current === "gasolina_98" ||
      current === "diesel"
    ) {
      return current;
    }
    return "gasolina_95";
  });
  const [tankCapacityText, setTankCapacityText] = useState(
    activeVehicle ? String(activeVehicle.tank_capacity_l) : "",
  );
  const [consumptionText, setConsumptionText] = useState(
    activeVehicle ? String(activeVehicle.avg_consumption_l_100km) : "",
  );
  const [initialFuelPctText, setInitialFuelPctText] = useState(
    activeVehicle ? String(activeVehicle.initial_fuel_pct) : "100",
  );
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<VehicleField, string>>
  >({});
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);

  const filteredCatalog = useMemo(
    () => searchVehicleCatalog(catalogQuery),
    [catalogQuery],
  );
  const visibleCatalog = showAllCatalog
    ? filteredCatalog
    : filteredCatalog.slice(0, INITIAL_CATALOG_PREVIEW_COUNT);
  const hasMoreCatalogEntries =
    filteredCatalog.length > INITIAL_CATALOG_PREVIEW_COUNT;

  const handleSelectCatalog = (entry: VehicleCatalogEntry) => {
    setSelectedCatalogEntry(entry);
    setModelName(entry.model_name);
    setFuelType(entry.fuel_type);
    setTankCapacityText(String(entry.tank_capacity_l));
    setConsumptionText(String(entry.avg_consumption_l_100km));
    setFieldErrors({});
    setSaveSuccessMsg(null);
  };

  const handleSave = async () => {
    setSaveSuccessMsg(null);
    const tank = parseNumericInput(tankCapacityText);
    const consumption = parseNumericInput(consumptionText);
    const initialFuelPct = parseNumericInput(initialFuelPctText);

    const result = await saveVehicle(
      {
        model_name: modelName,
        fuel_type: fuelType,
        tank_capacity_l: tank,
        avg_consumption_l_100km: consumption,
        initial_fuel_pct: initialFuelPct,
      },
      {
        ownerId,
        isRegistered,
        selectedCatalogEntry,
      },
    );

    if (result.ok) {
      setFieldErrors({});
      const estRange = calculateInitialRangeKm(result.vehicle);
      setSaveSuccessMsg(
        `Guardado (${result.vehicle.source === "catalog" ? "Catálogo" : "Manual"}) · Autonomía inicial: ${estRange} km`,
      );
    } else {
      setFieldErrors(result.fieldErrors);
    }
  };

  const handleConfirmDelete = () => {
    Alert.alert(
      "Eliminar vehículo",
      "¿Eliminar la configuración del vehículo activo? Pasarás a estado «No configurado».",
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Eliminar vehículo",
          style: "destructive",
          onPress: () => {
            void deleteActiveVehicle({ ownerId, isRegistered }).then(() => {
              setSelectedCatalogEntry(null);
              setModelName("");
              setTankCapacityText("");
              setConsumptionText("");
              setInitialFuelPctText("100");
              setFieldErrors({});
              setSaveSuccessMsg("Vehículo eliminado (No configurado).");
            });
          },
        },
      ],
    );
  };

  if (!canEdit) {
    return (
      <View style={styles.container}>
        <View style={styles.header}>
          <Pressable onPress={onBack} accessibilityRole="button">
            <Text style={styles.backText}>← Volver</Text>
          </Pressable>
          <Text style={styles.headerTitle}>Perfil y Configuración</Text>
          <View style={styles.headerSpacer} />
        </View>
        <View style={styles.lockCard} accessibilityRole="alert">
          <Text style={styles.lockTitle}>Edición bloqueada en marcha</Text>
          <Text style={styles.lockBody}>
            Por seguridad vial, el conductor no puede modificar el perfil del
            vehículo ni las preferencias mientras circula. Detente o cede la
            configuración al Copiloto.
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Pressable onPress={onBack} accessibilityRole="button">
          <Text style={styles.backText}>← Volver</Text>
        </Pressable>
        <Text style={styles.headerTitle}>Perfil y Configuración</Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Status badge */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Vehículo activo</Text>
          {activeVehicle ? (
            <View style={styles.statusRow}>
              <Text style={styles.statusValue}>{activeVehicle.model_name}</Text>
              <Text style={styles.statusMeta}>
                {FUEL_LABELS[
                  (activeVehicle.fuel_type === "gasolina_98" ||
                  activeVehicle.fuel_type === "diesel"
                    ? activeVehicle.fuel_type
                    : "gasolina_95")
                ]}{" "}
                · {activeVehicle.tank_capacity_l} L ·{" "}
                {activeVehicle.avg_consumption_l_100km} L/100 km ·{" "}
                {activeVehicle.source === "catalog" ? "Catálogo" : "Manual"}
              </Text>
            </View>
          ) : (
            <Text style={styles.unconfiguredText}>No configurado</Text>
          )}
          <Text style={styles.syncHint}>
            {isRegistered
              ? "Respaldo en la nube activado para tu cuenta registrada."
              : "Modo local offline: los datos se guardan solo en este dispositivo."}
          </Text>
        </View>

        {/* Offline Catalog Picker */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Catálogo offline (combustión)</Text>
          <TextInput
            style={styles.input}
            placeholder="Buscar marca, modelo o tipo..."
            value={catalogQuery}
            onChangeText={setCatalogQuery}
            accessibilityLabel="Buscar en catálogo de motos"
          />
          <Text style={styles.catalogCountText}>
            {filteredCatalog.length}{" "}
            {filteredCatalog.length === 1 ? "modelo" : "modelos"}
          </Text>
          <View style={styles.catalogList}>
            {visibleCatalog.map((entry) => {
              const isSelected = selectedCatalogEntry?.id === entry.id;
              return (
                <Pressable
                  key={entry.id}
                  style={[
                    styles.catalogItem,
                    isSelected && styles.catalogItemSelected,
                  ]}
                  onPress={() => handleSelectCatalog(entry)}
                  accessibilityRole="button"
                >
                  <Text style={styles.catalogItemTitle}>{entry.model_name}</Text>
                  <Text style={styles.catalogItemMeta}>
                    {entry.tank_capacity_l} L · {entry.avg_consumption_l_100km}{" "}
                    L/100 km · {FUEL_LABELS[entry.fuel_type]}
                  </Text>
                </Pressable>
              );
            })}
            {hasMoreCatalogEntries ? (
              <Pressable
                style={styles.catalogToggleButton}
                onPress={() => setShowAllCatalog((prev) => !prev)}
                accessibilityRole="button"
              >
                <Text style={styles.catalogToggleText}>
                  {showAllCatalog
                    ? "Mostrar menos"
                    : `Ver los ${filteredCatalog.length} modelos`}
                </Text>
              </Pressable>
            ) : null}
            {filteredCatalog.length === 0 ? (
              <Text style={styles.emptyCatalogText}>
                Sin coincidencias en el catálogo. Puedes introducir los datos
                manualmente abajo.
              </Text>
            ) : null}
          </View>
        </View>

        {/* Editable Form */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Datos técnicos</Text>

          <Text style={styles.label}>Modelo</Text>
          <TextInput
            style={styles.input}
            value={modelName}
            onChangeText={(text) => {
              setModelName(text);
              setSaveSuccessMsg(null);
            }}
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
                onPress={() => {
                  setFuelType(ft);
                  setSaveSuccessMsg(null);
                }}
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
            onChangeText={(text) => {
              setTankCapacityText(text);
              setSaveSuccessMsg(null);
            }}
            keyboardType="decimal-pad"
            placeholder="Ej. 14"
          />
          {fieldErrors.tank_capacity_l ? (
            <Text style={styles.errorText}>{fieldErrors.tank_capacity_l}</Text>
          ) : null}

          <Text style={styles.label}>Consumo medio (L/100 km)</Text>
          <TextInput
            style={styles.input}
            value={consumptionText}
            onChangeText={(text) => {
              setConsumptionText(text);
              setSaveSuccessMsg(null);
            }}
            keyboardType="decimal-pad"
            placeholder="Ej. 4.2"
          />
          {fieldErrors.avg_consumption_l_100km ? (
            <Text style={styles.errorText}>
              {fieldErrors.avg_consumption_l_100km}
            </Text>
          ) : null}

          <Text style={styles.label}>Nivel inicial del depósito (%)</Text>
          <TextInput
            style={styles.input}
            value={initialFuelPctText}
            onChangeText={(text) => {
              setInitialFuelPctText(text);
              setSaveSuccessMsg(null);
            }}
            keyboardType="decimal-pad"
            placeholder="0 - 100"
          />
          {fieldErrors.initial_fuel_pct ? (
            <Text style={styles.errorText}>{fieldErrors.initial_fuel_pct}</Text>
          ) : null}

          {saveSuccessMsg ? (
            <Text style={styles.successText}>{saveSuccessMsg}</Text>
          ) : null}
          {lastError ? (
            <Text style={styles.errorText}>{lastError}</Text>
          ) : null}

          <Pressable
            style={[styles.primaryButton, isLoading && styles.disabledButton]}
            onPress={() => void handleSave()}
            disabled={isLoading}
            accessibilityRole="button"
          >
            <Text style={styles.primaryButtonText}>Guardar vehículo</Text>
          </Pressable>

          {activeVehicle ? (
            <Pressable
              style={styles.deleteButton}
              onPress={handleConfirmDelete}
              disabled={isLoading}
              accessibilityRole="button"
            >
              <Text style={styles.deleteButtonText}>Eliminar vehículo</Text>
            </Pressable>
          ) : null}
        </View>

        {/* Personal Preferences (MMKV) */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Preferencias personales</Text>

          <Text style={styles.label}>
            Opacidad de compañeros en mapa: {preferences.peer_map_opacity_pct}%
          </Text>
          <View style={styles.segmentRow}>
            {OPACITY_PRESETS.map((pct) => (
              <Pressable
                key={pct}
                style={[
                  styles.segmentButton,
                  preferences.peer_map_opacity_pct === pct &&
                    styles.segmentButtonActive,
                ]}
                onPress={() =>
                  updatePreferences({ peer_map_opacity_pct: pct })
                }
                accessibilityRole="button"
              >
                <Text
                  style={[
                    styles.segmentButtonText,
                    preferences.peer_map_opacity_pct === pct &&
                      styles.segmentButtonTextActive,
                  ]}
                >
                  {pct}%
                </Text>
              </Pressable>
            ))}
          </View>

          <Text style={styles.label}>Diseño de panel Top 3</Text>
          <View style={styles.segmentRow}>
            {(["separated", "unified"] as const satisfies readonly Top3Layout[]).map(
              (layout) => (
                <Pressable
                  key={layout}
                  style={[
                    styles.segmentButton,
                    preferences.top3_layout === layout &&
                      styles.segmentButtonActive,
                  ]}
                  onPress={() => updatePreferences({ top3_layout: layout })}
                  accessibilityRole="button"
                >
                  <Text
                    style={[
                      styles.segmentButtonText,
                      preferences.top3_layout === layout &&
                        styles.segmentButtonTextActive,
                    ]}
                  >
                    {layout === "separated" ? "Separado" : "Unificado"}
                  </Text>
                </Pressable>
              ),
            )}
          </View>

          <Text style={styles.label}>Intervalo de posponer alerta (min)</Text>
          <View style={styles.segmentRow}>
            {SNOOZE_PRESETS.map((min) => (
              <Pressable
                key={min}
                style={[
                  styles.segmentButton,
                  preferences.snooze_interval_min === min &&
                    styles.segmentButtonActive,
                ]}
                onPress={() =>
                  updatePreferences({ snooze_interval_min: min })
                }
                accessibilityRole="button"
              >
                <Text
                  style={[
                    styles.segmentButtonText,
                    preferences.snooze_interval_min === min &&
                      styles.segmentButtonTextActive,
                  ]}
                >
                  {min} min
                </Text>
              </Pressable>
            ))}
          </View>

          <View style={styles.switchRow}>
            <Text style={styles.switchLabel}>Comandos de voz</Text>
            <Switch
              value={preferences.voice_enabled}
              onValueChange={(value) => {
                updatePreferences({ voice_enabled: value });
              }}
            />
          </View>

          <View style={styles.switchRow}>
            <Text style={styles.switchLabel}>Feedback por voz (TTS)</Text>
            <Switch
              value={preferences.tts_feedback}
              onValueChange={(value) => {
                updatePreferences({ tts_feedback: value });
              }}
            />
          </View>
        </View>
      </ScrollView>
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
    paddingVertical: 14,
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
  sectionTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#0f172a",
    marginBottom: 10,
  },
  statusRow: {
    gap: 4,
  },
  statusValue: {
    fontSize: 16,
    fontWeight: "600",
    color: "#0f172a",
  },
  statusMeta: {
    fontSize: 13,
    color: "#475569",
  },
  unconfiguredText: {
    fontSize: 15,
    fontWeight: "600",
    color: "#64748b",
  },
  syncHint: {
    marginTop: 8,
    fontSize: 12,
    color: "#64748b",
  },
  label: {
    fontSize: 13,
    fontWeight: "600",
    color: "#334155",
    marginTop: 10,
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
  catalogList: {
    marginTop: 8,
    gap: 8,
  },
  catalogCountText: {
    marginTop: 8,
    fontSize: 12,
    fontWeight: "600",
    color: "#64748b",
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
  catalogItem: {
    padding: 10,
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
    color: "#475569",
    marginTop: 2,
  },
  emptyCatalogText: {
    fontSize: 13,
    color: "#64748b",
    fontStyle: "italic",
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
  successText: {
    marginTop: 10,
    fontSize: 13,
    fontWeight: "600",
    color: "#15803d",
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
  deleteButton: {
    marginTop: 10,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#dc2626",
  },
  deleteButtonText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#dc2626",
  },
  switchRow: {
    marginTop: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  switchLabel: {
    fontSize: 15,
    color: "#0f172a",
  },
});
