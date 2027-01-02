import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type {
  PoiCategory,
  StopProposalDTO,
  StopVoteDTO,
  VoteTallyDTO,
  VoteValue,
} from "@packride/shared-types";

const TERMINAL_AUTO_DISMISS_MS = 5_000;
const EXPIRY_NUDGE_GRACE_MS = 250;

const CATEGORY_LABELS: Record<PoiCategory, string> = {
  fuel: "Gasolinera",
  rest_area: "Descanso",
  restaurant: "Restaurante",
  lodging: "Alojamiento",
  tourism: "Turismo",
};

export interface StopProposalCardProps {
  proposal: StopProposalDTO;
  proposerName?: string | null;
  votesByMember: Record<string, StopVoteDTO>;
  tally: VoteTallyDTO | null;
  isSubmitting: boolean;
  isCopilot: boolean;
  currentMemberId: string | null;
  onVote: (proposalId: string, vote: VoteValue) => void;
  onExpire: (proposalId: string) => void;
  onDismiss?: () => void;
}

function getStatusBanner(status: StopProposalDTO["status"]): {
  title: string;
  accent: string;
} {
  switch (status) {
    case "approved":
      return { title: "Parada aprobada", accent: "#22C55E" };
    case "expired_approved":
      return { title: "Parada aprobada por expiración", accent: "#22C55E" };
    case "rejected":
      return { title: "Parada rechazada", accent: "#EF4444" };
    case "expired_rejected":
      return { title: "Parada rechazada por expiración", accent: "#EF4444" };
    default:
      return { title: "Propuesta de parada", accent: "#3B82F6" };
  }
}

/**
 * Floating stop-consensus voting card shown during an active group proposal
 * (FEAT-008). Does not compute quorum client-side — displays server-authoritative
 * status, vote counts, and a clock-skew-adjusted countdown timer.
 *
 * Safety invariant: drivers are never asked to manually retry a failed route
 * recalculation. The server retries automatically (3 attempts); if it still
 * fails, the stop is silently dismissed without modifying the route.
 */
