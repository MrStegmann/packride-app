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

function getReminderCopy(
  reason: ReminderState["reason"],
  isSolo: boolean,
): {
  title: string;
  subtitle: string;
} {
  if (reason === "fuel_limit") {
    return {
      title: "Combustible bajo",
      subtitle: isSolo
        ? "¿Añadir la gasolinera más cercana?"
        : "¿Proponer la gasolinera más cercana al grupo?",
    };
  }
  if (reason === "consolidated") {
    return {
      title: "Parada y combustible bajo",
      subtitle: isSolo
        ? "¿Añadir la próxima gasolinera?"
        : "¿Proponer la próxima gasolinera al grupo?",
    };
  }
  return {
    title: "Hora de descansar",
    subtitle: isSolo
      ? "¿Añadir la próxima parada?"
      : "¿Proponer la próxima parada al grupo?",
  };
}

/**
 * Stop/Fuel reminder banner with explicit YES / NO / SNOOZE actions (FR-012..FR-015).
 * Disables SNOOZE once 3 consecutive snoozes have been consumed.
 */
export function ReminderBanner({
  reminder,
  onYes,
  onNo,
  onSnooze,
  onVoiceCommand,
  noCandidateNotice = false,
  isSolo = false,
}: ReminderBannerProps) {
  if (noCandidateNotice) {
    return (
      <View style={styles.noticeContainer} accessibilityRole="alert">
        <Text style={styles.noticeText}>
          No hay paradas válidas en tu sentido dentro del desvío máximo.
        </Text>
      </View>
    );
  }

  if (reminder.status !== "alert_shown") {
    return null;
  }

  const copy = getReminderCopy(reminder.reason, isSolo);
  const canSnooze = reminder.snoozes < REMINDER_DEFAULTS.maxSnoozes;
  const snoozeLabel =
    reminder.snooze_unit === "min" ? "Posponer (+15 min)" : "Posponer (+15 km)";

  return (
    <View style={styles.container} accessibilityRole="alert">
      <Text style={styles.title}>{copy.title}</Text>
      <Text style={styles.subtitle}>{copy.subtitle}</Text>
      <Text style={styles.meta}>
        Posposiciones usadas: {reminder.snoozes}/{REMINDER_DEFAULTS.maxSnoozes}
      </Text>
      <View style={styles.actions}>
        <Pressable
          style={[styles.btn, styles.btnYes]}
          onPress={onYes}
          accessibilityRole="button"
        >
          <Text style={styles.btnText}>Sí</Text>
        </Pressable>
        <Pressable
          style={[styles.btn, styles.btnNo]}
          onPress={onNo}
          accessibilityRole="button"
        >
          <Text style={styles.btnText}>No</Text>
        </Pressable>
        <Pressable
          style={[
            styles.btn,
            styles.btnSnooze,
            !canSnooze && styles.btnDisabled,
          ]}
          onPress={onSnooze}
          disabled={!canSnooze}
          accessibilityRole="button"
          accessibilityState={{ disabled: !canSnooze }}
        >
          <Text style={styles.btnText}>{snoozeLabel}</Text>
        </Pressable>
      </View>
      {onVoiceCommand ? (
        <View style={styles.voiceRow} accessibilityLabel="Comandos de voz offline">
          <Text style={styles.voiceLabel}>Voz offline:</Text>
          <Pressable
            style={styles.voiceChip}
            onPress={() => onVoiceCommand("sí")}
            accessibilityRole="button"
            accessibilityLabel="Decir Sí"
          >
            <Text style={styles.voiceChipText}>“Sí”</Text>
          </Pressable>
          <Pressable
            style={styles.voiceChip}
            onPress={() => onVoiceCommand("no")}
            accessibilityRole="button"
            accessibilityLabel="Decir No"
          >
            <Text style={styles.voiceChipText}>“No”</Text>
          </Pressable>
          <Pressable
            style={[styles.voiceChip, !canSnooze && styles.btnDisabled]}
            onPress={() => onVoiceCommand("posponer")}
            disabled={!canSnooze}
            accessibilityRole="button"
            accessibilityLabel="Decir Posponer"
            accessibilityState={{ disabled: !canSnooze }}
          >
            <Text style={styles.voiceChipText}>“Posponer”</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: "rgba(15, 23, 42, 0.94)",
    borderRadius: 14,
    padding: 12,
    borderWidth: 1.5,
    borderColor: "#FB923C",
    gap: 6,
  },
  title: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "700",
  },
  subtitle: {
    color: "#E2E8F0",
    fontSize: 13,
  },
  meta: {
    color: "#94A3B8",
    fontSize: 11,
  },
  actions: {
    flexDirection: "row",
    gap: 8,
    marginTop: 4,
  },
  btn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: "center",
  },
  btnYes: {
    backgroundColor: "#16A34A",
  },
  btnNo: {
    backgroundColor: "#475569",
  },
  btnSnooze: {
    backgroundColor: "#EA580C",
  },
  btnDisabled: {
    opacity: 0.4,
  },
  btnText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700",
  },
  voiceRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 2,
  },
  voiceLabel: {
    color: "#94A3B8",
    fontSize: 10,
    fontWeight: "600",
  },
  voiceChip: {
    backgroundColor: "rgba(51, 65, 85, 0.9)",
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: "#475569",
  },
  voiceChipText: {
    color: "#E2E8F0",
    fontSize: 10,
    fontWeight: "600",
  },
  noticeContainer: {
    backgroundColor: "rgba(30, 41, 59, 0.92)",
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: "#FACC15",
  },
  noticeText: {
    color: "#FEF08A",
    fontSize: 12,
    fontWeight: "600",
  },
});
