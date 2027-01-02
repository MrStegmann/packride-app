import {
  ROUTE_RECALC_FAILED_MESSAGE,
  type CreateStopProposalRequest,
  type StopProposalDTO,
  type StopVoteDTO,
  type VoteTallyDTO,
  type VoteValue,
} from "@packride/shared-types";
import { create } from "zustand";
import {
  StopConsensusApiError,
  type StopConsensusClient,
} from "../services/stop-consensus-client.ts";

export interface StopConsensusStoreState {
  activeProposal: StopProposalDTO | null;
  votesByMember: Record<string, StopVoteDTO>;
  tally: VoteTallyDTO | null;
  recalcErrorMessage: string | null;
  isSubmitting: boolean;
  lastError: { code: string; message: string } | null;

  applyProposalEvent(proposal: StopProposalDTO): void;
  applyVoteEvent(vote: StopVoteDTO): void;
  proposeStop(
    client: StopConsensusClient,
    input: CreateStopProposalRequest,
    idempotencyKey: string,
  ): Promise<StopProposalDTO | null>;
  castVote(
    client: StopConsensusClient,
    proposalId: string,
    vote: VoteValue,
  ): Promise<boolean>;
  resolveExpiredProposal(
    client: StopConsensusClient,
    proposalId: string,
  ): Promise<StopProposalDTO | null>;
  retryRouteRecalc(
    client: StopConsensusClient,
    proposalId: string,
  ): Promise<"ok" | "failed" | null>;
  reset(): void;
}

const INITIAL_STATE = {
  activeProposal: null as StopProposalDTO | null,
  votesByMember: {} as Record<string, StopVoteDTO>,
  tally: null as VoteTallyDTO | null,
  recalcErrorMessage: null as string | null,
  isSubmitting: false,
  lastError: null as { code: string; message: string } | null,
};

function deriveRecalcMessage(proposal: StopProposalDTO): string | null {
  if (
    (proposal.status === "approved" || proposal.status === "expired_approved") &&
    proposal.recalc_status === "failed"
  ) {
    return ROUTE_RECALC_FAILED_MESSAGE;
  }
  return null;
}

function normalizeError(err: unknown): { code: string; message: string } {
  if (err instanceof StopConsensusApiError) {
    return { code: err.code, message: err.message };
  }
  if (err instanceof Error) {
    return { code: "UNKNOWN_ERROR", message: err.message };
  }
  return { code: "UNKNOWN_ERROR", message: "Unexpected error." };
}

/**
 * Minimal Zustand store for FEAT-008 stop consensus.
 * Zero client-side quorum calculation (CONST-ARCH-005):
 * only stores server-authoritative proposals, votes, tally, and recalc errors.
 */
export const useStopConsensusStore = create<StopConsensusStoreState>(
  (set, get) => ({
    ...INITIAL_STATE,

    applyProposalEvent(proposal) {
      const current = get().activeProposal;
      const isNewProposal = !current || current.id !== proposal.id;
      set({
        activeProposal: proposal,
        votesByMember: isNewProposal ? {} : get().votesByMember,
        tally: isNewProposal ? null : get().tally,
        recalcErrorMessage: deriveRecalcMessage(proposal),
      });
    },

    applyVoteEvent(vote) {
      const current = get().activeProposal;
      if (current && current.id !== vote.proposal_id) {
        return;
      }
      set((state) => ({
        votesByMember: {
          ...state.votesByMember,
          [vote.member_id]: vote,
        },
      }));
    },

    async proposeStop(client, input, idempotencyKey) {
      set({ isSubmitting: true, lastError: null });
      try {
        const res = await client.proposeStop(input, idempotencyKey);
        set({
          activeProposal: res.proposal,
          votesByMember: res.replayed ? get().votesByMember : {},
          tally: res.replayed ? get().tally : null,
          recalcErrorMessage: deriveRecalcMessage(res.proposal),
          isSubmitting: false,
        });
        return res.proposal;
      } catch (err) {
        set({ isSubmitting: false, lastError: normalizeError(err) });
        return null;
      }
    },

    async castVote(client, proposalId, vote) {
      set({ isSubmitting: true, lastError: null });
      try {
        const res = await client.castVote({ proposal_id: proposalId, vote });
        set((state) => ({
          activeProposal: res.proposal,
          votesByMember: {
            ...state.votesByMember,
            [res.vote.member_id]: res.vote,
          },
          tally: res.tally,
          recalcErrorMessage:
            res.route_recalc_message ?? deriveRecalcMessage(res.proposal),
          isSubmitting: false,
        }));
        return true;
      } catch (err) {
        set({ isSubmitting: false, lastError: normalizeError(err) });
        return false;
      }
    },

    async resolveExpiredProposal(client, proposalId) {
      set({ isSubmitting: true, lastError: null });
      try {
        const res = await client.resolveExpiredProposal(proposalId);
        set({
          activeProposal: res.proposal,
          recalcErrorMessage:
            res.route_recalc_message ?? deriveRecalcMessage(res.proposal),
          isSubmitting: false,
        });
        return res.proposal;
      } catch (err) {
        set({ isSubmitting: false, lastError: normalizeError(err) });
        return null;
      }
    },

    async retryRouteRecalc(client, proposalId) {
      set({ isSubmitting: true, lastError: null });
      try {
        const res = await client.retryRouteRecalc(proposalId);
        set({
          activeProposal: res.proposal,
          recalcErrorMessage:
            res.recalc_status === "ok"
              ? null
              : (res.route_recalc_message ?? ROUTE_RECALC_FAILED_MESSAGE),
          isSubmitting: false,
        });
        return res.recalc_status;
      } catch (err) {
        set({ isSubmitting: false, lastError: normalizeError(err) });
        return null;
      }
    },

    reset() {
      set({ ...INITIAL_STATE });
    },
  }),
);