export function StopProposalCard({
  proposal,
  proposerName,
  votesByMember,
  tally,
  isSubmitting,
  isCopilot,
  currentMemberId,
  onVote,
  onExpire,
  onDismiss,
}: StopProposalCardProps) {
  const isPending = proposal.status === "pending";
  const isApproved =
    proposal.status === "approved" || proposal.status === "expired_approved";
  const hasRecalcFailure = isApproved && proposal.recalc_status === "failed";
  const isProposer =
    Boolean(currentMemberId) &&
    currentMemberId === proposal.proposed_by_member_id;

  const [nowMs, setNowMs] = useState(() => Date.now());
  const nudgedProposalIdRef = useRef<string | null>(null);
  const skewRef = useRef<{ proposalId: string; offsetMs: number }>({
    proposalId: "",
    offsetMs: 0,
  });

  // Detect forward clock skew (device clock behind server UTC) once per proposal
  // so the countdown does not still show ~5s remaining when the server expires it.
  const effectiveExpiresAtMs = useMemo(() => {
    const rawExpiresMs = Date.parse(proposal.expires_at);
    if (!Number.isFinite(rawExpiresMs)) {
      return rawExpiresMs;
    }
    if (skewRef.current.proposalId !== proposal.id) {
      const createdMs = Date.parse(proposal.created_at);
      const localNow = Date.now();
      const offsetMs =
        Number.isFinite(createdMs) && createdMs > localNow
          ? createdMs - localNow
          : 0;
      skewRef.current = { proposalId: proposal.id, offsetMs };
    }
    return rawExpiresMs - skewRef.current.offsetMs;
  }, [proposal.id, proposal.created_at, proposal.expires_at]);

  // Silently dismiss without noise when automatic route retries are exhausted.
  useEffect(() => {
    if (hasRecalcFailure && onDismiss) {
      onDismiss();
    }
  }, [hasRecalcFailure, onDismiss]);

  // Countdown tick while pending
  useEffect(() => {
    if (!isPending) {
      return;
    }
    setNowMs(Date.now());
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 250);
    return () => clearInterval(interval);
  }, [isPending, proposal.id]);

  // Idempotent expiry nudge once effectiveExpiresAtMs passes (+ grace period)
  useEffect(() => {
    if (!isPending || !Number.isFinite(effectiveExpiresAtMs)) {
      return;
    }
    if (nudgedProposalIdRef.current === proposal.id) {
      return;
    }
    const remaining = effectiveExpiresAtMs + EXPIRY_NUDGE_GRACE_MS - Date.now();
    if (remaining <= 0) {
      nudgedProposalIdRef.current = proposal.id;
      onExpire(proposal.id);
      return;
    }
    const timer = setTimeout(() => {
      if (nudgedProposalIdRef.current !== proposal.id) {
        nudgedProposalIdRef.current = proposal.id;
        onExpire(proposal.id);
      }
    }, remaining);
    return () => clearTimeout(timer);
  }, [isPending, effectiveExpiresAtMs, proposal.id, onExpire]);

  // Auto-dismiss terminal cards cleanly
  useEffect(() => {
    if (isPending || hasRecalcFailure || !onDismiss) {
      return;
    }
    const timer = setTimeout(onDismiss, TERMINAL_AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [isPending, hasRecalcFailure, proposal.id, onDismiss]);

  const remainingSec = Number.isFinite(effectiveExpiresAtMs)
    ? Math.max(0, Math.ceil((effectiveExpiresAtMs - nowMs) / 1000))
    : 0;

  const { yesCount, noCount } = useMemo(() => {
    if (tally && tally.eligible_voters_count === proposal.eligible_voters_count) {
      return { yesCount: tally.yes_count, noCount: tally.no_count };
    }
    let yes = 0;
    let no = 0;
    for (const v of Object.values(votesByMember)) {
      if (v.proposal_id !== proposal.id) continue;
      if (v.vote === "yes") yes += 1;
      else no += 1;
    }
    return { yesCount: yes, noCount: no };
  }, [tally, votesByMember, proposal.id, proposal.eligible_voters_count]);

  if (hasRecalcFailure) {
    return null;
  }

  const myVote = currentMemberId
    ? votesByMember[currentMemberId]?.vote ?? null
    : null;

  const statusMeta = getStatusBanner(proposal.status);
  const categoryLabel = CATEGORY_LABELS[proposal.category] ?? proposal.category;
  const exitKm = (proposal.exit_s_m / 1000).toFixed(1);
  const displayProposer = proposerName?.trim() || "Un piloto";
  const proposalHeadline = `${displayProposer} propone parar en ${categoryLabel} a ${exitKm}km`;
  const countsLine = `Sí ${yesCount} | No ${noCount}`;

  return (
    <View
      style={[styles.container, { borderColor: statusMeta.accent }]}
      accessibilityRole="alert"
    >
      <View style={styles.headerRow}>
        <View style={styles.titleBlock}>
          {!isPending ? (
            <Text style={[styles.statusText, { color: statusMeta.accent }]}>
              {statusMeta.title}
            </Text>
          ) : null}
          <Text style={styles.stopLabel} numberOfLines={2}>
            {proposalHeadline}
          </Text>
          <Text style={styles.metaText}>{countsLine}</Text>
        </View>

        {isPending ? (
          <View style={styles.timerBadge}>
            <Text style={styles.timerText}>{remainingSec}s</Text>
          </View>
        ) : onDismiss ? (
          <Pressable
            onPress={onDismiss}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Cerrar aviso"
          >
            <Text style={styles.dismissText}>✕</Text>
          </Pressable>
        ) : null}
      </View>

      {isPending && !isProposer ? (
        isCopilot ? (
          <Text style={styles.copilotNote}>
            Solo los conductores pueden votar en las propuestas de parada.
          </Text>
        ) : (
          <View style={styles.actionsRow}>
            <Pressable
              style={[
                styles.voteBtn,
                styles.voteYesBtn,
                myVote === "yes" && styles.voteBtnSelected,
                isSubmitting && styles.voteBtnDisabled,
              ]}
              disabled={isSubmitting}
              onPress={() => onVote(proposal.id, "yes")}
              accessibilityRole="button"
              accessibilityLabel={`Votar sí para parar en ${proposal.label}`}
            >
              <Text style={styles.voteBtnText}>
                {myVote === "yes" ? "Sí ✓" : "Sí"}
              </Text>
            </Pressable>

            <Pressable
              style={[
                styles.voteBtn,
                styles.voteNoBtn,
                myVote === "no" && styles.voteBtnSelected,
                isSubmitting && styles.voteBtnDisabled,
              ]}
              disabled={isSubmitting}
              onPress={() => onVote(proposal.id, "no")}
              accessibilityRole="button"
              accessibilityLabel={`Votar no para parar en ${proposal.label}`}
            >
              <Text style={styles.voteBtnText}>
                {myVote === "no" ? "No ✓" : "No"}
              </Text>
            </Pressable>
          </View>
        )
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignSelf: "center",
    width: "100%",
    maxWidth: 520,
    backgroundColor: "rgba(15, 23, 42, 0.96)",
    borderRadius: 14,
    borderWidth: 1.5,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 10,
  },
  titleBlock: {
    flex: 1,
    gap: 2,
  },
  statusText: {
    fontSize: 12,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  stopLabel: {
    color: "#F8FAFC",
    fontSize: 15,
    fontWeight: "700",
  },
  metaText: {
    color: "#CBD5E1",
    fontSize: 13,
    fontWeight: "600",
  },
  timerBadge: {
    minWidth: 44,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: "rgba(59, 130, 246, 0.25)",
    borderWidth: 1,
    borderColor: "#3B82F6",
    alignItems: "center",
    justifyContent: "center",
  },
  timerText: {
    color: "#DBEAFE",
    fontSize: 14,
    fontWeight: "800",
  },
  dismissText: {
    color: "#94A3B8",
    fontSize: 16,
    fontWeight: "700",
    paddingHorizontal: 4,
  },
  copilotNote: {
    color: "#CBD5E1",
    fontSize: 13,
    fontStyle: "italic",
  },
  actionsRow: {
    flexDirection: "row",
    gap: 10,
  },
  voteBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  voteYesBtn: {
    backgroundColor: "#16A34A",
  },
  voteNoBtn: {
    backgroundColor: "#DC2626",
  },
  voteBtnSelected: {
    borderWidth: 2,
    borderColor: "#FFFFFF",
  },
  voteBtnDisabled: {
    opacity: 0.6,
  },
  voteBtnText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "700",
  },
});
