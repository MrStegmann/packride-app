import { useEffect, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import type { GroupDTO, GroupSettingsDTO, PoiCategory } from "@packride/shared-types";

const POI_CATEGORY_OPTIONS: { value: PoiCategory; label: string }[] = [
  { value: "fuel", label: "Gasolineras" },
  { value: "rest_area", label: "Descanso" },
  { value: "lodging", label: "Alojamiento" },
  { value: "restaurant", label: "Restaurantes" },
  { value: "tourism", label: "Turismo" },
];

export interface GroupSettingsSheetProps {
  visible: boolean;
  group: GroupDTO;
  isLeader: boolean;
  onSave: (patch: { settings: GroupSettingsDTO; budget_note: string | null }) => Promise<boolean>;
  onClose: () => void;
}

/**
 * Editable rules & optional informational budget_note sheet (FR-003, FR-011, FR-020).
 * Read-only for non-leaders or archived groups.
 */
export function GroupSettingsSheet({
  visible,
  group,
  isLeader,
  onSave,
  onClose,
}: GroupSettingsSheetProps) {
  const [stopFreq, setStopFreq] = useState(String(group.settings.stop_frequency_km));
  const [autoFuel, setAutoFuel] = useState(group.settings.auto_suggest_fuel_on_limit);
  const [snoozeKm, setSnoozeKm] = useState(String(group.settings.snooze_interval_km));
  const [snoozeMin, setSnoozeMin] = useState(String(group.settings.snooze_interval_min));
  const [maxSnoozes, setMaxSnoozes] = useState(String(group.settings.max_snoozes));
  const [lagKm, setLagKm] = useState(String(group.settings.lagging_threshold_km));
  const [lagMin, setLagMin] = useState(String(group.settings.lagging_threshold_min));
  const [offRouteKm, setOffRouteKm] = useState(String(group.settings.off_route_leader_alert_km));
  const [voteTimeout, setVoteTimeout] = useState(String(group.settings.vote_timeout_sec));
  const [defaultPoiCategories, setDefaultPoiCategories] = useState<PoiCategory[]>(
    group.settings.default_poi_categories,
  );
  const [budgetNote, setBudgetNote] = useState(group.budget_note ?? "");
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (visible) {
      setStopFreq(String(group.settings.stop_frequency_km));
      setAutoFuel(group.settings.auto_suggest_fuel_on_limit);
      setSnoozeKm(String(group.settings.snooze_interval_km));
      setSnoozeMin(String(group.settings.snooze_interval_min));
      setMaxSnoozes(String(group.settings.max_snoozes));
      setLagKm(String(group.settings.lagging_threshold_km));
      setLagMin(String(group.settings.lagging_threshold_min));
      setOffRouteKm(String(group.settings.off_route_leader_alert_km));
      setVoteTimeout(String(group.settings.vote_timeout_sec));
      setDefaultPoiCategories(group.settings.default_poi_categories);
      setBudgetNote(group.budget_note ?? "");
    }
  }, [visible, group]);

  const canEdit = isLeader && group.status !== "archived";

  const togglePoiCategory = (category: PoiCategory) => {
    if (!canEdit) {
      return;
    }
    setDefaultPoiCategories((prev) =>
      prev.includes(category) ? prev.filter((item) => item !== category) : [...prev, category],
    );
  };

  const handleSave = async () => {
    if (!canEdit || isSaving) {
      return;
    }
    setIsSaving(true);
    const nextSettings: GroupSettingsDTO = {
      ...group.settings,
      stop_frequency_km: Math.max(1, parseInt(stopFreq, 10) || 100),
      auto_suggest_fuel_on_limit: autoFuel,
      snooze_interval_km: Math.max(1, parseInt(snoozeKm, 10) || 15),
      snooze_interval_min: Math.max(1, parseInt(snoozeMin, 10) || 15),
      max_snoozes: Math.max(0, parseInt(maxSnoozes, 10) || 0),
      lagging_threshold_km: Math.max(0.1, parseFloat(lagKm) || 2),
      lagging_threshold_min: Math.max(0.1, parseFloat(lagMin) || 2),
      off_route_leader_alert_km: Math.max(0.1, parseFloat(offRouteKm) || 3),
      vote_timeout_sec: Math.max(1, parseInt(voteTimeout, 10) || 10),
      default_poi_categories: defaultPoiCategories,
    };
    const ok = await onSave({
      settings: nextSettings,
      budget_note: budgetNote.trim().length > 0 ? budgetNote.trim().slice(0, 60) : null,
    });
    setIsSaving(false);
    if (ok) {
      onClose();
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.title}>Reglas del grupo</Text>
            <Pressable onPress={onClose} accessibilityRole="button">
              <Text style={styles.closeText}>Cerrar</Text>
            </Pressable>
          </View>

          {!canEdit ? (
            <Text style={styles.readOnlyNote}>
              Solo el líder puede editar las reglas de un grupo activo.
            </Text>
          ) : null}

          <ScrollView style={styles.scroll}>
            <Text style={styles.label}>Presupuesto orientativo (opcional, máx. 60 caracteres)</Text>
            <TextInput
              style={styles.input}
              editable={canEdit}
              value={budgetNote}
              onChangeText={setBudgetNote}
              maxLength={60}
              placeholder="Ej. 50 €/día aprox."
            />

            <Text style={styles.label}>Frecuencia de paradas (km)</Text>
            <TextInput
              style={styles.input}
              editable={canEdit}
              keyboardType="numeric"
              value={stopFreq}
              onChangeText={setStopFreq}
            />

            <View style={styles.switchRow}>
              <Text style={styles.label}>Sugerir combustible automáticamente al límite</Text>
              <Switch disabled={!canEdit} value={autoFuel} onValueChange={setAutoFuel} />
            </View>

            <Text style={styles.label}>Intervalo de aplazamiento (km)</Text>
            <TextInput
              style={styles.input}
              editable={canEdit}
              keyboardType="numeric"
              value={snoozeKm}
              onChangeText={setSnoozeKm}
            />

            <Text style={styles.label}>Intervalo de aplazamiento (min)</Text>
            <TextInput
              style={styles.input}
              editable={canEdit}
              keyboardType="numeric"
              value={snoozeMin}
              onChangeText={setSnoozeMin}
            />

            <Text style={styles.label}>Máximo de aplazamientos</Text>
            <TextInput
              style={styles.input}
              editable={canEdit}
              keyboardType="numeric"
              value={maxSnoozes}
              onChangeText={setMaxSnoozes}
            />

            <Text style={styles.label}>Umbral de rezago (km)</Text>
            <TextInput
              style={styles.input}
              editable={canEdit}
              keyboardType="numeric"
              value={lagKm}
              onChangeText={setLagKm}
            />

            <Text style={styles.label}>Umbral de rezago (min)</Text>
            <TextInput
              style={styles.input}
              editable={canEdit}
              keyboardType="numeric"
              value={lagMin}
              onChangeText={setLagMin}
            />

            <Text style={styles.label}>Alerta de desvío al líder (km)</Text>
            <TextInput
              style={styles.input}
              editable={canEdit}
              keyboardType="numeric"
              value={offRouteKm}
              onChangeText={setOffRouteKm}
            />

            <Text style={styles.label}>Tiempo límite de votación (s)</Text>
            <TextInput
              style={styles.input}
              editable={canEdit}
              keyboardType="numeric"
              value={voteTimeout}
              onChangeText={setVoteTimeout}
            />

            <Text style={styles.label}>Categorías de parada predeterminadas</Text>
            <View style={styles.chipGroup}>
              {POI_CATEGORY_OPTIONS.map((option) => {
                const selected = defaultPoiCategories.includes(option.value);
                return (
                  <Pressable
                    key={option.value}
                    style={[
                      styles.chip,
                      selected && styles.chipSelected,
                      !canEdit && styles.disabled,
                    ]}
                    disabled={!canEdit}
                    onPress={() => togglePoiCategory(option.value)}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                  >
                    <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>

          {canEdit ? (
            <Pressable
              style={[styles.saveButton, isSaving && styles.disabled]}
              disabled={isSaving}
              onPress={() => void handleSave()}
              accessibilityRole="button"
            >
              <Text style={styles.saveText}>{isSaving ? "Guardando..." : "Guardar reglas"}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "flex-end",
  },
  card: {
    backgroundColor: "#ffffff",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    paddingBottom: 32,
    maxHeight: "88%",
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  title: {
    fontSize: 20,
    fontWeight: "700",
    color: "#111827",
  },
  closeText: {
    color: "#1d4ed8",
    fontWeight: "600",
    fontSize: 15,
  },
  readOnlyNote: {
    fontSize: 13,
    color: "#6b7280",
    marginBottom: 10,
  },
  scroll: {
    marginBottom: 16,
  },
  label: {
    fontSize: 13,
    fontWeight: "600",
    color: "#374151",
    marginTop: 10,
    marginBottom: 4,
  },
  input: {
    borderWidth: 1,
    borderColor: "#d1d5db",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 15,
    color: "#111827",
  },
  switchRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 10,
  },
  saveButton: {
    backgroundColor: "#111827",
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
  },
  saveText: {
    color: "#ffffff",
    fontWeight: "600",
    fontSize: 15,
  },
  disabled: {
    opacity: 0.5,
  },
  chipGroup: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 4,
  },
  chip: {
    borderWidth: 1,
    borderColor: "#d1d5db",
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: "#f9fafb",
  },
  chipSelected: {
    borderColor: "#111827",
    backgroundColor: "#111827",
  },
  chipText: {
    fontSize: 13,
    fontWeight: "500",
    color: "#374151",
  },
  chipTextSelected: {
    color: "#ffffff",
  },
});
