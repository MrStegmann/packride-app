import {
  DEFAULT_GROUP_SETTINGS,
  MARKER_COLOR_PALETTE,
  type GroupDTO,
  type GroupInvitationPreviewDTO,
  type GroupLobbyMemberDTO,
  type GroupSettingsDTO,
  type MarkerColorHex,
  type VehicleProfileDTO,
} from "@packride/shared-types";
import { create } from "zustand";
import type { LocalRepository } from "../../sync/db/local-repository.ts";
import type {
  GroupRealtimeManager,
  GroupRealtimeSubscription,
} from "../services/group-realtime.ts";
import {
  GroupServiceError,
  type GroupService,
  type NormalizedGroupError,
} from "../services/group-service.ts";

const PALETTE_COLORS: readonly MarkerColorHex[] = Object.values(MARKER_COLOR_PALETTE);

export const LOAD_GROUPS_COOLDOWN_MS = 5_000;

export interface LoadGroupsOptions {
  force?: boolean;
}

export interface GroupStoreState {
  groups: GroupDTO[];
  isLoadingGroups: boolean;
  isOffline: boolean;
  isCreatingGroup: boolean;
  activeGroupId: string | null;
  activeGroup: GroupDTO | null;
  lobbyMembers: GroupLobbyMemberDTO[];
  membersByGroupId: Record<string, GroupLobbyMemberDTO[]>;
  isLoadingLobby: boolean;
  isMutatingRole: boolean;
  invitationPreview: GroupInvitationPreviewDTO | null;
  isLoadingPreview: boolean;
  pendingInviteGroupId: string | null;
  lastError: NormalizedGroupError | null;

  loadGroups(isOnline: boolean, options?: LoadGroupsOptions): Promise<void>;
  loadGroupMembers(groupId: string): Promise<GroupLobbyMemberDTO[]>;
  createGroup(input: {
    name: string;
    leaderDisplayName: string;
    vehicleId?: string | null;
    budgetNote?: string | null;
  }): Promise<GroupDTO | null>;
  openLobby(groupId: string): Promise<void>;
  closeLobby(): void;
  refreshLobby(groupId: string): Promise<void>;
  updateGroupSettings(
    groupId: string,
    patch: { name?: string; settings?: GroupSettingsDTO; budget_note?: string | null },
  ): Promise<boolean>;
  addUnclaimedSeat(groupId: string, displayName: string, isCopilot?: boolean): Promise<boolean>;
  deleteUnclaimedSeat(groupId: string, memberId: string): Promise<boolean>;
  setPendingInviteGroupId(groupId: string | null): void;
  loadInvitationPreview(groupId: string): Promise<GroupInvitationPreviewDTO | null>;
  clearInvitationPreview(): void;
  joinGroup(input: {
    groupId: string;
    displayName: string;
    claimMemberId?: string | null;
    vehicleId?: string | null;
    isCopilot?: boolean | null;
  }): Promise<boolean>;
  transferLeader(groupId: string, newLeaderMemberId: string): Promise<boolean>;
  setMemberCopilot(input: {
    groupId: string;
    memberId: string;
    vehicleId?: string | null;
    isCopilot: boolean;
  }): Promise<boolean>;
  setMemberVehicle(input: {
    groupId: string;
    memberId: string;
    vehicleId: string | null;
    vehicle?: VehicleProfileDTO | null;
  }): Promise<boolean>;
  leaveGroup(groupId: string): Promise<{ archived: boolean; left: boolean }>;
  clearError(): void;
}

export interface CreateGroupStoreDeps {
  groupService: GroupService;
  localRepo: LocalRepository;
  realtimeManager: GroupRealtimeManager;
  now?: () => number;
}

function toNormalizedError(error: unknown): NormalizedGroupError {
  if (error instanceof GroupServiceError) {
    return { code: error.code, message: error.message, details: error.details };
  }
  const message = error instanceof Error ? error.message : "Error inesperado en grupos.";
  if (/supabaseUrl is required|supabaseKey is required/i.test(message)) {
    return {
      code: "VALIDATION_ERROR",
      message:
        "El servicio en la nube no está configurado. Define EXPO_PUBLIC_SUPABASE_URL y EXPO_PUBLIC_SUPABASE_ANON_KEY para crear grupos.",
      details: {},
    };
  }
  return {
    code: "VALIDATION_ERROR",
    message,
    details: {},
  };
}

