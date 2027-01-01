import {
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import type { SnoozeIntervalMin, Top3Layout } from "@packride/shared-types";
import type { StoreApi, UseBoundStore } from "zustand";
import { canAccessProfileSettings } from "../services/vehicle-service.ts";
import type { VehicleStoreState } from "../store/use-vehicle-store.ts";

const OPACITY_PRESETS = [25, 50, 75, 100] as const;
const SNOOZE_PRESETS: readonly SnoozeIntervalMin[] = [5, 10, 15];

export interface PreferencesSettingsScreenProps {
  useVehicleStore: UseBoundStore<StoreApi<VehicleStoreState>>;
  isDriving: boolean;
  isCopilot: boolean;
  onBack: () => void;
}

export function PreferencesSettingsScreen({
  useVehicleStore,
  isDriving,
  isCopilot,
  onBack,
}: PreferencesSettingsScreenProps) {
  const preferences = useVehicleStore((s) => s.preferences);
  const updatePreferences = useVehicleStore((s) => s.updatePreferences);

  const canEdit = canAccessProfileSettings({ isDriving, isCopilot });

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
          <Text style={styles.headerTitle}>Preferencias</Text>
          <View style={styles.headerSpacer} />
        </View>
        <View style={styles.lockCard} accessibilityRole="alert">
          <Text style={styles.lockTitle}>Edición bloqueada en marcha</Text>
          <Text style={styles.lockBody}>
            Por seguridad vial, el conductor no puede modificar las preferencias
            mientras circula. Detente o cede la configuración al Copiloto.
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
        <Text style={styles.headerTitle}>Preferencias</Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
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
  label: {
    fontSize: 13,
    fontWeight: "600",
    color: "#334155",
    marginTop: 10,
    marginBottom: 6,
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
