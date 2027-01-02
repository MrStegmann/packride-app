import { describe, expect, it, vi } from "vitest";

vi.mock("../../auth/services/supabase-client.ts", () => ({
  getSupabaseClient: () => ({}),
}));

import {
  DEFAULT_GROUP_SETTINGS,
  type GroupDTO,
  type GroupLobbyMemberDTO,
} from "@packride/shared-types";
import type { LocalRepository } from "../../sync/db/local-repository.ts";
import type {
  GroupRealtimeCallbacks,
  GroupRealtimeManager,
} from "../services/group-realtime.ts";
import {
  GroupServiceError,
  type GroupService,
} from "../services/group-service.ts";
import { createGroupStore } from "../store/use-group-store.ts";

const GROUP_ID = "550e8400-e29b-41d4-a716-446655440000";
const USER_1 = "11111111-1111-4111-8111-111111111111";
const USER_2 = "22222222-2222-4222-8222-222222222222";
const MEMBER_1 = "33333333-3333-4333-8333-333333333333";
const MEMBER_2 = "44444444-4444-4444-8444-444444444444";
const VEHICLE_1 = "55555555-5555-4555-8555-555555555555";
const NOW = "2026-12-30T12:00:00.000Z";

function makeGroup(overrides: Partial<GroupDTO> = {}): GroupDTO {
  return {
    id: GROUP_ID,
    name: "Ruta Pirineos",
    status: "planning",
    created_by: USER_1,
    leader_id: USER_1,
    budget_note: null,
    settings: {
      ...DEFAULT_GROUP_SETTINGS,
      default_poi_categories: [...DEFAULT_GROUP_SETTINGS.default_poi_categories],
    },
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function makeLobbyMember(overrides: Partial<GroupLobbyMemberDTO> = {}): GroupLobbyMemberDTO {
  return {
    id: MEMBER_1,
    group_id: GROUP_ID,
    user_id: USER_1,
    vehicle_id: null,
    display_name: "Alex",
    role: "leader",
    claim_status: "claimed",
    is_copilot: false,
    marker_color: "#E53935",
    is_hidden_on_map: false,
    joined_at: NOW,
    updated_at: NOW,
    vehicle_model_name: null,
    avg_consumption_l_100km: null,
    tank_capacity_l: null,
    initial_fuel_pct: null,
    ...overrides,
  };
}

function createMockDeps() {
  let lastCallbacks: GroupRealtimeCallbacks | null = null;
  const unsubscribeSpy = vi.fn();

  const localRepo = {
    listCachedGroups: vi.fn(async () => [] as GroupDTO[]),
    upsertCachedGroup: vi.fn(async () => undefined),
    replaceCachedGroups: vi.fn(async () => undefined),
    removeCachedGroup: vi.fn(async () => undefined),
    listCachedLobbyMembers: vi.fn(async () => [] as GroupLobbyMemberDTO[]),
    upsertCachedLobbyMember: vi.fn(async () => undefined),
    replaceGroupSnapshot: vi.fn(async () => undefined),
    removeCachedMember: vi.fn(async () => undefined),
  } as unknown as LocalRepository;

  const groupService: GroupService = {
    listGroups: vi.fn(async () => [makeGroup()]),
    getLobbyMembers: vi.fn(async () => [makeLobbyMember()]),
    createGroup: vi.fn(async () => ({
      group: makeGroup(),
      member: makeLobbyMember(),
    })),
    previewInvitation: vi.fn(async () => ({
      group_id: GROUP_ID,
      name: "Ruta Pirineos",
      status: "planning" as const,
      leader_display_name: "Alex",
      unclaimed_seats: [],
      is_already_member: false,
    })),
    joinGroup: vi.fn(async () => ({
      already_member: false,
      member: makeLobbyMember({ id: MEMBER_2, user_id: USER_2, role: "member" }),
    })),
    transferLeader: vi.fn(async () => ({
      group_id: GROUP_ID,
      previous_leader_id: USER_1,
      leader_id: USER_2,
    })),
    setMemberCopilot: vi.fn(async () => ({
      member: makeLobbyMember({ id: MEMBER_2, user_id: USER_2, role: "member", is_copilot: true }),
    })),
    setMemberVehicle: vi.fn(async (input) =>
      makeLobbyMember({ id: input.memberId, vehicle_id: input.vehicleId }),
    ),
    leaveGroup: vi.fn(async () => ({
      group_status: "planning" as const,
      new_leader_id: USER_2,
      archived: false,
    })),
    updateGroup: vi.fn(async (_id, patch) =>
      makeGroup({
        budget_note: patch.budget_note ?? null,
        settings: patch.settings ?? makeGroup().settings,
      }),
    ),
    addUnclaimedSeat: vi.fn(async ({ displayName, markerColor, isCopilot }) => ({
      id: MEMBER_2,
      group_id: GROUP_ID,
      user_id: null,
      vehicle_id: null,
      display_name: displayName,
      role: "member" as const,
      claim_status: "unclaimed" as const,
      is_copilot: isCopilot ?? false,
      marker_color: markerColor,
      is_hidden_on_map: false,
      joined_at: NOW,
      updated_at: NOW,
    })),
    deleteUnclaimedSeat: vi.fn(async () => undefined),
  };

  const realtimeManager: GroupRealtimeManager = {
    subscribe: vi.fn((_groupId, callbacks) => {
      lastCallbacks = callbacks;
      return { unsubscribe: unsubscribeSpy };
    }),
  };

  return {
    localRepo,
    groupService,
    realtimeManager,
    unsubscribeSpy,
    getLastCallbacks: () => lastCallbacks,
  };
}

describe("useGroupStore (FEAT-003)", () => {
  it("loads cached groups offline without calling remote listGroups", async () => {
    const deps = createMockDeps();
    const cached = [makeGroup({ name: "Offline Group" })];
    vi.mocked(deps.localRepo.listCachedGroups).mockResolvedValueOnce(cached);

    const store = createGroupStore(deps);
    await store.getState().loadGroups(false);

    expect(store.getState().isOffline).toBe(true);
    expect(store.getState().groups).toEqual(cached);
    expect(deps.groupService.listGroups).not.toHaveBeenCalled();
  });

  it("prevents duplicate group creation on rapid double-tap", async () => {
    const deps = createMockDeps();
    let resolveCreate: ((value: Awaited<ReturnType<GroupService["createGroup"]>>) => void) | null =
      null;
    vi.mocked(deps.groupService.createGroup).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve;
        }),
    );

    const store = createGroupStore(deps);
    const p1 = store.getState().createGroup({
      name: "Ruta Pirineos",
      leaderDisplayName: "Alex",
    });
    const p2 = store.getState().createGroup({
      name: "Ruta Pirineos",
      leaderDisplayName: "Alex",
    });

    expect(await p2).toBeNull();
    expect(deps.groupService.createGroup).toHaveBeenCalledTimes(1);

    resolveCreate!({ group: makeGroup(), member: makeLobbyMember() });
    const created = await p1;
    expect(created?.settings.stop_frequency_km).toBe(100);
    expect(store.getState().isCreatingGroup).toBe(false);
  });

  it("refreshes lobby on realtime callback and maps null avg_consumption_l_100km", async () => {
    const deps = createMockDeps();
    const store = createGroupStore(deps);

    await store.getState().openLobby(GROUP_ID);
    expect(store.getState().lobbyMembers[0]?.avg_consumption_l_100km).toBeNull();
    expect(deps.realtimeManager.subscribe).toHaveBeenCalledWith(
      GROUP_ID,
      expect.any(Object),
    );

    vi.mocked(deps.groupService.getLobbyMembers).mockResolvedValueOnce([
      makeLobbyMember(),
      makeLobbyMember({
        id: MEMBER_2,
        user_id: USER_2,
        display_name: "Marcos",
        role: "member",
      }),
    ]);

    deps.getLastCallbacks()?.onMemberChange();
    await new Promise((r) => setTimeout(r, 10));

    expect(store.getState().lobbyMembers).toHaveLength(2);
    store.getState().closeLobby();
    expect(deps.unsubscribeSpy).toHaveBeenCalledTimes(1);
  });

  it("adds and deletes unclaimed seats and updates group settings/budget_note", async () => {
    const deps = createMockDeps();
    const store = createGroupStore(deps);
    await store.getState().openLobby(GROUP_ID);

    expect(await store.getState().addUnclaimedSeat(GROUP_ID, "Marcos", true)).toBe(true);
    expect(
      store.getState().lobbyMembers.some((m) => m.display_name === "Marcos" && m.is_copilot),
    ).toBe(true);

    expect(await store.getState().deleteUnclaimedSeat(GROUP_ID, MEMBER_2)).toBe(true);
    expect(store.getState().lobbyMembers.some((m) => m.id === MEMBER_2)).toBe(false);

    const updated = await store.getState().updateGroupSettings(GROUP_ID, {
      budget_note: "50 €/día aprox.",
    });
    expect(updated).toBe(true);
    expect(store.getState().activeGroup?.budget_note).toBe("50 €/día aprox.");
  });

  it("allows transferLeader and setMemberCopilot when group status is driving (UI gates by GPS)", async () => {
    const deps = createMockDeps();
    vi.mocked(deps.groupService.listGroups).mockResolvedValue([makeGroup({ status: "driving" })]);
    const store = createGroupStore(deps);
    await store.getState().openLobby(GROUP_ID);

    expect(await store.getState().transferLeader(GROUP_ID, MEMBER_2)).toBe(true);
    expect(deps.groupService.transferLeader).toHaveBeenCalledWith({
      groupId: GROUP_ID,
      newLeaderMemberId: MEMBER_2,
    });

    expect(
      await store.getState().setMemberCopilot({
        groupId: GROUP_ID,
        memberId: MEMBER_2,
        vehicleId: VEHICLE_1,
        isCopilot: true,
      }),
    ).toBe(true);
    expect(deps.groupService.setMemberCopilot).toHaveBeenCalledWith({
      groupId: GROUP_ID,
      memberId: MEMBER_2,
      vehicleId: VEHICLE_1,
      isCopilot: true,
    });
  });

  it("surfaces LEADER_CHANGE_BLOCKED_DRIVING if server rejects role change", async () => {
    const deps = createMockDeps();
    const store = createGroupStore(deps);
    await store.getState().openLobby(GROUP_ID);

    vi.mocked(deps.groupService.transferLeader).mockRejectedValueOnce(
      new GroupServiceError("LEADER_CHANGE_BLOCKED_DRIVING", "Bloqueado."),
    );
    expect(await store.getState().transferLeader(GROUP_ID, MEMBER_2)).toBe(false);
    expect(store.getState().lastError?.code).toBe("LEADER_CHANGE_BLOCKED_DRIVING");
  });

  it("surfaces 403 FORBIDDEN_NOT_LEADER and 409 COPILOT_LIMIT_REACHED errors", async () => {
    const deps = createMockDeps();
    const store = createGroupStore(deps);
    await store.getState().openLobby(GROUP_ID);

    vi.mocked(deps.groupService.setMemberCopilot).mockRejectedValueOnce(
      new GroupServiceError("FORBIDDEN_NOT_LEADER", "Solo el líder."),
    );
    expect(
      await store.getState().setMemberCopilot({
        groupId: GROUP_ID,
        memberId: MEMBER_2,
        vehicleId: VEHICLE_1,
        isCopilot: true,
      }),
    ).toBe(false);
    expect(store.getState().lastError?.code).toBe("FORBIDDEN_NOT_LEADER");

    vi.mocked(deps.groupService.setMemberCopilot).mockRejectedValueOnce(
      new GroupServiceError("COPILOT_LIMIT_REACHED", "Ya existe un copiloto."),
    );
    expect(
      await store.getState().setMemberCopilot({
        groupId: GROUP_ID,
        memberId: MEMBER_2,
        vehicleId: VEHICLE_1,
        isCopilot: true,
      }),
    ).toBe(false);
    expect(store.getState().lastError?.code).toBe("COPILOT_LIMIT_REACHED");
  });

  it("handles leaveGroup succession, archival, and realtime unsubscribe", async () => {
    const deps = createMockDeps();
    const store = createGroupStore(deps);
    await store.getState().openLobby(GROUP_ID);

    vi.mocked(deps.groupService.leaveGroup).mockResolvedValueOnce({
      group_status: "archived",
      new_leader_id: null,
      archived: true,
    });

    const res = await store.getState().leaveGroup(GROUP_ID);
    expect(res).toEqual({ archived: true, left: true });
    expect(deps.unsubscribeSpy).toHaveBeenCalledTimes(1);
    expect(deps.localRepo.removeCachedGroup).toHaveBeenCalledWith(GROUP_ID);
    expect(store.getState().activeGroupId).toBeNull();
    expect(store.getState().groups).toHaveLength(0);
  });

  it("allows leaveGroup when group status is driving (UI gates by GPS)", async () => {
    const deps = createMockDeps();
    vi.mocked(deps.groupService.listGroups).mockResolvedValue([makeGroup({ status: "driving" })]);
    const store = createGroupStore(deps);
    await store.getState().openLobby(GROUP_ID);

    const res = await store.getState().leaveGroup(GROUP_ID);
    expect(res).toEqual({ archived: false, left: true });
    expect(deps.groupService.leaveGroup).toHaveBeenCalledWith(GROUP_ID);
  });

  it("deduplicates concurrent loadGroups calls and respects cooldown with force override", async () => {
    let clock = 1_000;
    const deps = createMockDeps();
    let resolveList: ((value: GroupDTO[]) => void) | null = null;
    vi.mocked(deps.groupService.listGroups).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveList = resolve;
        }),
    );

    const store = createGroupStore({ ...deps, now: () => clock });
    const p1 = store.getState().loadGroups(true);
    const p2 = store.getState().loadGroups(true);

    // Wait for listCachedGroups microtask so listGroups is invoked.
    await Promise.resolve();
    await Promise.resolve();

    resolveList!([makeGroup()]);
    await Promise.all([p1, p2]);
    expect(deps.groupService.listGroups).toHaveBeenCalledTimes(1);

    // Within 5 s cooldown: no remote fetch.
    clock += 2_000;
    await store.getState().loadGroups(true);
    expect(deps.groupService.listGroups).toHaveBeenCalledTimes(1);

    // Explicit force bypasses cooldown.
    await store.getState().loadGroups(true, { force: true });
    expect(deps.groupService.listGroups).toHaveBeenCalledTimes(2);

    // After cooldown expires: fetches again.
    clock += 6_000;
    await store.getState().loadGroups(true);
    expect(deps.groupService.listGroups).toHaveBeenCalledTimes(3);
  });
});
