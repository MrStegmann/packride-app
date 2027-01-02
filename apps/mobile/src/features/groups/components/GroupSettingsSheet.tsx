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
import type { GroupDTO, GroupSettingsDTO } from "@packride/shared-types";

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
  const [maxSnoozes, setMaxSnoozes] = useState(String(group.settings.max_snoozes));
  const [lagKm, setLagKm] = useState(String(group.settings.lagging_threshold_km));
  const [offRouteKm, setOffRouteKm] = useState(String(group.settings.off_route_leader_alert_km));
  const [voteTimeout, setVoteTimeout] = useState(String(group.settings.vote_timeout_sec));
  const [budgetNote, setBudgetNote] = useState(group.budget_note ?? "");
  const [isSaving, setIsSaving] = useState(false);
  const [autoFuelHelpVisible, setAutoFuelHelpVisible] = useState(false);

  useEffect(() => {
    if (visible) {
      setStopFreq(String(group.settings.stop_frequency_km));
      setAutoFuel(group.settings.auto_suggest_fuel_on_limit);
      setSnoozeKm(String(group.settings.snooze_interval_km));
      setMaxSnoozes(String(group.settings.max_snoozes));
      setLagKm(String(group.settings.lagging_threshold_km));
      setOffRouteKm(String(group.settings.off_route_leader_alert_km));
      setVoteTimeout(String(group.settings.vote_timeout_sec));
      setBudgetNote(group.budget_note ?? "");
      setAutoFuelHelpVisible(false);
    }
  }, [visible, group]);

  const canEdit = isLeader && group.status !== "archived";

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
      max_snoozes: Math.max(0, parseInt(maxSnoozes, 10) || 0),
      lagging_threshold_km: Math.max(0.1, parseFloat(lagKm) || 2),
      off_route_leader_alert_km: Math.max(0.1, parseFloat(offRouteKm) || 3),
      vote_timeout_sec: Math.max(1, parseInt(voteTimeout, 10) || 10),
      default_poi_categories: ["fuel"],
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
            <Text style={styles.title}>Preferencias del grupo</Text>
            <Pressable onPress={onClose} accessibilityRole="button">
              <Text style={styles.closeText}>Cerrar</Text>
            </Pressable>
          </View>

          {!canEdit ? (
            <Text style={styles.readOnlyNote}>
              Solo el líder puede editar las preferencias de un grupo activo.
            </Text>
          ) : null}

          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
            <View style={styles.section}>
              <Text style={styles.sectionHeader}>General</Text>
              <View style={styles.sectionDivider} />

              <Text style={styles.label}>
                Presupuesto orientativo (opcional, máx. 60 caracteres)
              </Text>
              <TextInput
                style={styles.input}
                editable={canEdit}
                value={budgetNote}
                onChangeText={setBudgetNote}
                maxLength={60}
                placeholder="Ej. 50 €/día aprox."
              />
            </View>

            <View style={styles.section}>
              <Text style={styles.sectionHeader}>Alertas</Text>
              <View style={styles.sectionDivider} />

              <View style={styles.sectionNoteBox}>
                <Text style={styles.sectionNoteText}>
                  Los recordatorios de paradas siempre seleccionará la gasolinera más próxima en
                  ruta.
                </Text>
              </View>

              <Text style={styles.label}>Frecuencia de paradas (km)</Text>
              <TextInput
                style={styles.input}
                editable={canEdit}
                keyboardType="numeric"
                value={stopFreq}
                onChangeText={setStopFreq}
              />

              <View style={styles.switchRow}>
                <View style={styles.switchLabelGroup}>
                  <Text style={styles.switchLabel}>
                    Sugerir combustible automáticamente al límite
                  </Text>
                  <Pressable
                    style={styles.helpButton}
                    onPress={() => setAutoFuelHelpVisible(true)}
                    accessibilityRole="button"
                    accessibilityLabel="Ayuda sobre sugerir combustible automáticamente al límite"
                    hitSlop={8}
                  >
                    <Text style={styles.helpButtonText}>?</Text>
                  </Pressable>
                </View>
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

              <Text style={styles.label}>Máximo de aplazamientos</Text>
              <TextInput
                style={styles.input}
                editable={canEdit}
                keyboardType="numeric"
                value={maxSnoozes}
                onChangeText={setMaxSnoozes}
              />
            </View>

            <View style={styles.section}>
              <Text style={styles.sectionHeader}>Seguimiento del grupo</Text>
              <View style={styles.sectionDivider} />

              <Text style={styles.label}>Umbral de rezago (km)</Text>
              <TextInput
                style={styles.input}
                editable={canEdit}
                keyboardType="numeric"
                value={lagKm}
                onChangeText={setLagKm}
              />

              <Text style={styles.label}>Alerta de desvío al líder (km)</Text>
              <TextInput
                style={styles.input}
                editable={canEdit}
                keyboardType="numeric"
                value={offRouteKm}
                onChangeText={setOffRouteKm}
              />
            </View>

            <View style={styles.section}>
              <Text style={styles.sectionHeader}>Votaciones</Text>
              <View style={styles.sectionDivider} />

              <Text style={styles.label}>Tiempo límite de votación (s)</Text>
              <TextInput
                style={styles.input}
                editable={canEdit}
                keyboardType="numeric"
                value={voteTimeout}
                onChangeText={setVoteTimeout}
              />
            </View>
          </ScrollView>

          {canEdit ? (
            <Pressable
              style={[styles.saveButton, isSaving && styles.disabled]}
              disabled={isSaving}
              onPress={() => void handleSave()}
              accessibilityRole="button"
            >
              <Text style={styles.saveText}>
                {isSaving ? "Guardando..." : "Guardar preferencias"}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      <Modal
        visible={autoFuelHelpVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setAutoFuelHelpVisible(false)}
      >
        <Pressable
          style={styles.helpOverlay}
          onPress={() => setAutoFuelHelpVisible(false)}
          accessibilityRole="button"
          accessibilityLabel="Cerrar ventana de ayuda"
        >
          <Pressable style={styles.helpCard} onPress={() => {}}>
            <Text style={styles.helpTitle}>Sugerir combustible automáticamente al límite</Text>
            <Text style={styles.helpBody}>
              Es una alerta automática que se activa cuando la aplicación detecta que estás
              llegando a la reserva de tu vehículo elegido, sugiriéndote la gasolinera más próxima
              en ruta.
            </Text>
            <Pressable
              style={styles.helpCloseButton}
              onPress={() => setAutoFuelHelpVisible(false)}
              accessibilityRole="button"
            >
              <Text style={styles.helpCloseText}>Entendido</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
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
  scrollContent: {
    gap: 14,
    paddingBottom: 6,
  },
  section: {
    backgroundColor: "#f9fafb",
    borderWidth: 1,
    borderColor: "#e5e7eb",
    borderRadius: 12,
    padding: 14,
  },
  sectionHeader: {
    fontSize: 13,
    fontWeight: "700",
    color: "#111827",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  sectionDivider: {
    height: 1,
    backgroundColor: "#e5e7eb",
    marginTop: 8,
    marginBottom: 6,
  },
  sectionNoteBox: {
    backgroundColor: "#eff6ff",
    borderColor: "#bfdbfe",
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginTop: 4,
    marginBottom: 4,
  },
  sectionNoteText: {
    fontSize: 12,
    color: "#1e40af",
    lineHeight: 17,
  },
  label: {
    fontSize: 13,
    fontWeight: "600",
    color: "#374151",
    marginTop: 10,
    marginBottom: 4,
  },
  input: {
    backgroundColor: "#ffffff",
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
    marginTop: 12,
    gap: 10,
  },
  switchLabelGroup: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  switchLabel: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: "600",
    color: "#374151",
  },
  helpButton: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "#e5e7eb",
    borderWidth: 1,
    borderColor: "#9ca3af",
    alignItems: "center",
    justifyContent: "center",
  },
  helpButtonText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#374151",
    lineHeight: 14,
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
  helpOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  helpCard: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: "#ffffff",
    borderRadius: 14,
    padding: 20,
    gap: 12,
  },
  helpTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#111827",
  },
  helpBody: {
    fontSize: 14,
    color: "#374151",
    lineHeight: 20,
  },
  helpCloseButton: {
    alignSelf: "flex-end",
    backgroundColor: "#111827",
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
    marginTop: 4,
  },
  helpCloseText: {
    color: "#ffffff",
    fontWeight: "600",
    fontSize: 14,
  },
});
