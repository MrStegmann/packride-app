import { useEffect, useState } from "react";
import { Modal, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { ActionPressable } from "../../../shared/components/ActionPressable.tsx";
import type { GroupInvitationPreviewDTO } from "@packride/shared-types";

export interface JoinConfirmationModalProps {
  visible: boolean;
  preview: GroupInvitationPreviewDTO | null;
  defaultDisplayName?: string;
  isSubmitting?: boolean;
  onAccept: (input: {
    displayName: string;
    claimMemberId: string | null;
    isCopilot: boolean;
  }) => void;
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
  const [isCopilot, setIsCopilot] = useState(false);

  useEffect(() => {
    setSelectedSeatId(null);
    setDisplayName(defaultDisplayName);
    setIsCopilot(false);
  }, [preview?.group_id, defaultDisplayName]);

  if (!preview) {
    return null;
  }

  const isArchived = preview.status === "archived";

  const handleAccept = () => {
    const selectedSeat = preview.unclaimed_seats.find((s) => s.id === selectedSeatId);
    const finalName = displayName.trim() || selectedSeat?.display_name || "Invitado";
    onAccept({ displayName: finalName, claimMemberId: selectedSeatId, isCopilot });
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
                  <ActionPressable
                    style={[
                      styles.seatOption,
                      selectedSeatId === null && styles.seatOptionSelected,
                    ]}
                    onPress={() => setSelectedSeatId(null)}
                  >
                    <Text style={styles.seatOptionText}>Entrar como nuevo miembro</Text>
                  </ActionPressable>
                  {preview.unclaimed_seats.map((seat) => (
                    <ActionPressable
                      key={seat.id}
                      style={[
                        styles.seatOption,
                        selectedSeatId === seat.id && styles.seatOptionSelected,
                      ]}
                      onPress={() => {
                        setSelectedSeatId(seat.id);
                        setDisplayName(seat.display_name);
                        setIsCopilot(seat.is_copilot);
                      }}
                    >
                      <View style={[styles.dot, { backgroundColor: seat.marker_color }]} />
                      <Text style={styles.seatOptionText}>{seat.display_name}</Text>
                      <Text
                        style={[
                          styles.seatRoleBadge,
                          seat.is_copilot ? styles.copilotSeatBadge : styles.pilotSeatBadge,
                        ]}
                      >
                        {seat.is_copilot ? "Copiloto" : "Piloto"}
                      </Text>
                    </ActionPressable>
                  ))}
                </View>
              ) : null}

              <Text style={styles.label}>¿Cómo entras al grupo?</Text>
              <View style={styles.roleRow}>
                <ActionPressable
                  style={[styles.roleOption, !isCopilot && styles.roleOptionSelected]}
                  onPress={() => setIsCopilot(false)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: !isCopilot }}
                >
                  <Text
                    style={[styles.roleOptionText, !isCopilot && styles.roleOptionTextSelected]}
                  >
                    Piloto
                  </Text>
                </ActionPressable>
                <ActionPressable
                  style={[styles.roleOption, isCopilot && styles.roleOptionSelectedCopilot]}
                  onPress={() => setIsCopilot(true)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isCopilot }}
                >
                  <Text
                    style={[
                      styles.roleOptionText,
                      isCopilot && styles.roleOptionTextSelectedCopilot,
                    ]}
                  >
                    Copiloto
                  </Text>
                </ActionPressable>
              </View>
              <Text style={styles.roleHint}>
                {isCopilot
                  ? "Viajas junto a un piloto. No necesitas elegir vehículo y podrás enlazarte a un piloto desde el lobby."
                  : "Conduces tu propio vehículo. Podrás elegirlo al entrar al grupo."}
              </Text>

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
            <ActionPressable style={styles.cancelButton} onPress={onCancel} accessibilityRole="button">
              <Text style={styles.cancelText}>Cancelar</Text>
            </ActionPressable>
            {!isArchived ? (
              <ActionPressable
                style={[styles.acceptButton, isSubmitting && styles.disabled]}
                disabled={isSubmitting}
                onPress={handleAccept}
                accessibilityRole="button"
              >
                <Text style={styles.acceptText}>
                  {isSubmitting ? "Uniéndose..." : "Confirmar y unirse"}
                </Text>
              </ActionPressable>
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
  seatRoleBadge: {
    marginLeft: "auto",
    fontSize: 11,
    fontWeight: "700",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  pilotSeatBadge: {
    backgroundColor: "#e0f2fe",
    color: "#0369a1",
  },
  copilotSeatBadge: {
    backgroundColor: "#f3e8ff",
    color: "#6b21a8",
  },
  roleRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 6,
  },
  roleOption: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#d1d5db",
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: "center",
    backgroundColor: "#ffffff",
  },
  roleOptionSelected: {
    borderColor: "#0369a1",
    backgroundColor: "#e0f2fe",
  },
  roleOptionSelectedCopilot: {
    borderColor: "#6b21a8",
    backgroundColor: "#f3e8ff",
  },
  roleOptionText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#374151",
  },
  roleOptionTextSelected: {
    color: "#0369a1",
    fontWeight: "700",
  },
  roleOptionTextSelectedCopilot: {
    color: "#6b21a8",
    fontWeight: "700",
  },
  roleHint: {
    fontSize: 12,
    color: "#6b7280",
    marginBottom: 12,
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
