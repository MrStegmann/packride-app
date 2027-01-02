import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Modal,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { ActionPressable } from "../../../shared/components/ActionPressable.tsx";
import * as Clipboard from "expo-clipboard";
import QRCode from "react-native-qrcode-svg";
import Svg, { Path } from "react-native-svg";
import {
  buildGroupInviteUrl,
  type GroupLobbyMemberDTO,
  type VehicleProfileDTO,
} from "@packride/shared-types";
import type { StoreApi, UseBoundStore } from "zustand";
import { GearIcon } from "../../route-planning/components/RouteOptionsPanel.tsx";
import type { GroupStoreState } from "../store/use-group-store.ts";
import { GroupSettingsSheet } from "./GroupSettingsSheet.tsx";
import { GroupVehicleSelectorModal } from "./GroupVehicleSelectorModal.tsx";
import { RefuelPromptModal } from "../../pois/components/RefuelPromptModal.tsx";

function HomeIcon({ color = "#111827", size = 22 }: { color?: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5.5v-6.5h-5V21H4a1 1 0 0 1-1-1v-9.5Z"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export interface GroupLobbyScreenProps {
  groupId: string;
  currentUserId: string | null;
  useGroupStore: UseBoundStore<StoreApi<GroupStoreState>>;
  onBack: () => void;
  onOpenMap: (groupId: string) => void;
  leaderTripNotice?: string | null;
  vehicles?: VehicleProfileDTO[];
  activeVehicleId?: string | null;
  hasPromptedVehicle?: boolean;
  onMarkVehiclePrompted?: (groupId: string) => void;
  onSelectGroupVehicle?: (
    groupId: string,
    memberId: string,
    vehicle: VehicleProfileDTO | null,
  ) => void | Promise<void>;
  onOpenAddVehicle?: (groupId: string) => void;
  /** True when the device GPS hysteresis detects active driving movement. */
  isGpsDriving?: boolean;
  refuelPromptVisible?: boolean;
  refuelStationName?: string | null;
  onDismissRefuelPrompt?: () => void;
  onConfirmRefuel?: (payload: {
    isFullTank: boolean;
    litersRaw?: string;
    totalPriceRaw?: string;
  }) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

/**
 * Group Lobby screen (FR-004, FR-009..FR-018, FR-020).
 * Integrates:
 *   - Invite QR / copy / Share.share
 *   - Telemetry panel ("No configurado" when avg_consumption_l_100km is null)
 *   - Unclaimed seat add/delete (leader-only, stopped-only)
 *   - GroupSettingsSheet (rules & optional budget_note)
 *   - Leader-only role controls (transfer leader, link/unlink copilot per vehicle)
 *   - Driving lock & normalized conflict error banners
 *   - Voluntary Leave with atomic leader succession / archive confirmation
 *   - Abrir Mapa CTA
 */
export function GroupLobbyScreen({
  groupId,
  currentUserId,
  useGroupStore,
  onBack,
  onOpenMap,
  leaderTripNotice = null,
  vehicles = [],
  hasPromptedVehicle = true,
  onMarkVehiclePrompted,
  onSelectGroupVehicle,
  onOpenAddVehicle,
  isGpsDriving = false,
  refuelPromptVisible = false,
  refuelStationName = null,
  onDismissRefuelPrompt,
  onConfirmRefuel,
}: GroupLobbyScreenProps) {
  const activeGroup = useGroupStore((s) => s.activeGroup);
  const lobbyMembers = useGroupStore((s) => s.lobbyMembers);
  const isLoadingLobby = useGroupStore((s) => s.isLoadingLobby);
  const isMutatingRole = useGroupStore((s) => s.isMutatingRole);
  const lastError = useGroupStore((s) => s.lastError);

  const openLobby = useGroupStore((s) => s.openLobby);
  const closeLobby = useGroupStore((s) => s.closeLobby);
  const updateGroupSettings = useGroupStore((s) => s.updateGroupSettings);
  const addUnclaimedSeat = useGroupStore((s) => s.addUnclaimedSeat);
  const deleteUnclaimedSeat = useGroupStore((s) => s.deleteUnclaimedSeat);
  const transferLeader = useGroupStore((s) => s.transferLeader);
  const setMemberCopilot = useGroupStore((s) => s.setMemberCopilot);
  const leaveGroup = useGroupStore((s) => s.leaveGroup);
  const clearError = useGroupStore((s) => s.clearError);

  const [showQrModal, setShowQrModal] = useState(false);
  const [showSettingsSheet, setShowSettingsSheet] = useState(false);
  const [showAddSeatModal, setShowAddSeatModal] = useState(false);
  const [newSeatName, setNewSeatName] = useState("");
  const [newSeatIsCopilot, setNewSeatIsCopilot] = useState(false);
  const [copiedFeedback, setCopiedFeedback] = useState(false);
  const [copilotTargetMember, setCopilotTargetMember] = useState<GroupLobbyMemberDTO | null>(null);
  const [selectedCopilotVehicleId, setSelectedCopilotVehicleId] = useState<string | null>(null);
  const [showAssignMyCopilotModal, setShowAssignMyCopilotModal] = useState(false);
  const [selectedMyCopilotMemberId, setSelectedMyCopilotMemberId] = useState<string | null>(null);
  const [showVehicleModal, setShowVehicleModal] = useState(false);
  const [isFirstEntryVehiclePrompt, setIsFirstEntryVehiclePrompt] = useState(false);

  useEffect(() => {
    void openLobby(groupId);
    return () => {
      closeLobby();
    };
  }, [groupId, openLobby, closeLobby]);

  const group = activeGroup;
  const inviteUrl = buildGroupInviteUrl(groupId);
  const isLeader = Boolean(group && currentUserId && group.leader_id === currentUserId);
  const isDriving = Boolean(isGpsDriving);
  const isArchived = group?.status === "archived";
  const canMutateRoles = isLeader && !isDriving && !isArchived && !isMutatingRole;
  const canMutateOwnCopilot = !isDriving && !isArchived && !isMutatingRole;
  const memberIndexes = useMemo(() => {
    const pilotByVehicleId = new Map<string, GroupLobbyMemberDTO>();
    const copilotByVehicleId = new Map<string, GroupLobbyMemberDTO>();
    for (const member of lobbyMembers) {
      if (!member.vehicle_id) continue;
      if (member.is_copilot) {
        if (!copilotByVehicleId.has(member.vehicle_id)) {
          copilotByVehicleId.set(member.vehicle_id, member);
        }
      } else if (!pilotByVehicleId.has(member.vehicle_id)) {
        pilotByVehicleId.set(member.vehicle_id, member);
      }
    }
    return { pilotByVehicleId, copilotByVehicleId };
  }, [lobbyMembers]);

  const selfMember = useMemo(
    () => lobbyMembers.find((m) => m.user_id === currentUserId) ?? null,
    [lobbyMembers, currentUserId],
  );
  const selfVehicle = useMemo(
    () =>
      (selfMember?.vehicle_id
        ? vehicles.find((v) => v.id === selfMember.vehicle_id)
        : null) ?? null,
    [selfMember?.vehicle_id, vehicles],
  );
  const canChangeVehicle = Boolean(selfMember && !selfMember.is_copilot && !isArchived);

  // Prompt the user once on first entry to a group to pick a vehicle (pilots only).
  useEffect(() => {
    if (
      isLoadingLobby ||
      !selfMember ||
      selfMember.is_copilot ||
      isArchived ||
      hasPromptedVehicle ||
      !onSelectGroupVehicle
    ) {
      return;
    }

    if (selfMember.vehicle_id) {
      onMarkVehiclePrompted?.(groupId);
      return;
    }

    setIsFirstEntryVehiclePrompt(true);
    setShowVehicleModal(true);
  }, [
    isLoadingLobby,
    selfMember,
    isArchived,
    hasPromptedVehicle,
    groupId,
    onMarkVehiclePrompted,
    onSelectGroupVehicle,
  ]);

  const eligibleSuccessors = useMemo(
    () =>
      lobbyMembers.filter(
        (m) =>
          m.claim_status === "claimed" &&
          !m.is_copilot &&
          m.user_id !== null &&
          m.user_id !== currentUserId,
      ),
    [lobbyMembers, currentUserId],
  );

  const availableVehicles = useMemo(() => {
    const result: Array<{
      vehicleId: string;
      pilotName: string;
      label: string;
      linkedCopilotId: string | null;
      linkedCopilotName: string | null;
    }> = [];
    for (const [vehicleId, pilot] of memberIndexes.pilotByVehicleId.entries()) {
      const linkedCopilot = memberIndexes.copilotByVehicleId.get(vehicleId) ?? null;
      const modelLabel = pilot.vehicle_model_name?.trim();
      result.push({
        vehicleId,
        pilotName: pilot.display_name,
        label: modelLabel
          ? `${pilot.display_name} · ${modelLabel}`
          : pilot.display_name,
        linkedCopilotId: linkedCopilot?.id ?? null,
        linkedCopilotName: linkedCopilot?.display_name ?? null,
      });
    }
    return result;
  }, [memberIndexes]);

  const selfLinkedPilot = useMemo(
    () =>
      selfMember?.is_copilot && selfMember.vehicle_id
        ? memberIndexes.pilotByVehicleId.get(selfMember.vehicle_id) ?? null
        : null,
    [selfMember?.is_copilot, selfMember?.vehicle_id, memberIndexes],
  );

  const selfLinkedCopilot = useMemo(
    () =>
      selfMember && !selfMember.is_copilot && selfMember.vehicle_id
        ? memberIndexes.copilotByVehicleId.get(selfMember.vehicle_id) ?? null
        : null,
    [selfMember, memberIndexes],
  );

  const eligibleCopilotCandidates = useMemo(
    () =>
      selfMember && !selfMember.is_copilot && selfMember.vehicle_id
        ? lobbyMembers
            .filter((m) => m.role !== "leader" && m.id !== selfMember.id)
            .sort((a, b) => {
              // Prioritize unlinked copilots first
              const score = (m: GroupLobbyMemberDTO) => {
                if (m.is_copilot && m.vehicle_id === null) return 0;
                if (!m.is_copilot && m.vehicle_id === null) return 1;
                if (m.is_copilot && m.vehicle_id !== null) return 2;
                return 3;
              };
              return score(a) - score(b);
            })
        : [],
    [lobbyMembers, selfMember],
  );

  const handleCopyLink = async () => {
    await Clipboard.setStringAsync(inviteUrl);
    setCopiedFeedback(true);
    setTimeout(() => setCopiedFeedback(false), 2000);
  };

  const handleShareLink = async () => {
    await Share.share({
      message: `Únete a mi grupo "${group?.name ?? "PackRide"}" en PackRide: ${inviteUrl}`,
      url: inviteUrl,
    });
  };

  const handleAddSeat = async () => {
    const clean = newSeatName.trim();
    if (!clean || !canMutateRoles) {
      return;
    }
    const ok = await addUnclaimedSeat(groupId, clean, newSeatIsCopilot);
    if (ok) {
      setNewSeatName("");
      setNewSeatIsCopilot(false);
      setShowAddSeatModal(false);
    }
  };

  const handleDeleteSeat = (member: GroupLobbyMemberDTO) => {
    Alert.alert(
      "Eliminar plaza pendiente",
      `¿Seguro que quieres eliminar la plaza sin reclamar de "${member.display_name}"?`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Eliminar",
          style: "destructive",
          onPress: () => void deleteUnclaimedSeat(groupId, member.id),
        },
      ],
    );
  };

  const handleTransferLeader = (member: GroupLobbyMemberDTO) => {
    Alert.alert(
      "Transferir liderazgo",
      `¿Transferir el rol de Líder a "${member.display_name}"?`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Transferir",
          onPress: () => void transferLeader(groupId, member.id),
        },
      ],
    );
  };

  const openPilotPickerForCopilot = (member: GroupLobbyMemberDTO) => {
    const freeVehicles = availableVehicles.filter(
      (v) => v.linkedCopilotId === null || v.linkedCopilotId === member.id,
    );

    if (availableVehicles.length === 0) {
      Alert.alert(
        "Piloto con vehículo requerido",
        "Asocia primero un vehículo a algún piloto antes de enlazar un Copiloto.",
      );
      return;
    }

    if (freeVehicles.length === 0) {
      Alert.alert(
        "Sin pilotos disponibles",
        "Todos los pilotos con vehículo ya tienen un copiloto enlazado.",
      );
      return;
    }

    const defaultVehicleId =
      (member.vehicle_id && freeVehicles.some((v) => v.vehicleId === member.vehicle_id)
        ? member.vehicle_id
        : freeVehicles[0]?.vehicleId) ?? null;
    setSelectedCopilotVehicleId(defaultVehicleId);
    setCopilotTargetMember(member);
  };

  const handleToggleCopilot = (member: GroupLobbyMemberDTO) => {
    const nextIsCopilot = !member.is_copilot;
    if (!nextIsCopilot) {
      void setMemberCopilot({
        groupId,
        memberId: member.id,
        vehicleId: null,
        isCopilot: false,
      });
      return;
    }

    openPilotPickerForCopilot(member);
  };

  const handleUnlinkCopilotFromPilot = (member: GroupLobbyMemberDTO) => {
    void setMemberCopilot({
      groupId,
      memberId: member.id,
      vehicleId: null,
      isCopilot: true,
    });
  };

  const handleOpenAssignMyCopilot = () => {
    if (eligibleCopilotCandidates.length === 0) {
      Alert.alert(
        "Sin integrantes disponibles",
        "No hay otros integrantes disponibles para asignar como copiloto.",
      );
      return;
    }
    const firstAvailable =
      eligibleCopilotCandidates.find(
        (m) => !(m.is_copilot && m.vehicle_id !== null && m.vehicle_id !== selfMember?.vehicle_id),
      ) ?? eligibleCopilotCandidates[0];
    setSelectedMyCopilotMemberId(firstAvailable?.id ?? null);
    setShowAssignMyCopilotModal(true);
  };

  const handleConfirmAssignMyCopilot = () => {
    if (!selfMember?.vehicle_id || !selectedMyCopilotMemberId) {
      return;
    }
    const targetMemberId = selectedMyCopilotMemberId;
    const myVehicleId = selfMember.vehicle_id;
    setShowAssignMyCopilotModal(false);
    void setMemberCopilot({
      groupId,
      memberId: targetMemberId,
      vehicleId: myVehicleId,
      isCopilot: true,
    });
  };

  const handleConfirmLinkCopilot = () => {
    if (!copilotTargetMember || !selectedCopilotVehicleId) {
      return;
    }
    const targetMemberId = copilotTargetMember.id;
    const targetVehicleId = selectedCopilotVehicleId;
    setCopilotTargetMember(null);
    void setMemberCopilot({
      groupId,
      memberId: targetMemberId,
      vehicleId: targetVehicleId,
      isCopilot: true,
    });
  };

  const handleLeaveGroup = () => {
    if (isDriving || isArchived) {
      return;
    }

    const leaveMessage = isLeader
      ? eligibleSuccessors.length > 0
        ? "Al salir, el liderazgo se transferirá automáticamente al miembro reclamado no-copiloto más antiguo."
        : "No quedan otros miembros reclamados no-copilotos. Al salir, el grupo se archivará inmediatamente."
      : "¿Seguro que quieres salir de este grupo?";

    Alert.alert("Salir del grupo", leaveMessage, [
      { text: "Cancelar", style: "cancel" },
      {
        text: "Salir del grupo",
        style: "destructive",
        onPress: () => {
          void (async () => {
            const res = await leaveGroup(groupId);
            if (res.left) {
              onBack();
            }
          })();
        },
      },
    ]);
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <ActionPressable
          style={styles.headerIconBtn}
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="Inicio"
        >
          <HomeIcon color="#111827" size={22} />
        </ActionPressable>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {group?.name ?? "Lobby del grupo"}
        </Text>
        <View style={styles.headerSpacer} />
      </View>

      {leaderTripNotice ? (
        <View style={styles.tripStartedBanner} accessibilityRole="alert">
          <View style={styles.tripStartedTextWrap}>
            <Text style={styles.tripStartedTitle}>{leaderTripNotice}</Text>
            <Text style={styles.tripStartedSubtitle}>
              Pulsa Mapa cuando estés listo
            </Text>
          </View>
        </View>
      ) : null}

      {isDriving ? (
        <View style={styles.drivingBanner}>
          <Text style={styles.drivingBannerText}>
            Grupo en movimiento: los cambios de líder, roles y salida están bloqueados por seguridad.
          </Text>
        </View>
      ) : null}

      {isArchived ? (
        <View style={styles.archivedBanner}>
          <Text style={styles.archivedBannerText}>
            Este grupo está archivado (solo lectura).
          </Text>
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

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        {/* 1. Invitations section (FR-009) */}
        {!isArchived ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Invitar compañeros</Text>
            <View style={styles.inviteRow}>
              <ActionPressable
                style={styles.inviteButton}
                onPress={() => setShowQrModal(true)}
                accessibilityRole="button"
              >
                <Text style={styles.inviteButtonText}>Mostrar QR</Text>
              </ActionPressable>
              <ActionPressable
                style={styles.inviteButton}
                onPress={() => void handleCopyLink()}
                accessibilityRole="button"
              >
                <Text style={styles.inviteButtonText}>
                  {copiedFeedback ? "¡Copiado!" : "Copiar enlace"}
                </Text>
              </ActionPressable>
              <ActionPressable
                style={styles.inviteButton}
                onPress={() => void handleShareLink()}
                accessibilityRole="button"
              >
                <Text style={styles.inviteButtonText}>Compartir</Text>
              </ActionPressable>
            </View>
          </View>
        ) : null}

        {/* 2. Current user role card: linked pilot (copilot) or vehicle + copilot (pilot) */}
        {selfMember && !isArchived && selfMember.is_copilot ? (
          <View style={styles.card}>
            <View style={styles.myVehicleHeader}>
              <View style={styles.myVehicleInfo}>
                <Text style={styles.sectionTitle}>Tu piloto (Copiloto)</Text>
                {selfLinkedPilot ? (
                  <Text style={styles.myVehicleName}>
                    {selfLinkedPilot.display_name}
                    {selfLinkedPilot.vehicle_model_name
                      ? ` · ${selfLinkedPilot.vehicle_model_name}`
                      : ""}
                  </Text>
                ) : (
                  <Text style={styles.myVehicleEmpty}>Sin piloto enlazado</Text>
                )}
              </View>
              <ActionPressable
                style={[styles.smallBtn, !canMutateOwnCopilot && styles.disabled]}
                disabled={!canMutateOwnCopilot}
                onPress={() => openPilotPickerForCopilot(selfMember)}
                accessibilityRole="button"
              >
                <Text style={styles.smallBtnText}>
                  {selfLinkedPilot ? "Cambiar" : "Elegir piloto"}
                </Text>
              </ActionPressable>
            </View>
            {selfLinkedPilot ? (
              <View style={styles.selfCopilotActions}>
                <ActionPressable
                  style={[styles.smallBtn, !canMutateOwnCopilot && styles.disabled]}
                  disabled={!canMutateOwnCopilot}
                  onPress={() => handleUnlinkCopilotFromPilot(selfMember)}
                  accessibilityRole="button"
                >
                  <Text style={styles.smallBtnText}>Desenlazar</Text>
                </ActionPressable>
              </View>
            ) : null}
          </View>
        ) : selfMember && !isArchived && onSelectGroupVehicle ? (
          <View style={styles.card}>
            <View style={styles.myVehicleHeader}>
              <View style={styles.myVehicleInfo}>
                <Text style={styles.sectionTitle}>Tu vehículo</Text>
                {selfVehicle ? (
                  <Text style={styles.myVehicleName}>
                    {selfVehicle.model_name} · {selfVehicle.tank_capacity_l} L ·{" "}
                    {selfVehicle.avg_consumption_l_100km} L/100 km
                  </Text>
                ) : selfMember.vehicle_model_name ? (
                  <Text style={styles.myVehicleName}>
                    {selfMember.vehicle_model_name}
                    {selfMember.avg_consumption_l_100km !== null
                      ? ` · ${selfMember.avg_consumption_l_100km} L/100 km`
                      : ""}
                  </Text>
                ) : (
                  <Text style={styles.myVehicleEmpty}>Sin vehículo seleccionado</Text>
                )}
              </View>
              <ActionPressable
                style={[styles.smallBtn, !canChangeVehicle && styles.disabled]}
                disabled={!canChangeVehicle}
                onPress={() => {
                  setIsFirstEntryVehiclePrompt(false);
                  setShowVehicleModal(true);
                }}
                accessibilityRole="button"
              >
                <Text style={styles.smallBtnText}>
                  {selfVehicle || selfMember.vehicle_model_name
                    ? "Cambiar"
                    : "Elegir"}
                </Text>
              </ActionPressable>
            </View>

            {selfMember.vehicle_id ? (
              <View style={styles.myCopilotDividerRow}>
                <View style={styles.myVehicleInfo}>
                  <Text style={styles.myCopilotLabel}>Tu copiloto</Text>
                  <Text
                    style={
                      selfLinkedCopilot ? styles.myVehicleName : styles.myVehicleEmpty
                    }
                  >
                    {selfLinkedCopilot
                      ? selfLinkedCopilot.display_name
                      : "Sin copiloto asignado"}
                  </Text>
                </View>
                {selfLinkedCopilot ? (
                  <ActionPressable
                    style={[styles.smallBtn, !canMutateOwnCopilot && styles.disabled]}
                    disabled={!canMutateOwnCopilot}
                    onPress={() => handleUnlinkCopilotFromPilot(selfLinkedCopilot)}
                    accessibilityRole="button"
                  >
                    <Text style={styles.smallBtnText}>Quitar</Text>
                  </ActionPressable>
                ) : (
                  <ActionPressable
                    style={[styles.smallBtn, !canMutateOwnCopilot && styles.disabled]}
                    disabled={!canMutateOwnCopilot}
                    onPress={handleOpenAssignMyCopilot}
                    accessibilityRole="button"
                  >
                    <Text style={styles.smallBtnText}>Asignar</Text>
                  </ActionPressable>
                )}
              </View>
            ) : null}
          </View>
        ) : null}

        {/* 3. Primary Map entry point & Group Preferences (rules) (FR-001, FR-011) */}
        <View style={styles.mapActionsRow}>
          <ActionPressable
            style={styles.mapButton}
            onPress={() => onOpenMap(groupId)}
            accessibilityRole="button"
          >
            <Text style={styles.mapButtonText}>Mapa</Text>
          </ActionPressable>
          <ActionPressable
            style={styles.settingsIconButton}
            onPress={() => setShowSettingsSheet(true)}
            accessibilityRole="button"
            accessibilityLabel="Preferencias del grupo"
          >
            <GearIcon color="#111827" size={22} />
          </ActionPressable>
        </View>

        {/* 4. Members panel (FR-010, FR-012..FR-015) */}
        <View style={styles.card}>
          <View style={styles.membersHeader}>
            <Text style={[styles.sectionTitle, styles.membersHeaderTitle]}>
              Integrantes ({lobbyMembers.length})
            </Text>
            {isLeader && !isArchived ? (
              <ActionPressable
                style={[styles.addMemberBtn, !canMutateRoles && styles.disabled]}
                disabled={!canMutateRoles}
                onPress={() => {
                  setNewSeatName("");
                  setNewSeatIsCopilot(false);
                  setShowAddSeatModal(true);
                }}
                accessibilityRole="button"
              >
                <Text style={styles.addMemberBtnText}>Añadir integrante</Text>
              </ActionPressable>
            ) : null}
          </View>

          {lobbyMembers.map((member) => {
            const isMemberLeader = member.role === "leader";
            const isUnclaimed = member.claim_status === "unclaimed";
            const hasVehicleTelemetry = member.avg_consumption_l_100km !== null;
            const linkedPilot =
              member.is_copilot && member.vehicle_id
                ? lobbyMembers.find(
                    (m) => !m.is_copilot && m.vehicle_id === member.vehicle_id,
                  ) ?? null
                : null;
            const linkedCopilot =
              !member.is_copilot && member.vehicle_id
                ? lobbyMembers.find(
                    (m) => m.is_copilot && m.vehicle_id === member.vehicle_id,
                  ) ?? null
                : null;
            const isPilotManagingThisCopilot = Boolean(
              !isLeader &&
                selfMember &&
                !selfMember.is_copilot &&
                selfMember.vehicle_id &&
                !isArchived &&
                !isMemberLeader &&
                member.is_copilot,
            );

            return (
              <View key={member.id} style={styles.memberRow}>
                <View style={styles.memberTop}>
                  <View style={[styles.colorDot, { backgroundColor: member.marker_color }]} />
                  <Text style={styles.memberName}>{member.display_name}</Text>

                  {isMemberLeader ? (
                    <Text style={[styles.badge, styles.leaderBadge]}>Líder</Text>
                  ) : null}
                  {member.is_copilot ? (
                    <Text style={[styles.badge, styles.copilotBadge]}>Copiloto</Text>
                  ) : (
                    <Text style={[styles.badge, styles.pilotBadge]}>Piloto</Text>
                  )}
                  {isUnclaimed ? (
                    <Text style={[styles.badge, styles.unclaimedBadge]}>Pendiente</Text>
                  ) : null}
                </View>

                {member.is_copilot ? (
                  <Text style={styles.telemetryText}>
                    {linkedPilot
                      ? `Piloto: ${linkedPilot.display_name}${
                          linkedPilot.vehicle_model_name
                            ? ` · ${linkedPilot.vehicle_model_name}`
                            : ""
                        }`
                      : "Sin piloto enlazado"}
                  </Text>
                ) : (
                  <Text style={styles.telemetryText}>
                    Consumo:{" "}
                    {hasVehicleTelemetry
                      ? `${member.avg_consumption_l_100km} L/100km`
                      : "No configurado"}
                    {member.vehicle_model_name ? ` · ${member.vehicle_model_name}` : ""}
                    {linkedCopilot ? ` · Copiloto: ${linkedCopilot.display_name}` : ""}
                  </Text>
                )}

                {member.is_copilot ? (
                  <Text style={styles.copilotNote}>
                    Solo lectura: no vota ni puede editar la ruta unilateralmente.
                  </Text>
                ) : null}

                {isLeader && !isArchived ? (
                  <View style={styles.memberActions}>
                    {isUnclaimed ? (
                      <>
                        {member.is_copilot ? (
                          <ActionPressable
                            style={[styles.smallBtn, !canMutateRoles && styles.disabled]}
                            disabled={!canMutateRoles}
                            onPress={() => openPilotPickerForCopilot(member)}
                            accessibilityRole="button"
                          >
                            <Text style={styles.smallBtnText}>
                              {linkedPilot ? "Cambiar piloto" : "Enlazar piloto"}
                            </Text>
                          </ActionPressable>
                        ) : null}
                        {member.is_copilot && linkedPilot ? (
                          <ActionPressable
                            style={[styles.smallBtn, !canMutateRoles && styles.disabled]}
                            disabled={!canMutateRoles}
                            onPress={() => handleUnlinkCopilotFromPilot(member)}
                            accessibilityRole="button"
                          >
                            <Text style={styles.smallBtnText}>Desenlazar</Text>
                          </ActionPressable>
                        ) : null}
                        <ActionPressable
                          style={[styles.smallDangerBtn, !canMutateRoles && styles.disabled]}
                          disabled={!canMutateRoles}
                          onPress={() => handleDeleteSeat(member)}
                          accessibilityRole="button"
                        >
                          <Text style={styles.smallDangerText}>Eliminar plaza</Text>
                        </ActionPressable>
                      </>
                    ) : !isMemberLeader ? (
                      <>
                        {!member.is_copilot ? (
                          <ActionPressable
                            style={[styles.smallBtn, !canMutateRoles && styles.disabled]}
                            disabled={!canMutateRoles}
                            onPress={() => handleTransferLeader(member)}
                            accessibilityRole="button"
                          >
                            <Text style={styles.smallBtnText}>Transferir liderazgo</Text>
                          </ActionPressable>
                        ) : null}
                        {member.is_copilot ? (
                          <ActionPressable
                            style={[styles.smallBtn, !canMutateRoles && styles.disabled]}
                            disabled={!canMutateRoles}
                            onPress={() => openPilotPickerForCopilot(member)}
                            accessibilityRole="button"
                          >
                            <Text style={styles.smallBtnText}>
                              {linkedPilot ? "Cambiar piloto" : "Enlazar piloto"}
                            </Text>
                          </ActionPressable>
                        ) : (
                          <ActionPressable
                            style={[styles.smallBtn, !canMutateRoles && styles.disabled]}
                            disabled={!canMutateRoles}
                            onPress={() => handleToggleCopilot(member)}
                            accessibilityRole="button"
                          >
                            <Text style={styles.smallBtnText}>Vincular Copiloto</Text>
                          </ActionPressable>
                        )}
                      </>
                    ) : null}
                  </View>
                ) : isPilotManagingThisCopilot ? (
                  <View style={styles.memberActions}>
                    {member.vehicle_id === selfMember?.vehicle_id ? (
                      <ActionPressable
                        style={[styles.smallBtn, !canMutateOwnCopilot && styles.disabled]}
                        disabled={!canMutateOwnCopilot}
                        onPress={() => handleUnlinkCopilotFromPilot(member)}
                        accessibilityRole="button"
                      >
                        <Text style={styles.smallBtnText}>Quitar de mi vehículo</Text>
                      </ActionPressable>
                    ) : member.vehicle_id === null ? (
                      <ActionPressable
                        style={[styles.smallBtn, !canMutateOwnCopilot && styles.disabled]}
                        disabled={!canMutateOwnCopilot}
                        onPress={() =>
                          void setMemberCopilot({
                            groupId,
                            memberId: member.id,
                            vehicleId: selfMember!.vehicle_id,
                            isCopilot: true,
                          })
                        }
                        accessibilityRole="button"
                      >
                        <Text style={styles.smallBtnText}>Asignar como mi copiloto</Text>
                      </ActionPressable>
                    ) : null}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>

        {group?.budget_note ? (
          <View style={styles.infoCard}>
            <Text style={styles.infoLabel}>Presupuesto orientativo (informativo)</Text>
            <Text style={styles.infoValue}>{group.budget_note}</Text>
          </View>
        ) : null}
      </ScrollView>

      {/* 5. Leave group anchored to bottom (FR-016, FR-017) */}
      {!isArchived ? (
        <View style={styles.footer}>
          <ActionPressable
            style={[styles.leaveButton, (isDriving || isMutatingRole) && styles.disabled]}
            disabled={isDriving || isMutatingRole}
            onPress={handleLeaveGroup}
            accessibilityRole="button"
          >
            <Text style={styles.leaveButtonText}>Salir del grupo</Text>
          </ActionPressable>
        </View>
      ) : null}

      {/* Add Member (unclaimed seat) Modal (FR-004) */}
      {showAddSeatModal ? (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setShowAddSeatModal(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.qrCard}>
              <Text style={styles.qrTitle}>Añadir integrante</Text>
              <Text style={styles.qrSubtitle}>
                Pre-registra una plaza pendiente para un compañero.
              </Text>
              <TextInput
                style={styles.modalSeatInput}
                value={newSeatName}
                onChangeText={setNewSeatName}
                placeholder="Alias del compañero"
                maxLength={80}
                editable={canMutateRoles}
                autoFocus
              />
              <View style={styles.seatRoleRow}>
                <ActionPressable
                  style={[
                    styles.seatRoleOption,
                    !newSeatIsCopilot && styles.seatRoleOptionPilotSelected,
                  ]}
                  onPress={() => setNewSeatIsCopilot(false)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: !newSeatIsCopilot }}
                >
                  <Text
                    style={[
                      styles.seatRoleOptionText,
                      !newSeatIsCopilot && styles.seatRoleOptionPilotText,
                    ]}
                  >
                    Piloto
                  </Text>
                </ActionPressable>
                <ActionPressable
                  style={[
                    styles.seatRoleOption,
                    newSeatIsCopilot && styles.seatRoleOptionCopilotSelected,
                  ]}
                  onPress={() => setNewSeatIsCopilot(true)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: newSeatIsCopilot }}
                >
                  <Text
                    style={[
                      styles.seatRoleOptionText,
                      newSeatIsCopilot && styles.seatRoleOptionCopilotText,
                    ]}
                  >
                    Copiloto
                  </Text>
                </ActionPressable>
              </View>
              <Text style={styles.seatRoleHint}>
                {newSeatIsCopilot
                  ? "Viajará junto a un piloto (sin vehículo propio)."
                  : "Conducirá su propio vehículo."}
              </Text>
              <View style={styles.vehicleModalActions}>
                <ActionPressable
                  style={styles.smallBtn}
                  onPress={() => setShowAddSeatModal(false)}
                  accessibilityRole="button"
                >
                  <Text style={styles.smallBtnText}>Cancelar</Text>
                </ActionPressable>
                <ActionPressable
                  style={[
                    styles.confirmVehicleBtn,
                    (!canMutateRoles || newSeatName.trim().length === 0) && styles.disabled,
                  ]}
                  disabled={!canMutateRoles || newSeatName.trim().length === 0}
                  onPress={() => void handleAddSeat()}
                  accessibilityRole="button"
                >
                  <Text style={styles.closeQrText}>Añadir</Text>
                </ActionPressable>
              </View>
            </View>
          </View>
        </Modal>
      ) : null}

      {/* QR Code Modal (FR-009) */}
      {showQrModal ? (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setShowQrModal(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.qrCard}>
              <Text style={styles.qrTitle}>Código QR del grupo</Text>
              <Text style={styles.qrSubtitle}>{group?.name ?? ""}</Text>
              <View style={styles.qrWrapper}>
                <QRCode value={inviteUrl} size={200} />
              </View>
              <Text style={styles.qrUrl}>{inviteUrl}</Text>
              <ActionPressable
                style={styles.closeQrBtn}
                onPress={() => setShowQrModal(false)}
                accessibilityRole="button"
              >
                <Text style={styles.closeQrText}>Cerrar</Text>
              </ActionPressable>
            </View>
          </View>
        </Modal>
      ) : null}

      {/* Copilot Vehicle Selector Modal (FR-014, individual copilot <-> pilot linking) */}
      {copilotTargetMember !== null ? (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setCopilotTargetMember(null)}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.qrCard}>
              <Text style={styles.qrTitle}>Enlazar con piloto</Text>
              <Text style={styles.qrSubtitle}>
                Selecciona el piloto para {copilotTargetMember.display_name}
              </Text>
              <View style={styles.vehicleList}>
                {availableVehicles.map((vehicle) => {
                  const selected = selectedCopilotVehicleId === vehicle.vehicleId;
                  const takenByOther =
                    vehicle.linkedCopilotId !== null &&
                    vehicle.linkedCopilotId !== copilotTargetMember.id;
                  return (
                    <ActionPressable
                      key={vehicle.vehicleId}
                      style={[
                        styles.vehicleOption,
                        selected && styles.vehicleOptionSelected,
                        takenByOther && styles.disabled,
                      ]}
                      disabled={takenByOther}
                      onPress={() => setSelectedCopilotVehicleId(vehicle.vehicleId)}
                      accessibilityRole="button"
                      accessibilityState={{ selected, disabled: takenByOther }}
                    >
                      <Text
                        style={[
                          styles.vehicleOptionText,
                          selected && styles.vehicleOptionTextSelected,
                        ]}
                      >
                        {vehicle.label}
                      </Text>
                      {takenByOther ? (
                        <Text style={styles.vehicleTakenHint}>
                          Ocupado ({vehicle.linkedCopilotName})
                        </Text>
                      ) : null}
                    </ActionPressable>
                  );
                })}
              </View>
              <View style={styles.vehicleModalActions}>
                <ActionPressable
                  style={styles.smallBtn}
                  onPress={() => setCopilotTargetMember(null)}
                  accessibilityRole="button"
                >
                  <Text style={styles.smallBtnText}>Cancelar</Text>
                </ActionPressable>
                <ActionPressable
                  style={[styles.confirmVehicleBtn, !selectedCopilotVehicleId && styles.disabled]}
                  disabled={!selectedCopilotVehicleId}
                  onPress={handleConfirmLinkCopilot}
                  accessibilityRole="button"
                >
                  <Text style={styles.closeQrText}>Confirmar</Text>
                </ActionPressable>
              </View>
            </View>
          </View>
        </Modal>
      ) : null}

      {/* Pilot Self-Assign Copilot Modal */}
      {showAssignMyCopilotModal ? (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setShowAssignMyCopilotModal(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.qrCard}>
              <Text style={styles.qrTitle}>Asignar mi copiloto</Text>
              <Text style={styles.qrSubtitle}>
                Elige quién viajará contigo en tu vehículo.
              </Text>
              <View style={styles.vehicleList}>
                {eligibleCopilotCandidates.map((candidate) => {
                  const selected = selectedMyCopilotMemberId === candidate.id;
                  const linkedElsewhere =
                    candidate.is_copilot &&
                    candidate.vehicle_id !== null &&
                    candidate.vehicle_id !== selfMember?.vehicle_id;
                  return (
                    <ActionPressable
                      key={candidate.id}
                      style={[
                        styles.vehicleOption,
                        selected && styles.vehicleOptionSelected,
                        linkedElsewhere && styles.disabled,
                      ]}
                      disabled={linkedElsewhere}
                      onPress={() => setSelectedMyCopilotMemberId(candidate.id)}
                      accessibilityRole="button"
                      accessibilityState={{ selected, disabled: linkedElsewhere }}
                    >
                      <Text
                        style={[
                          styles.vehicleOptionText,
                          selected && styles.vehicleOptionTextSelected,
                        ]}
                      >
                        {candidate.display_name}
                        {candidate.is_copilot ? " · Copiloto" : " · Piloto"}
                        {candidate.claim_status === "unclaimed" ? " (Pendiente)" : ""}
                      </Text>
                      {linkedElsewhere ? (
                        <Text style={styles.vehicleTakenHint}>
                          Ya enlazado con otro piloto
                        </Text>
                      ) : null}
                    </ActionPressable>
                  );
                })}
              </View>
              <View style={styles.vehicleModalActions}>
                <ActionPressable
                  style={styles.smallBtn}
                  onPress={() => setShowAssignMyCopilotModal(false)}
                  accessibilityRole="button"
                >
                  <Text style={styles.smallBtnText}>Cancelar</Text>
                </ActionPressable>
                <ActionPressable
                  style={[styles.confirmVehicleBtn, !selectedMyCopilotMemberId && styles.disabled]}
                  disabled={!selectedMyCopilotMemberId}
                  onPress={handleConfirmAssignMyCopilot}
                  accessibilityRole="button"
                >
                  <Text style={styles.closeQrText}>Confirmar</Text>
                </ActionPressable>
              </View>
            </View>
          </View>
        </Modal>
      ) : null}

      {/* Group Settings Sheet (FR-011, FR-020) */}
      {group ? (
        <GroupSettingsSheet
          visible={showSettingsSheet}
          group={group}
          isLeader={isLeader}
          onSave={(patch) => updateGroupSettings(group.id, patch)}
          onClose={() => setShowSettingsSheet(false)}
        />
      ) : null}

      {/* Group Vehicle Selector Modal (first entry & anytime change) */}
      {selfMember && onSelectGroupVehicle ? (
        <GroupVehicleSelectorModal
          visible={showVehicleModal}
          vehicles={vehicles}
          currentVehicleId={selfMember.vehicle_id ?? null}
          isFirstEntry={isFirstEntryVehiclePrompt}
          onSelectVehicle={(vehicle) => {
            setShowVehicleModal(false);
            setIsFirstEntryVehiclePrompt(false);
            onMarkVehiclePrompted?.(groupId);
            void onSelectGroupVehicle(groupId, selfMember.id, vehicle);
          }}
          onAddVehicle={() => {
            setShowVehicleModal(false);
            setIsFirstEntryVehiclePrompt(false);
            onMarkVehiclePrompted?.(groupId);
            onOpenAddVehicle?.(groupId);
          }}
          onSkipOrClear={() => {
            setShowVehicleModal(false);
            setIsFirstEntryVehiclePrompt(false);
            onMarkVehiclePrompted?.(groupId);
            void onSelectGroupVehicle(groupId, selfMember.id, null);
          }}
          onClose={() => {
            setShowVehicleModal(false);
            setIsFirstEntryVehiclePrompt(false);
          }}
        />
      ) : null}

      {onConfirmRefuel && onDismissRefuelPrompt ? (
        <RefuelPromptModal
          visible={refuelPromptVisible}
          stationName={refuelStationName}
          onDismiss={onDismissRefuelPrompt}
          onConfirm={onConfirmRefuel}
        />
      ) : null}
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
  headerIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#e5e7eb",
    alignItems: "center",
    justifyContent: "center",
  },
  headerSpacer: {
    width: 38,
    height: 38,
  },
  headerTitle: {
    flex: 1,
    textAlign: "center",
    fontSize: 18,
    fontWeight: "700",
    color: "#111827",
    marginHorizontal: 8,
  },
  drivingBanner: {
    backgroundColor: "#fef3c7",
    padding: 10,
    borderRadius: 8,
    marginBottom: 10,
  },
  tripStartedBanner: {
    backgroundColor: "#dbeafe",
    borderWidth: 1,
    borderColor: "#93c5fd",
    padding: 12,
    borderRadius: 10,
    marginBottom: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  tripStartedTextWrap: {
    flex: 1,
  },
  tripStartedTitle: {
    color: "#1e3a8a",
    fontSize: 14,
    fontWeight: "700",
  },
  tripStartedSubtitle: {
    color: "#1d4ed8",
    fontSize: 12,
    marginTop: 2,
  },
  drivingBannerText: {
    color: "#92400e",
    fontSize: 13,
  },
  archivedBanner: {
    backgroundColor: "#e5e7eb",
    padding: 10,
    borderRadius: 8,
    marginBottom: 10,
  },
  archivedBannerText: {
    color: "#374151",
    fontSize: 13,
    fontWeight: "600",
  },
  errorBanner: {
    backgroundColor: "#fee2e2",
    padding: 10,
    borderRadius: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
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
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 24,
    gap: 12,
  },
  infoCard: {
    backgroundColor: "#ffffff",
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: "#e5e7eb",
  },
  infoLabel: {
    fontSize: 12,
    color: "#6b7280",
  },
  infoValue: {
    fontSize: 15,
    fontWeight: "600",
    color: "#111827",
    marginTop: 2,
  },
  mapActionsRow: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: 10,
  },
  mapButton: {
    flex: 1,
    backgroundColor: "#1d4ed8",
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  mapButtonText: {
    color: "#ffffff",
    fontSize: 16,
    fontWeight: "700",
  },
  settingsIconButton: {
    flex: 1,
    borderRadius: 12,
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#d1d5db",
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  membersHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
    gap: 8,
  },
  membersHeaderTitle: {
    marginBottom: 0,
    flex: 1,
  },
  addMemberBtn: {
    backgroundColor: "#111827",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  addMemberBtnText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "600",
  },
  card: {
    backgroundColor: "#ffffff",
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: "#e5e7eb",
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: "#374151",
    marginBottom: 10,
  },
  myVehicleHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  myVehicleInfo: {
    flex: 1,
  },
  myVehicleName: {
    fontSize: 14,
    fontWeight: "600",
    color: "#111827",
  },
  myVehicleEmpty: {
    fontSize: 13,
    color: "#6b7280",
    fontStyle: "italic",
  },
  inviteRow: {
    flexDirection: "row",
    gap: 8,
  },
  inviteButton: {
    flex: 1,
    backgroundColor: "#f3f4f6",
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: "center",
  },
  inviteButtonText: {
    color: "#111827",
    fontWeight: "600",
    fontSize: 13,
  },
  memberRow: {
    borderTopWidth: 1,
    borderTopColor: "#f3f4f6",
    paddingVertical: 10,
  },
  memberTop: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
  },
  colorDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  memberName: {
    fontSize: 15,
    fontWeight: "600",
    color: "#111827",
  },
  badge: {
    fontSize: 11,
    fontWeight: "700",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
  },
  leaderBadge: {
    backgroundColor: "#dbeafe",
    color: "#1e40af",
  },
  pilotBadge: {
    backgroundColor: "#e0f2fe",
    color: "#0369a1",
  },
  copilotBadge: {
    backgroundColor: "#f3e8ff",
    color: "#6b21a8",
  },
  unclaimedBadge: {
    backgroundColor: "#fef3c7",
    color: "#92400e",
  },
  selfCopilotActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 10,
  },
  myCopilotDividerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    borderTopWidth: 1,
    borderTopColor: "#f3f4f6",
    marginTop: 12,
    paddingTop: 10,
  },
  myCopilotLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: "#6b7280",
    marginBottom: 2,
  },
  seatRoleRow: {
    flexDirection: "row",
    gap: 8,
    width: "100%",
    marginBottom: 8,
  },
  seatRoleOption: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#d1d5db",
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: "center",
    backgroundColor: "#ffffff",
  },
  seatRoleOptionPilotSelected: {
    borderColor: "#0369a1",
    backgroundColor: "#e0f2fe",
  },
  seatRoleOptionCopilotSelected: {
    borderColor: "#6b21a8",
    backgroundColor: "#f3e8ff",
  },
  seatRoleOptionText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#374151",
  },
  seatRoleOptionPilotText: {
    color: "#0369a1",
    fontWeight: "700",
  },
  seatRoleOptionCopilotText: {
    color: "#6b21a8",
    fontWeight: "700",
  },
  seatRoleHint: {
    fontSize: 12,
    color: "#6b7280",
    textAlign: "center",
    marginBottom: 14,
  },
  vehicleTakenHint: {
    fontSize: 11,
    color: "#9ca3af",
    marginTop: 2,
  },
  telemetryText: {
    marginTop: 4,
    fontSize: 13,
    color: "#4b5563",
  },
  copilotNote: {
    marginTop: 2,
    fontSize: 12,
    color: "#6b21a8",
  },
  memberActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 8,
  },
  smallBtn: {
    borderWidth: 1,
    borderColor: "#d1d5db",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  smallBtnText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#111827",
  },
  smallDangerBtn: {
    borderWidth: 1,
    borderColor: "#fca5a5",
    backgroundColor: "#fef2f2",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  smallDangerText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#991b1b",
  },
  modalSeatInput: {
    width: "100%",
    borderWidth: 1,
    borderColor: "#d1d5db",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    marginBottom: 16,
  },
  footer: {
    paddingTop: 10,
    paddingBottom: 24,
    borderTopWidth: 1,
    borderTopColor: "#e5e7eb",
    backgroundColor: "#f9fafb",
  },
  leaveButton: {
    borderWidth: 1,
    borderColor: "#fca5a5",
    backgroundColor: "#fef2f2",
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
  },
  leaveButtonText: {
    color: "#991b1b",
    fontWeight: "700",
    fontSize: 15,
  },
  disabled: {
    opacity: 0.45,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  qrCard: {
    backgroundColor: "#ffffff",
    borderRadius: 20,
    padding: 24,
    alignItems: "center",
    width: "100%",
    maxWidth: 340,
  },
  qrTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#111827",
  },
  qrSubtitle: {
    fontSize: 14,
    color: "#6b7280",
    marginTop: 2,
    marginBottom: 16,
  },
  qrWrapper: {
    padding: 12,
    backgroundColor: "#ffffff",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#e5e7eb",
  },
  qrUrl: {
    marginTop: 12,
    fontSize: 11,
    color: "#6b7280",
    textAlign: "center",
  },
  closeQrBtn: {
    marginTop: 16,
    backgroundColor: "#111827",
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 24,
  },
  closeQrText: {
    color: "#ffffff",
    fontWeight: "600",
  },
  vehicleList: {
    width: "100%",
    gap: 8,
    marginBottom: 16,
  },
  vehicleOption: {
    borderWidth: 1,
    borderColor: "#d1d5db",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  vehicleOptionSelected: {
    borderColor: "#111827",
    backgroundColor: "#f3f4f6",
  },
  vehicleOptionText: {
    fontSize: 14,
    color: "#374151",
  },
  vehicleOptionTextSelected: {
    fontWeight: "700",
    color: "#111827",
  },
  vehicleModalActions: {
    flexDirection: "row",
    gap: 10,
    width: "100%",
    justifyContent: "flex-end",
    alignItems: "center",
  },
  confirmVehicleBtn: {
    backgroundColor: "#111827",
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 18,
  },
});
