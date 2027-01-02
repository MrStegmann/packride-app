import { memo, useCallback, useMemo, useState } from "react";
import {
  Modal,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  View,
  type SectionListData,
} from "react-native";
import { ActionPressable } from "../../../shared/components/ActionPressable.tsx";
import type { GroupDTO } from "@packride/shared-types";
import type { StoreApi, UseBoundStore } from "zustand";
import type { GroupStoreState } from "../store/use-group-store.ts";

export interface HomeGroupsScreenProps {
  useGroupStore: UseBoundStore<StoreApi<GroupStoreState>>;
  defaultDisplayName?: string;
  expiredGroupNotice?: boolean;
  onDismissExpiredNotice?: () => void;
  onOpenSettings: () => void;
  onOpenScanner: () => void;
  onOpenLobby: (groupId: string) => void;
}

const STATUS_LABEL: Record<GroupDTO["status"], string> = {
  planning: "En preparación",
  driving: "En ruta",
  archived: "Archivado",
};

interface GroupSection {
  title: string;
  data: GroupDTO[];
}

interface GroupCardProps {
  group: GroupDTO;
  onOpenLobby: (groupId: string) => void;
}

const GroupCard = memo(function GroupCard({ group, onOpenLobby }: GroupCardProps) {
  const handlePress = useCallback(() => {
    onOpenLobby(group.id);
  }, [group.id, onOpenLobby]);

  const isArchived = group.status === "archived";

  return (
    <ActionPressable
      style={[styles.groupCard, isArchived && styles.archivedCard]}
      onPress={handlePress}
      accessibilityRole="button"
    >
      <View style={styles.groupCardHeader}>
        <Text style={styles.groupName}>{group.name}</Text>
        <Text
          style={[
            styles.statusPill,
            group.status === "driving" && styles.statusDriving,
          ]}
        >
          {STATUS_LABEL[group.status]}
        </Text>
      </View>
      {!isArchived && group.budget_note ? (
        <Text style={styles.budgetNote}>{group.budget_note}</Text>
      ) : null}
    </ActionPressable>
  );
});

/**
 * Home screen (FR-001, FR-002, FR-003, FR-020).
 * Strictly NO direct Map shortcut: all Map access goes through GroupLobbyScreen -> Abrir Mapa.
 */
