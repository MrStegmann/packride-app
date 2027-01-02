import { useState } from "react";
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

export interface RefuelPromptModalProps {
  visible: boolean;
  stationName?: string | null;
  onDismiss: () => void;
  onConfirm: (payload: {
    isFullTank: boolean;
    litersRaw?: string;
    totalPriceRaw?: string;
  }) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

/**
 * «¿Has repostado?» modal reusable in Driving Mode and Group Lobby (FR-017).
 * Supports full tank, manual liters (`.` or `,`), and optional total price (€).
 */
export function RefuelPromptModal({
  visible,
  stationName,
  onDismiss,
  onConfirm,
}: RefuelPromptModalProps) {
  const [litersRaw, setLitersRaw] = useState("");
  const [totalPriceRaw, setTotalPriceRaw] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const reset = () => {
    setLitersRaw("");
    setTotalPriceRaw("");
    setErrorMsg(null);
  };

  const handleConfirm = async (isFullTank: boolean) => {
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const result = await onConfirm({
        isFullTank,
        litersRaw: isFullTank ? undefined : litersRaw,
        totalPriceRaw: totalPriceRaw.trim() ? totalPriceRaw : undefined,
      });
      if (!result.ok) {
        setErrorMsg(result.error ?? "No se pudo guardar el repostaje.");
        return;
      }
      reset();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onDismiss}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>¿Has repostado?</Text>
          {stationName ? (
            <Text style={styles.station}>{stationName}</Text>
          ) : null}

          <Pressable
            style={[styles.btn, styles.btnFull]}
            disabled={submitting}
            onPress={() => void handleConfirm(true)}
            accessibilityRole="button"
          >
            <Text style={styles.btnText}>Tanque lleno</Text>
          </Pressable>

          <Text style={styles.label}>O introduce litros manualmente</Text>
          <TextInput
            value={litersRaw}
            onChangeText={setLitersRaw}
            placeholder="Ej. 12,5"
            placeholderTextColor="#64748B"
            keyboardType="decimal-pad"
            style={styles.input}
            accessibilityLabel="Litros repostados"
          />

          <Text style={styles.label}>Precio total (€, opcional)</Text>
          <TextInput
            value={totalPriceRaw}
            onChangeText={setTotalPriceRaw}
            placeholder="Ej. 19,40"
            placeholderTextColor="#64748B"
            keyboardType="decimal-pad"
            style={styles.input}
            accessibilityLabel="Precio total del repostaje"
          />

          {errorMsg ? <Text style={styles.error}>{errorMsg}</Text> : null}

          <View style={styles.footer}>
            <Pressable
              style={[styles.btn, styles.btnCancel]}
              disabled={submitting}
              onPress={() => {
                reset();
                onDismiss();
              }}
              accessibilityRole="button"
            >
              <Text style={styles.btnText}>No</Text>
            </Pressable>
            <Pressable
              style={[styles.btn, styles.btnSave]}
              disabled={submitting}
              onPress={() => void handleConfirm(false)}
              accessibilityRole="button"
            >
              <Text style={styles.btnText}>Guardar litros</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(2, 6, 23, 0.72)",
    justifyContent: "center",
    padding: 20,
  },
  card: {
    backgroundColor: "#0F172A",
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: "rgba(148, 163, 184, 0.3)",
    gap: 10,
  },
  title: {
    color: "#F8FAFC",
    fontSize: 18,
    fontWeight: "700",
  },
  station: {
    color: "#FDBA74",
    fontSize: 13,
    fontWeight: "600",
  },
  label: {
    color: "#CBD5E1",
    fontSize: 12,
    fontWeight: "600",
    marginTop: 4,
  },
  input: {
    backgroundColor: "#1E293B",
    color: "#F8FAFC",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "#334155",
    fontSize: 14,
  },
  error: {
    color: "#FCA5A5",
    fontSize: 12,
    fontWeight: "600",
  },
  footer: {
    flexDirection: "row",
    gap: 10,
    marginTop: 4,
  },
  btn: {
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    flex: 1,
  },
  btnFull: {
    backgroundColor: "#EA580C",
    flex: 0,
  },
  btnCancel: {
    backgroundColor: "#475569",
  },
  btnSave: {
    backgroundColor: "#16A34A",
  },
  btnText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
  },
});
