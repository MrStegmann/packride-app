import {
  StopProposalDTOSchema,
  StopVoteDTOSchema,
  type StopProposalDTO,
  type StopVoteDTO,
} from "@packride/shared-types";
import { safeLogger } from "../../../shared/safe-logger.ts";
import { getSupabaseClient } from "../../auth/services/supabase-client.ts";

export interface StopConsensusRealtimeCallbacks {
  onProposalChange(proposal: StopProposalDTO): void;
  onVoteChange(vote: StopVoteDTO): void;
  onSubscribed?(): void;
}

export interface StopConsensusRealtimeSubscription {
  unsubscribe(): void;
}

export interface StopConsensusRealtimeManager {
  subscribe(
    groupId: string,
    callbacks: StopConsensusRealtimeCallbacks,
  ): StopConsensusRealtimeSubscription;
}

export interface PendingProposalSnapshot {
  proposal: StopProposalDTO;
  votes: StopVoteDTO[];
}

/**
 * Fetches the currently pending proposal (if any) and its votes for a group.
 * Used as a catch-up hydration on Realtime `SUBSCRIBED` so neither the leader
 * nor any rider misses a proposal sent right before or during a reconnect.
 */
export async function fetchPendingProposalWithVotes(
  groupId: string,
): Promise<PendingProposalSnapshot | null> {
  const client = getSupabaseClient();
  const { data: proposalRow, error: proposalError } = await client
    .from("stop_proposals")
    .select("*")
    .eq("group_id", groupId)
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (proposalError || !proposalRow) {
    return null;
  }

  const parsedProposal = StopProposalDTOSchema.safeParse(proposalRow);
  if (!parsedProposal.success) {
    safeLogger.warn("stop_consensus_fetch_invalid_proposal", {
      group_id: groupId,
    });
    return null;
  }

  const { data: voteRows } = await client
    .from("stop_votes")
    .select("*")
    .eq("proposal_id", parsedProposal.data.id);

  const votes: StopVoteDTO[] = [];
  if (Array.isArray(voteRows)) {
    for (const row of voteRows) {
      const parsedVote = StopVoteDTOSchema.safeParse(row);
      if (parsedVote.success) {
        votes.push(parsedVote.data);
      }
    }
  }

  return { proposal: parsedProposal.data, votes };
}

/**
 * Manages Supabase Realtime Postgres Changes subscription for stop consensus:
 * - `public.stop_proposals` (`INSERT`, `UPDATE`, filtered by `group_id=eq.{group_id}`)
 * - `public.stop_votes` (`INSERT`, `UPDATE`, filtered by `group_id=eq.{group_id}`)
 */
export function createSupabaseStopConsensusRealtimeManager(): StopConsensusRealtimeManager {
  return {
    subscribe(groupId, callbacks) {
      const client = getSupabaseClient();
      const channelName = `group:${groupId}:stop-consensus`;

      const channel = client
        .channel(channelName)
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "stop_proposals",
            filter: `group_id=eq.${groupId}`,
          },
          (payload) => {
            const parsed = StopProposalDTOSchema.safeParse(payload.new);
            if (parsed.success) {
              callbacks.onProposalChange(parsed.data);
            } else {
              safeLogger.warn("stop_consensus_realtime_invalid_proposal", {
                group_id: groupId,
                event: "INSERT",
              });
            }
          },
        )
        .on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "stop_proposals",
            filter: `group_id=eq.${groupId}`,
          },
          (payload) => {
            const parsed = StopProposalDTOSchema.safeParse(payload.new);
            if (parsed.success) {
              callbacks.onProposalChange(parsed.data);
            } else {
              safeLogger.warn("stop_consensus_realtime_invalid_proposal", {
                group_id: groupId,
                event: "UPDATE",
              });
            }
          },
        )
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "stop_votes",
            filter: `group_id=eq.${groupId}`,
          },
          (payload) => {
            const parsed = StopVoteDTOSchema.safeParse(payload.new);
            if (parsed.success) {
              callbacks.onVoteChange(parsed.data);
            } else {
              safeLogger.warn("stop_consensus_realtime_invalid_vote", {
                group_id: groupId,
                event: "INSERT",
              });
            }
          },
        )
        .on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "stop_votes",
            filter: `group_id=eq.${groupId}`,
          },
          (payload) => {
            const parsed = StopVoteDTOSchema.safeParse(payload.new);
            if (parsed.success) {
              callbacks.onVoteChange(parsed.data);
            } else {
              safeLogger.warn("stop_consensus_realtime_invalid_vote", {
                group_id: groupId,
                event: "UPDATE",
              });
            }
          },
        )
        .subscribe((status) => {
          if (status === "SUBSCRIBED") {
            callbacks.onSubscribed?.();
          }
        });

      return {
        unsubscribe() {
          void client.removeChannel(channel);
        },
      };
    },
  };
}
