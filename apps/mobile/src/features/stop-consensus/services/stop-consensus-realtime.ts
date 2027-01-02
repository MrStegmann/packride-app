import {
  StopProposalDTOSchema,
  StopVoteDTOSchema,
  type StopProposalDTO,
  type StopVoteDTO,
} from "@packride/shared-types";
import { getSupabaseClient } from "../../auth/services/supabase-client.ts";

export interface StopConsensusRealtimeCallbacks {
  onProposalChange(proposal: StopProposalDTO): void;
  onVoteChange(vote: StopVoteDTO): void;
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
            }
          },
        )
        .subscribe();

      return {
        unsubscribe() {
          void client.removeChannel(channel);
        },
      };
    },
  };
}