export function HomeGroupsScreen({
  useGroupStore,
  defaultDisplayName = "Piloto",
  expiredGroupNotice = false,
  onDismissExpiredNotice,
  onOpenSettings,
  onOpenScanner,
  onOpenLobby,
}: HomeGroupsScreenProps) {
  const groups = useGroupStore((s) => s.groups);
  const isOffline = useGroupStore((s) => s.isOffline);
  const isCreatingGroup = useGroupStore((s) => s.isCreatingGroup);
  const lastError = useGroupStore((s) => s.lastError);
  const createGroup = useGroupStore((s) => s.createGroup);
  const clearError = useGroupStore((s) => s.clearError);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [leaderName, setLeaderName] = useState(defaultDisplayName);
  const [budgetNote, setBudgetNote] = useState("");

  const sections = useMemo<GroupSection[]>(() => {
    const active: GroupDTO[] = [];
    const archived: GroupDTO[] = [];
    for (const group of groups) {
      if (group.status === "archived") {
        archived.push(group);
      } else {
        active.push(group);
      }
    }
    const result: GroupSection[] = [];
    if (active.length > 0) {
      result.push({ title: "Grupos activos", data: active });
    }
    if (archived.length > 0) {
      result.push({ title: "Historial", data: archived });
    }
    return result;
  }, [groups]);

  const keyExtractor = useCallback((item: GroupDTO) => item.id, []);

  const renderGroupItem = useCallback(
    ({ item }: { item: GroupDTO }) => (
      <GroupCard group={item} onOpenLobby={onOpenLobby} />
    ),
    [onOpenLobby],
  );

  const renderSectionHeader = useCallback(
    ({ section }: { section: SectionListData<GroupDTO, GroupSection> }) => (
      <Text style={styles.sectionTitle}>{section.title}</Text>
    ),
    [],
  );

  const openCreateModal = useCallback(() => {
    setShowCreateModal(true);
  }, []);

  const emptyComponent = useMemo(
    () => (
      <View style={styles.emptyState}>
        <Text style={styles.emptyTitle}>Aún no tienes grupos</Text>
        <Text style={styles.emptySubtitle}>
          Crea una nueva sala para organizar tu salida o únete escaneando un QR.
        </Text>
        <ActionPressable
          style={[styles.primaryButton, isCreatingGroup && styles.buttonDisabled]}
          disabled={isCreatingGroup}
          onPress={openCreateModal}
          accessibilityRole="button"
        >
          <Text style={styles.primaryButtonText}>Crear nuevo grupo</Text>
        </ActionPressable>
      </View>
    ),
    [isCreatingGroup, openCreateModal],
  );

  const handleConfirmCreate = async () => {
    if (isCreatingGroup) {
      return;
    }
    const cleanName = groupName.trim();
    const cleanLeader = leaderName.trim() || defaultDisplayName;
    if (!cleanName) {
      return;
    }

    const created = await createGroup({
      name: cleanName,
      leaderDisplayName: cleanLeader,
      budgetNote: budgetNote.trim().length > 0 ? budgetNote.trim().slice(0, 60) : null,
    });

    if (created) {
      setShowCreateModal(false);
      setGroupName("");
      setBudgetNote("");
      onOpenLobby(created.id);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.brand}>PackRide</Text>
        <ActionPressable
          style={styles.settingsLink}
          onPress={onOpenSettings}
          accessibilityRole="button"
          accessibilityLabel="Perfil y configuración"
        >
          <Text style={styles.settingsLinkText}>Perfil</Text>
        </ActionPressable>
      </View>

      {isOffline ? (
        <View style={styles.offlineBadge} accessibilityRole="text">
          <Text style={styles.offlineBadgeText}>
            Sin conexión — Mostrando datos locales
          </Text>
        </View>
      ) : null}

      {expiredGroupNotice ? (
        <View style={styles.notice}>
          <Text style={styles.noticeText}>
            Tu sesión anónima anterior expiró, pero tus datos locales están intactos.
          </Text>
          {onDismissExpiredNotice ? (
            <ActionPressable onPress={onDismissExpiredNotice} accessibilityRole="button">
              <Text style={styles.noticeAction}>Entendido</Text>
            </ActionPressable>
          ) : null}
        </View>
      ) : null}

      {lastError ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{lastError.message}</Text>
          <ActionPressable onPress={clearError}>
            <Text style={styles.errorDismiss}>Cerrar</Text>
          </ActionPressable>
        </View>
      ) : null}

      <View style={styles.actionsRow}>
        <ActionPressable
          style={[styles.primaryButton, isCreatingGroup && styles.buttonDisabled]}
          disabled={isCreatingGroup}
          onPress={() => setShowCreateModal(true)}
          accessibilityRole="button"
        >
          <Text style={styles.primaryButtonText}>
            {isCreatingGroup ? "Creando..." : "Crear nuevo grupo"}
          </Text>
        </ActionPressable>

        <ActionPressable
          style={styles.secondaryButton}
          onPress={onOpenScanner}
          accessibilityRole="button"
        >
          <Text style={styles.secondaryButtonText}>Escanear QR</Text>
        </ActionPressable>
      </View>

      <SectionList
        sections={sections}
        keyExtractor={keyExtractor}
        renderItem={renderGroupItem}
        renderSectionHeader={renderSectionHeader}
        ListEmptyComponent={emptyComponent}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={styles.listContent}
        initialNumToRender={10}
        maxToRenderPerBatch={10}
        windowSize={5}
      />

      <Modal
        visible={showCreateModal}
        animationType="slide"
        transparent
        onRequestClose={() => {
          if (!isCreatingGroup) {
            setShowCreateModal(false);
          }
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Crear nuevo grupo</Text>

            {lastError ? (
              <View style={styles.errorBanner}>
                <Text style={styles.errorText}>{lastError.message}</Text>
                <ActionPressable onPress={clearError}>
                  <Text style={styles.errorDismiss}>Cerrar</Text>
                </ActionPressable>
              </View>
            ) : null}

            <Text style={styles.fieldLabel}>Nombre del grupo</Text>
            <TextInput
              style={styles.input}
              value={groupName}
              onChangeText={setGroupName}
              placeholder="Ej. Ruta Pirineos"
              maxLength={80}
            />

            <Text style={styles.fieldLabel}>Tu alias como líder</Text>
            <TextInput
              style={styles.input}
              value={leaderName}
              onChangeText={setLeaderName}
              placeholder="Ej. Alex"
              maxLength={80}
            />

            <Text style={styles.fieldLabel}>
              Presupuesto orientativo (opcional, solo informativo)
            </Text>
            <TextInput
              style={styles.input}
              value={budgetNote}
              onChangeText={setBudgetNote}
              placeholder="Ej. 50 €/día aprox."
              maxLength={60}
            />
            <Text style={styles.charCount}>{budgetNote.length}/60</Text>

            <View style={styles.modalActions}>
              <ActionPressable
                style={styles.secondaryButton}
                disabled={isCreatingGroup}
                onPress={() => setShowCreateModal(false)}
                accessibilityRole="button"
              >
                <Text style={styles.secondaryButtonText}>Cancelar</Text>
              </ActionPressable>
              <ActionPressable
                style={[
                  styles.primaryButton,
                  (isCreatingGroup || groupName.trim().length === 0) &&
                    styles.buttonDisabled,
                ]}
                disabled={isCreatingGroup || groupName.trim().length === 0}
                onPress={() => void handleConfirmCreate()}
                accessibilityRole="button"
              >
                <Text style={styles.primaryButtonText}>
                  {isCreatingGroup ? "Creando..." : "Crear sala"}
                </Text>
              </ActionPressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#f9fafb",
    paddingTop: 52,
    paddingHorizontal: 16,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  brand: {
    fontSize: 28,
    fontWeight: "700",
    color: "#111827",
  },
  settingsLink: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "#e5e7eb",
  },
  settingsLinkText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#374151",
  },
  offlineBadge: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: "#fef3c7",
    marginBottom: 12,
  },
  offlineBadgeText: {
    fontSize: 13,
    fontWeight: "500",
    color: "#92400e",
  },
  notice: {
    padding: 12,
    borderRadius: 8,
    backgroundColor: "#fef3c7",
    marginBottom: 12,
  },
  noticeText: {
    color: "#92400e",
    fontSize: 13,
  },
  noticeAction: {
    marginTop: 6,
    color: "#1d4ed8",
    fontWeight: "600",
  },
  errorBanner: {
    padding: 12,
    borderRadius: 8,
    backgroundColor: "#fee2e2",
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  errorText: {
    color: "#991b1b",
    fontSize: 13,
    flex: 1,
    marginRight: 8,
  },
  errorDismiss: {
    color: "#991b1b",
    fontWeight: "700",
    fontSize: 12,
  },
  actionsRow: {
    flexDirection: "row",
    gap: 10,
    marginBottom: 16,
  },
  primaryButton: {
    flex: 1,
    backgroundColor: "#111827",
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryButtonText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "600",
  },
  secondaryButton: {
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#d1d5db",
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryButtonText: {
    color: "#111827",
    fontSize: 15,
    fontWeight: "600",
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  listContent: {
    paddingBottom: 32,
  },
  emptyState: {
    marginTop: 48,
    alignItems: "center",
    paddingHorizontal: 16,
    gap: 12,
  },
  emptyTitle: {
    fontSize: 20,
    fontWeight: "700",
    color: "#111827",
  },
  emptySubtitle: {
    fontSize: 14,
    color: "#6b7280",
    textAlign: "center",
    marginBottom: 8,
  },
  section: {
    marginBottom: 20,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: "#4b5563",
    marginBottom: 8,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  groupCard: {
    backgroundColor: "#ffffff",
    borderRadius: 12,
    padding: 16,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: "#e5e7eb",
  },
  archivedCard: {
    opacity: 0.72,
  },
  groupCardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  groupName: {
    fontSize: 16,
    fontWeight: "700",
    color: "#111827",
    flex: 1,
    marginRight: 8,
  },
  statusPill: {
    fontSize: 12,
    fontWeight: "600",
    color: "#374151",
    backgroundColor: "#f3f4f6",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  statusDriving: {
    backgroundColor: "#dcfce7",
    color: "#166534",
  },
  budgetNote: {
    marginTop: 6,
    fontSize: 13,
    color: "#6b7280",
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "flex-end",
  },
  modalCard: {
    backgroundColor: "#ffffff",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    paddingBottom: 36,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: "700",
    color: "#111827",
    marginBottom: 16,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: "#374151",
    marginBottom: 6,
    marginTop: 8,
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
  charCount: {
    fontSize: 12,
    color: "#6b7280",
    textAlign: "right",
    marginTop: 4,
  },
  modalActions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 20,
  },
});
