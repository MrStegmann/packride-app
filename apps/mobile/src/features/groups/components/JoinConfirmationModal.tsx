import { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { GroupInvitationPreviewDTO } from "@packride/shared-types";

export interface JoinConfirmationModalProps {
  visible: boolean;
  preview: GroupInvitationPreviewDTO | null;
  defaultDisplayName?: string;
  isSubmitting?: boolean;
  onAccept: (input: { displayName: string; claimMemberId: string | null }) => void;
  onCancel: () => void;
}

/**
 * Explicit consent modal shown before joining a group or emitting telemetry (FR-005, FR-006).
 * Canceling produces zero database writes and zero telemetry.
 */
export function JoinConfirmationModal({
  visible,
  preview,
  defaultDisplayName = "",
  isSubmitting = false,
  onAccept,
  onCancel,
}: JoinConfirmationModalProps) {
  const [selectedSeatId, setSelectedSeatId] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState(defaultDisplayName);

  useEffect(() => {
    setSelectedSeatId(null);
    setDisplayName(defaultDisplayName);
  }, [preview?.group_id, defaultDisplayName]);

  if (!preview) {
    return null;
  }

  const isArchived = preview.status === "archived";

  const handleAccept = () => {
    const selectedSeat = preview.unclaimed_seats.find((s) => s.id === selectedSeatId);
    const finalName = displayName.trim() || selectedSeat?.display_name || "Invitado";
    onAccept({ displayName: finalName, claimMemberId: selectedSeatId });
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onCancel}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <Text style={styles.title}>Unirse al grupo</Text>
          <Text style={styles.groupName}>{preview.name}</Text>
          <Text style={styles.leaderLine}>Líder: {preview.leader_display_name}</Text>

          {isArchived ? (
            <View style={styles.archivedWarning}>
              <Text style={styles.archivedText}>
                Este grupo está archivado y no admite nuevos miembros.
              </Text>
            </View>
          ) : (
            <ScrollView style={styles.body}>
              {preview.unclaimed_seats.length > 0 ? (
                <View style={styles.seatsSection}>
                  <Text style={styles.label}>¿Eres una plaza pre-registrada? (opcional)</Text>
                  <Pressable
                    style={[
                      styles.seatOption,
                      selectedSeatId === null && styles.seatOptionSelected,
                    ]}
                    onPress={() => setSelectedSeatId(null)}
                  >
                    <Text style={styles.seatOptionText}>Entrar como nuevo miembro</Text>
                  </Pressable>
                  {preview.unclaimed_seats.map((seat) => (
                    <Pressable
                      key={seat.id}
                      style={[
                        styles.seatOption,
                        selectedSeatId === seat.id && styles.seatOptionSelected,
                      ]}
                      onPress={() => {
                        setSelectedSeatId(seat.id);
                        setDisplayName(seat.display_name);
                      }}
                    >
                      <View style={[styles.dot, { backgroundColor: seat.marker_color }]} />
                      <Text style={styles.seatOptionText}>{seat.display_name}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}

              <Text style={styles.label}>Tu alias en el grupo</Text>
              <TextInput
                style={styles.input}
                value={displayName}
                onChangeText={setDisplayName}
                placeholder="Ej. Marcos"
                maxLength={80}
              />

              <Text style={styles.consentNote}>
                Al confirmar, entrarás al Lobby del grupo. No se emitirá tu ubicación hasta
                iniciar la ruta.
              </Text>
            </ScrollView>
          )}

          <View style={styles.actions}>
            <Pressable style={styles.cancelButton} onPress={onCancel} accessibilityRole="button">
              <Text style={styles.cancelText}>Cancelar</Text>
            </Pressable>
            {!isArchived ? (
              <Pressable
                style={[styles.acceptButton, isSubmitting && styles.disabled]}
                disabled={isSubmitting}
                onPress={handleAccept}
                accessibilityRole="button"
              >
                <Text style={styles.acceptText}>
                  {isSubmitting ? "Uniéndose..." : "Confirmar y unirse"}
                </Text>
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
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "flex-end",
  },
  card: {
    backgroundColor: "#ffffff",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    paddingBottom: 34,
    maxHeight: "85%",
  },
  title: {
    fontSize: 13,
    fontWeight: "700",
    color: "#6b7280",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  groupName: {
    fontSize: 22,
    fontWeight: "700",
    color: "#111827",
    marginTop: 4,
  },
  leaderLine: {
    fontSize: 14,
    color: "#374151",
    marginTop: 4,
    marginBottom: 14,
  },
  body: {
    marginBottom: 16,
  },
  seatsSection: {
    marginBottom: 12,
    gap: 8,
  },
  label: {
    fontSize: 13,
    fontWeight: "600",
    color: "#374151",
    marginBottom: 6,
  },
  seatOption: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#e5e7eb",
  },
  seatOptionSelected: {
    borderColor: "#111827",
    backgroundColor: "#f3f4f6",
  },
  seatOptionText: {
    fontSize: 14,
    color: "#111827",
    fontWeight: "500",
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  input: {
    borderWidth: 1,
    borderColor: "#d1d5db",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: "#111827",
  },
  consentNote: {
    marginTop: 12,
    fontSize: 12,
    color: "#6b7280",
  },
  archivedWarning: {
    backgroundColor: "#fee2e2",
    padding: 12,
    borderRadius: 10,
    marginBottom: 16,
  },
  archivedText: {
    color: "#991b1b",
    fontSize: 14,
  },
  actions: {
    flexDirection: "row",
    gap: 10,
  },
  cancelButton: {
    borderWidth: 1,
    borderColor: "#d1d5db",
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: "center",
  },
  cancelText: {
    color: "#111827",
    fontWeight: "600",
  },
  acceptButton: {
    flex: 1,
    backgroundColor: "#111827",
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
  },
  acceptText: {
    color: "#ffffff",
    fontWeight: "600",
  },
  disabled: {
    opacity: 0.5,
  },
});
