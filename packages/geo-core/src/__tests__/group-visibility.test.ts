import { describe, expect, it } from "vitest";
import {
  computeAntiOverlapOffsets,
  computeLaggingAlert,
  filterVisiblePeers,
} from "../group-visibility.ts";

describe("group-visibility", () => {
  it("culls peers behind self including the Leader, keeps off-route, drops hidden", () => {
    const peers = [
      { memberId: "leader-behind", progressSM: 900, isHiddenOnMap: false, isOffRoute: false },
      { memberId: "leader-equal", progressSM: 1000, isHiddenOnMap: false, isOffRoute: false },
      { memberId: "peer-ahead", progressSM: 1200, isHiddenOnMap: false, isOffRoute: false },
      { memberId: "peer-hidden-ahead", progressSM: 1500, isHiddenOnMap: true, isOffRoute: false },
      { memberId: "peer-off-route-behind", progressSM: 500, isHiddenOnMap: false, isOffRoute: true },
      { memberId: "peer-hidden-off-route", progressSM: 500, isHiddenOnMap: true, isOffRoute: true },
    ];

    const visible = filterVisiblePeers(1000, peers);
    expect(visible.map((p) => p.memberId)).toEqual(["peer-ahead", "peer-off-route-behind"]);
  });

  it("computes lagging alert by distance and excludes copilots/hidden/self", () => {
    const baseMembers = [
      {
        memberId: "l",
        displayName: "Leader",
        role: "leader" as const,
        isCopilot: false,
        isHiddenOnMap: false,
        isOffRoute: false,
        progressSM: 10_000,
        stoppedDurationSec: 0,
      },
      {
        memberId: "c",
        displayName: "Copilot",
        role: "member" as const,
        isCopilot: true,
        isHiddenOnMap: false,
        isOffRoute: false,
        progressSM: 1_000,
        stoppedDurationSec: 500,
      },
      {
        memberId: "h",
        displayName: "Hidden",
        role: "member" as const,
        isCopilot: false,
        isHiddenOnMap: true,
        isOffRoute: false,
        progressSM: 1_000,
        stoppedDurationSec: 500,
      },
    ];

    expect(
      computeLaggingAlert({ members: baseMembers, thresholdKm: 2 }),
    ).toBeNull();

    // Distance beyond threshold
    const distAlert = computeLaggingAlert({
      members: [
        ...baseMembers,
        {
          memberId: "p1",
          displayName: "Ana",
          role: "member",
          isCopilot: false,
          isHiddenOnMap: false,
          isOffRoute: false,
          progressSM: 7_500,
          stoppedDurationSec: 0,
        },
      ],
      thresholdKm: 2,
    });
    expect(distAlert?.memberId).toBe("p1");
    expect(distAlert?.reason).toBe("distance");
    expect(distAlert?.distanceBehindLeaderM).toBe(2_500);

    // Within threshold: no alert even if stopped
    const withinDistStopped = computeLaggingAlert({
      members: [
        ...baseMembers,
        {
          memberId: "p-stop",
          displayName: "Bea",
          role: "member",
          isCopilot: false,
          isHiddenOnMap: false,
          isOffRoute: false,
          progressSM: 9_500,
          stoppedDurationSec: 180,
        },
      ],
      thresholdKm: 2,
    });
    expect(withinDistStopped).toBeNull();

    // Trailing member selected by furthest distance behind leader
    const trailingAlert = computeLaggingAlert({
      members: [
        ...baseMembers,
        {
          memberId: "p-far",
          displayName: "Carlos",
          role: "member",
          isCopilot: false,
          isHiddenOnMap: false,
          isOffRoute: false,
          progressSM: 5_000,
          stoppedDurationSec: 0,
        },
        {
          memberId: "p-mid",
          displayName: "Bea",
          role: "member",
          isCopilot: false,
          isHiddenOnMap: false,
          isOffRoute: false,
          progressSM: 7_000,
          stoppedDurationSec: 180,
        },
      ],
      thresholdKm: 2,
    });
    expect(trailingAlert?.memberId).toBe("p-far");
    expect(trailingAlert?.reason).toBe("distance");

    // Distance omitted when leader is off-route
    const leaderOff = computeLaggingAlert({
      members: [
        { ...baseMembers[0]!, isOffRoute: true },
        {
          memberId: "p1",
          displayName: "Ana",
          role: "member",
          isCopilot: false,
          isHiddenOnMap: false,
          isOffRoute: false,
          progressSM: 5_000,
          stoppedDurationSec: 0,
        },
      ],
      thresholdKm: 2,
    });
    expect(leaderOff).toBeNull();
  });

  it("excludes selfMemberId from lagging alerts while keeping leader as distance reference", () => {
    const members = [
      {
        memberId: "fran",
        displayName: "Fran",
        role: "leader" as const,
        isCopilot: false,
        isHiddenOnMap: false,
        isOffRoute: false,
        progressSM: 10_000,
        stoppedDurationSec: 300,
      },
      {
        memberId: "ana",
        displayName: "Ana",
        role: "member" as const,
        isCopilot: false,
        isHiddenOnMap: false,
        isOffRoute: false,
        progressSM: 7_000,
        stoppedDurationSec: 0,
      },
    ];

    // On Fran's device: Ana is evaluated behind Fran (leader)
    const onFran = computeLaggingAlert({
      members,
      thresholdKm: 2,
      selfMemberId: "fran",
    });
    expect(onFran?.memberId).toBe("ana");
    expect(onFran?.reason).toBe("distance");
    expect(onFran?.distanceBehindLeaderM).toBe(3_000);

    // On Ana's device: Ana is excluded from lagging alerts against herself
    const onAna = computeLaggingAlert({
      members,
      thresholdKm: 2,
      selfMemberId: "ana",
    });
    expect(onAna).toBeNull();

    // When only self is present, no alert is emitted
    const onlySelf = computeLaggingAlert({
      members: [members[0]!],
      thresholdKm: 2,
      selfMemberId: "fran",
    });
    expect(onlySelf).toBeNull();
  });

  it("computes deterministic anti-overlap offsets only when peers are within 15 m", () => {
    const self = { lat: 36.5, lng: -4.6 };
    const peers = [
      { memberId: "close-to-self", lat: 36.50005, lng: -4.6 },
      { memberId: "far-away", lat: 36.51, lng: -4.6 },
    ];
    const offsets = computeAntiOverlapOffsets(peers, self);
    const close = offsets.get("close-to-self")!;
    expect(Math.hypot(close[0], close[1])).toBeGreaterThan(0);
    expect(offsets.get("far-away")).toEqual([0, 0]);
  });
});
