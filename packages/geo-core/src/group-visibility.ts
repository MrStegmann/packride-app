import { haversineDistanceMeters } from "./linear-referencing.ts";
import type { LatLng } from "./polyline.ts";

export interface PeerVisibilityInput {
  memberId: string;
  progressSM: number;
  isHiddenOnMap: boolean;
  isOffRoute: boolean;
}

export interface LaggingCandidate {
  memberId: string;
  displayName: string;
  role: "leader" | "member";
  isCopilot: boolean;
  isHiddenOnMap: boolean;
  isOffRoute: boolean;
  progressSM: number;
  stoppedDurationSec: number;
}

export interface LaggingInput {
  members: readonly LaggingCandidate[];
  thresholdKm: number;
  thresholdMin: number;
  selfMemberId?: string | null;
}

export interface LaggingAlertResult {
  memberId: string;
  displayName: string;
  reason: "distance" | "stopped" | "both";
  distanceBehindLeaderM: number;
  stoppedDurationSec: number;
}

const ANTI_OVERLAP_DISTANCE_M = 15;
const ANTI_OVERLAP_RADIUS_PX = 14;

/**
 * Filters visible remote peers for forward-only situational awareness (FR-010):
 * 1. Exclude `isHiddenOnMap === true`.
 * 2. Keep `isOffRoute === true` regardless of linear progress `s`.
 * 3. Otherwise keep only `progressSM > selfProgressSM` (including the Leader).
 */
export function filterVisiblePeers<T extends PeerVisibilityInput>(
  selfProgressSM: number,
  peers: readonly T[],
): T[] {
  return peers.filter((peer) => {
    if (peer.isHiddenOnMap) {
      return false;
    }
    if (peer.isOffRoute) {
      return true;
    }
    return peer.progressSM > selfProgressSM;
  });
}

/**
 * Computes the single peripheral lagging alert (FR-012):
 * - Excludes copilots and hidden members.
 * - Omits distance-based check if the Leader is hidden or off-route.
 * - Prioritizes `stopped` over `distance` when different members match; returns `both` when same.
 */
export function computeLaggingAlert(input: LaggingInput): LaggingAlertResult | null {
  const eligible = input.members.filter(
    (m) =>
      !m.isCopilot &&
      !m.isHiddenOnMap &&
      (!input.selfMemberId || m.memberId !== input.selfMemberId),
  );
  if (eligible.length === 0) {
    return null;
  }

  const leader = input.members.find((m) => m.role === "leader");
  const canEvaluateDistance = Boolean(leader && !leader.isHiddenOnMap && !leader.isOffRoute);
  const leaderS = leader?.progressSM ?? 0;
  const thresholdM = input.thresholdKm * 1000;
  const thresholdSec = input.thresholdMin * 60;

  let distanceCandidate: LaggingCandidate | null = null;
  if (canEvaluateDistance) {
    const sortedByProgress = [...eligible].sort((a, b) => a.progressSM - b.progressSM);
    const trailing = sortedByProgress[0];
    if (trailing && leaderS - trailing.progressSM > thresholdM) {
      distanceCandidate = trailing;
    }
  }

  const stoppedCandidates = eligible
    .filter((m) => m.stoppedDurationSec > thresholdSec)
    .sort((a, b) => a.progressSM - b.progressSM);
  const stoppedCandidate = stoppedCandidates[0] ?? null;

  if (!distanceCandidate && !stoppedCandidate) {
    return null;
  }

  if (distanceCandidate && stoppedCandidate && distanceCandidate.memberId === stoppedCandidate.memberId) {
    return {
      memberId: distanceCandidate.memberId,
      displayName: distanceCandidate.displayName,
      reason: "both",
      distanceBehindLeaderM: Math.max(0, leaderS - distanceCandidate.progressSM),
      stoppedDurationSec: stoppedCandidate.stoppedDurationSec,
    };
  }

  if (stoppedCandidate) {
    return {
      memberId: stoppedCandidate.memberId,
      displayName: stoppedCandidate.displayName,
      reason: "stopped",
      distanceBehindLeaderM: canEvaluateDistance
        ? Math.max(0, leaderS - stoppedCandidate.progressSM)
        : 0,
      stoppedDurationSec: stoppedCandidate.stoppedDurationSec,
    };
  }

  return {
    memberId: distanceCandidate!.memberId,
    displayName: distanceCandidate!.displayName,
    reason: "distance",
    distanceBehindLeaderM: Math.max(0, leaderS - distanceCandidate!.progressSM),
    stoppedDurationSec: distanceCandidate!.stoppedDurationSec,
  };
}

function hashMemberId(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

/**
 * Computes deterministic pixel offsets (`±14 px`) for peer markers that overlap (< 15 m)
 * with `self` or with another peer. `self` is never offset (`[0, 0]`).
 */
export function computeAntiOverlapOffsets(
  peers: readonly { memberId: string; lat: number; lng: number }[],
  selfPoint: LatLng,
): Map<string, [number, number]> {
  const offsets = new Map<string, [number, number]>();

  for (let i = 0; i < peers.length; i++) {
    const peer = peers[i]!;
    let overlaps = haversineDistanceMeters(peer, selfPoint) < ANTI_OVERLAP_DISTANCE_M;

    if (!overlaps) {
      for (let j = 0; j < peers.length; j++) {
        if (i === j) continue;
        if (haversineDistanceMeters(peer, peers[j]!) < ANTI_OVERLAP_DISTANCE_M) {
          overlaps = true;
          break;
        }
      }
    }

    if (overlaps) {
      const angleRad = ((hashMemberId(peer.memberId) % 8) / 8) * Math.PI * 2;
      const dx = Math.round(Math.cos(angleRad) * ANTI_OVERLAP_RADIUS_PX);
      const dy = Math.round(Math.sin(angleRad) * ANTI_OVERLAP_RADIUS_PX);
      offsets.set(peer.memberId, [dx, dy]);
    } else {
      offsets.set(peer.memberId, [0, 0]);
    }
  }

  return offsets;
}
