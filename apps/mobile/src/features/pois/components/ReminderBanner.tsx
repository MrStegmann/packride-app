import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  REMINDER_DEFAULTS,
  type ReminderState,
} from "../services/reminder-engine.ts";

export interface ReminderBannerProps {
  reminder: ReminderState;
  onYes: () => void;
  onNo: () => void;
  onSnooze: () => void;
  onVoiceCommand?: (utterance: string) => void;
  noCandidateNotice?: boolean;
  isSolo?: boolean;
}

function getReminderMessage(reason: ReminderState["reason"]): string {
  if (reason === "fuel_limit" || reason === "consolidated") {
    return "Recordatorio para repostaje. ¿Añadir parada a gasolinera?";
  }
  return "Recordatorio de descanso. ¿Añadir parada?";
}

/**
 * Compact floating top banner for stop/fuel reminders (FR-012..FR-015).
 * Disables Posponer once 3 consecutive snoozes have been consumed.
 */
export function ReminderBanner({
  reminder,
  onYes,
  onNo,
  onSnooze,
  noCandidateNotice = false,
}: ReminderBannerProps) {
  if (noCandidateNotice) {
    return (
      <View style={styles.noticeContainer} accessibilityRole="alert">
        <Text style={styles.noticeText} numberOfLines={2}>
          No hay paradas válidas en tu sentido dentro del desvío máximo.
        </Text>
      </View>
    );
  }

  if (reminder.status !== "alert_shown") {
    return null;
  }

  const message = getReminderMessage(reminder.reason);
  const canSnooze = reminder.snoozes < REMINDER_DEFAULTS.maxSnoozes;

  return (
    <View style={styles.container} accessibilityRole="alert">
      <Text style={styles.message} numberOfLines={2}>
        {message}
      </Text>
      <View style={styles.actions}>
        <Pressable
          style={[styles.actionBtn, styles.actionYesBtn]}
          onPress={onYes}
          hitSlop={4}
          accessibilityRole="button"
          accessibilityLabel="Sí"
        >
          <Text style={styles.actionYesText}>Sí</Text>
        </Pressable>
        <Pressable
          style={[styles.actionBtn, styles.actionNoBtn]}
          onPress={onNo}
          hitSlop={4}
          accessibilityRole="button"
          accessibilityLabel="No"
        >
          <Text style={styles.actionNoText}>No</Text>
        </Pressable>
        <Pressable
          style={[
            styles.actionBtn,
            styles.actionSnoozeBtn,
            !canSnooze && styles.actionDisabled,
          ]}
          onPress={onSnooze}
          disabled={!canSnooze}
          hitSlop={4}
          accessibilityRole="button"
          accessibilityLabel="Posponer"
          accessibilityState={{ disabled: !canSnooze }}
        >
          <Text style={styles.actionSnoozeText}>Posponer</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignSelf: "center",
    width: "100%",
    maxWidth: 520,
    backgroundColor: "rgba(15, 23, 42, 0.94)",
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: "#FB923C",
    gap: 8,
    shadowColor: "#000000",
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 10,
  },
  message: {
    color: "#F8FAFC",
    fontSize: 13,
    fontWeight: "600",
    textAlign: "center",
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  actionBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
  },
  actionYesBtn: {
    backgroundColor: "#16A34A",
    borderColor: "#4ADE80",
  },
  actionNoBtn: {
    backgroundColor: "#334155",
    borderColor: "#64748B",
  },
  actionSnoozeBtn: {
    backgroundColor: "#EA580C",
    borderColor: "#FB923C",
  },
  actionYesText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },
  actionNoText: {
    color: "#F8FAFC",
    fontSize: 14,
    fontWeight: "700",
  },
  actionSnoozeText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },
  actionDisabled: {
    opacity: 0.4,
  },
  noticeContainer: {
    alignSelf: "center",
    width: "100%",
    maxWidth: 520,
    backgroundColor: "rgba(30, 41, 59, 0.94)",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: "#FACC15",
  },
  noticeText: {
    color: "#FEF08A",
    fontSize: 12,
    fontWeight: "600",
    textAlign: "center",
  },
});