export function createGroupStore(deps: CreateGroupStoreDeps) {
  let activeSubscription: GroupRealtimeSubscription | null = null;
  let inFlightLoadGroups: Promise<void> | null = null;
  let lastGroupsLoadedAt = 0;
  let lastLoadedOnline: boolean | null = null;
  const now = deps.now ?? (() => Date.now());

  function unsubscribeActive() {
    if (activeSubscription) {
      activeSubscription.unsubscribe();
      activeSubscription = null;
    }
  }

  return create<GroupStoreState>((set, get) => ({
    groups: [],
    isLoadingGroups: false,
    isOffline: false,
    isCreatingGroup: false,
    activeGroupId: null,
    activeGroup: null,
    lobbyMembers: [],
    membersByGroupId: {},
    isLoadingLobby: false,
    isMutatingRole: false,
    invitationPreview: null,
    isLoadingPreview: false,
    pendingInviteGroupId: null,
    lastError: null,

    async loadGroups(isOnline: boolean, options?: LoadGroupsOptions) {
      const force = Boolean(options?.force);

      if (inFlightLoadGroups && !force) {
        return inFlightLoadGroups;
      }

      if (
        !force &&
        lastGroupsLoadedAt > 0 &&
        lastLoadedOnline === isOnline &&
        now() - lastGroupsLoadedAt < LOAD_GROUPS_COOLDOWN_MS
      ) {
        return;
      }

      let task: Promise<void> | null = null;
      task = (async () => {
        set({ isLoadingGroups: true, isOffline: !isOnline, lastError: null });
        try {
          // 1. Always render cached groups immediately (offline-first, FR-001/FR-002).
          const cached = await deps.localRepo.listCachedGroups();
          set({ groups: cached });

          if (!isOnline) {
            lastGroupsLoadedAt = now();
            lastLoadedOnline = false;
            set({ isLoadingGroups: false, isOffline: true });
            return;
          }

          // 2. Sync fresh list from Supabase when online.
          const remote = await deps.groupService.listGroups();
          await deps.localRepo.replaceCachedGroups(remote);
          lastGroupsLoadedAt = now();
          lastLoadedOnline = true;
          set({ groups: remote, isOffline: false, isLoadingGroups: false });
        } catch {
          // Fall back gracefully to local cache on network error.
          set({ isOffline: true, isLoadingGroups: false });
        } finally {
          if (inFlightLoadGroups === task) {
            inFlightLoadGroups = null;
          }
        }
      })();

      inFlightLoadGroups = task;
      return task;
    },

    async createGroup(input) {
      // Double-tap protection lock (FR-003, SC-001).
      if (get().isCreatingGroup) {
        return null;
      }

      set({ isCreatingGroup: true, lastError: null });
      try {
        const result = await deps.groupService.createGroup({
          name: input.name,
          leaderDisplayName: input.leaderDisplayName,
          vehicleId: input.vehicleId ?? null,
          budgetNote: input.budgetNote ?? null,
        });

        const groupWithDefaults: GroupDTO = {
          ...result.group,
          settings: {
            ...DEFAULT_GROUP_SETTINGS,
            ...result.group.settings,
            default_poi_categories: [
              ...(result.group.settings.default_poi_categories ??
                DEFAULT_GROUP_SETTINGS.default_poi_categories),
            ],
          },
        };

        const memberLobby: GroupLobbyMemberDTO = {
          ...result.member,
          vehicle_model_name: null,
          avg_consumption_l_100km: null,
          tank_capacity_l: null,
          initial_fuel_pct: null,
        };

        await deps.localRepo.replaceGroupSnapshot(groupWithDefaults, [memberLobby]);

        const nextGroups = [
          groupWithDefaults,
          ...get().groups.filter((g) => g.id !== groupWithDefaults.id),
        ];

        set((state) => ({
          groups: nextGroups,
          activeGroupId: groupWithDefaults.id,
          activeGroup: groupWithDefaults,
          lobbyMembers: [memberLobby],
          membersByGroupId: {
            ...state.membersByGroupId,
            [groupWithDefaults.id]: [memberLobby],
          },
          isCreatingGroup: false,
        }));

        return groupWithDefaults;
      } catch (error) {
        set({
          isCreatingGroup: false,
          lastError: toNormalizedError(error),
        });
        return null;
      }
    },

    async loadGroupMembers(groupId: string) {
      let fallbackMembers = get().membersByGroupId[groupId] ?? [];
      if (fallbackMembers.length === 0) {
        try {
          const cachedMembers = await deps.localRepo.listCachedLobbyMembers(groupId);
          if (cachedMembers.length > 0) {
            fallbackMembers = cachedMembers;
            set((state) => ({
              membersByGroupId: {
                ...state.membersByGroupId,
                [groupId]: cachedMembers,
              },
            }));
          }
        } catch {
          // Ignore cache read errors and continue with remote fetch.
        }
      }

      try {
        const members = await deps.groupService.getLobbyMembers(groupId);
        const currentGroup = get().groups.find((g) => g.id === groupId) ?? null;
        if (currentGroup) {
          await deps.localRepo.replaceGroupSnapshot(currentGroup, members);
        }
        set((state) => ({
          membersByGroupId: {
            ...state.membersByGroupId,
            [groupId]: members,
          },
          lobbyMembers:
            state.activeGroupId === groupId ? members : state.lobbyMembers,
        }));
        return members;
      } catch {
        return fallbackMembers;
      }
    },

    async openLobby(groupId: string) {
      unsubscribeActive();

      const existingGroup = get().groups.find((g) => g.id === groupId) ?? null;
      set({
        activeGroupId: groupId,
        activeGroup: existingGroup,
        isLoadingLobby: true,
        lastError: null,
      });

      // Hydrate immediately from local cache.
      try {
        const cachedMembers = await deps.localRepo.listCachedLobbyMembers(groupId);
        if (cachedMembers.length > 0) {
          set((state) => ({
            lobbyMembers: cachedMembers,
            membersByGroupId: {
              ...state.membersByGroupId,
              [groupId]: cachedMembers,
            },
          }));
        }
      } catch {
        // Ignore cache read error and continue with network refresh.
      }

      await get().refreshLobby(groupId);

      // Subscribe to Postgres Changes channel `group:{group_id}:state`.
      activeSubscription = deps.realtimeManager.subscribe(groupId, {
        onGroupChange: () => {
          void get().refreshLobby(groupId);
        },
        onMemberChange: () => {
          void get().refreshLobby(groupId);
        },
      });
    },

    closeLobby() {
      unsubscribeActive();
      set({
        activeGroupId: null,
        activeGroup: null,
        lobbyMembers: [],
        isLoadingLobby: false,
      });
    },

    async refreshLobby(groupId: string) {
      try {
        const [groups, members] = await Promise.all([
          deps.groupService.listGroups(),
          deps.groupService.getLobbyMembers(groupId),
        ]);

        await deps.localRepo.replaceCachedGroups(groups);
        const currentGroup = groups.find((g) => g.id === groupId) ?? get().activeGroup;

        if (currentGroup) {
          await deps.localRepo.replaceGroupSnapshot(currentGroup, members);
        }

        if (get().activeGroupId === groupId) {
          set((state) => ({
            groups,
            activeGroup: currentGroup,
            lobbyMembers: members,
            membersByGroupId: {
              ...state.membersByGroupId,
              [groupId]: members,
            },
            isLoadingLobby: false,
            isOffline: false,
          }));
        } else {
          set((state) => ({
            groups,
            membersByGroupId: {
              ...state.membersByGroupId,
              [groupId]: members,
            },
            isOffline: false,
          }));
        }
      } catch (error) {
        set({
          isLoadingLobby: false,
          lastError: toNormalizedError(error),
        });
      }
    },

    async updateGroupSettings(groupId, patch) {
      set({ lastError: null });
      try {
        const updated = await deps.groupService.updateGroup(groupId, patch);
        await deps.localRepo.upsertCachedGroup(updated);
        set((state) => ({
          groups: state.groups.map((g) => (g.id === updated.id ? updated : g)),
          activeGroup: state.activeGroupId === updated.id ? updated : state.activeGroup,
        }));
        return true;
      } catch (error) {
        set({ lastError: toNormalizedError(error) });
        return false;
      }
    },

    async addUnclaimedSeat(groupId: string, displayName: string, isCopilot = false) {
      set({ lastError: null });
      try {
        const color: MarkerColorHex =
          PALETTE_COLORS[get().lobbyMembers.length % PALETTE_COLORS.length] ?? "#E53935";
        const member = await deps.groupService.addUnclaimedSeat({
          groupId,
          displayName,
          markerColor: color,
          isCopilot,
        });
        const lobbyMember: GroupLobbyMemberDTO = {
          ...member,
          vehicle_model_name: null,
          avg_consumption_l_100km: null,
          tank_capacity_l: null,
          initial_fuel_pct: null,
        };
        await deps.localRepo.upsertCachedLobbyMember(lobbyMember);
        set((state) => {
          const nextMembers = [...state.lobbyMembers, lobbyMember];
          return {
            lobbyMembers: nextMembers,
            membersByGroupId: {
              ...state.membersByGroupId,
              [groupId]: [
                ...(state.membersByGroupId[groupId] ?? state.lobbyMembers),
                lobbyMember,
              ],
            },
          };
        });
        return true;
      } catch (error) {
        set({ lastError: toNormalizedError(error) });
        return false;
      }
    },

    async deleteUnclaimedSeat(groupId: string, memberId: string) {
      set({ lastError: null });
      try {
        await deps.groupService.deleteUnclaimedSeat(memberId);
        await deps.localRepo.removeCachedMember(memberId);
        set((state) => ({
          lobbyMembers:
            state.activeGroupId === groupId
              ? state.lobbyMembers.filter((m) => m.id !== memberId)
              : state.lobbyMembers,
          membersByGroupId: state.membersByGroupId[groupId]
            ? {
                ...state.membersByGroupId,
                [groupId]: state.membersByGroupId[groupId]!.filter(
                  (m) => m.id !== memberId,
                ),
              }
            : state.membersByGroupId,
        }));
        return true;
      } catch (error) {
        set({ lastError: toNormalizedError(error) });
        return false;
      }
    },

    setPendingInviteGroupId(groupId: string | null) {
      set({ pendingInviteGroupId: groupId });
    },

    async loadInvitationPreview(groupId: string) {
      set({ isLoadingPreview: true, lastError: null });
      try {
        const preview = await deps.groupService.previewInvitation(groupId);
        set({ invitationPreview: preview, isLoadingPreview: false });
        return preview;
      } catch (error) {
        set({
          invitationPreview: null,
          isLoadingPreview: false,
          lastError: toNormalizedError(error),
        });
        return null;
      }
    },

    clearInvitationPreview() {
      set({ invitationPreview: null, isLoadingPreview: false });
    },

    async joinGroup(input) {
      set({ lastError: null });
      try {
        await deps.groupService.joinGroup(input);
        set({ invitationPreview: null, pendingInviteGroupId: null });
        await get().openLobby(input.groupId);
        return true;
      } catch (error) {
        set({ lastError: toNormalizedError(error) });
        return false;
      }
    },

    async transferLeader(groupId: string, newLeaderMemberId: string) {
      set({ isMutatingRole: true, lastError: null });
      try {
        await deps.groupService.transferLeader({ groupId, newLeaderMemberId });
        await get().refreshLobby(groupId);
        set({ isMutatingRole: false });
        return true;
      } catch (error) {
        set({ isMutatingRole: false, lastError: toNormalizedError(error) });
        return false;
      }
    },

    async setMemberCopilot(input) {
      set({ isMutatingRole: true, lastError: null });
      try {
        await deps.groupService.setMemberCopilot(input);
        await get().refreshLobby(input.groupId);
        set({ isMutatingRole: false });
        return true;
      } catch (error) {
        set({ isMutatingRole: false, lastError: toNormalizedError(error) });
        return false;
      }
    },

    async setMemberVehicle(input) {
      set({ lastError: null });
      try {
        await deps.groupService.setMemberVehicle(input);
        await get().refreshLobby(input.groupId);
        return true;
      } catch (error) {
        set({ lastError: toNormalizedError(error) });
        return false;
      }
    },

    async leaveGroup(groupId: string) {
      set({ isMutatingRole: true, lastError: null });
      try {
        const res = await deps.groupService.leaveGroup(groupId);
        unsubscribeActive();
        await deps.localRepo.removeCachedGroup(groupId);
        set((state) => {
          const nextMembersByGroup = { ...state.membersByGroupId };
          delete nextMembersByGroup[groupId];
          return {
            groups: state.groups.filter((g) => g.id !== groupId),
            activeGroupId: state.activeGroupId === groupId ? null : state.activeGroupId,
            activeGroup: state.activeGroupId === groupId ? null : state.activeGroup,
            lobbyMembers: state.activeGroupId === groupId ? [] : state.lobbyMembers,
            membersByGroupId: nextMembersByGroup,
            isMutatingRole: false,
          };
        });
        return { archived: res.archived, left: true };
      } catch (error) {
        set({ isMutatingRole: false, lastError: toNormalizedError(error) });
        return { archived: false, left: false };
      }
    },

    clearError() {
      set({ lastError: null });
    },
  }));
}
