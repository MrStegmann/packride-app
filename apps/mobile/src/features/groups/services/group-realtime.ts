import { getSupabaseClient } from "../../auth/services/supabase-client.ts";

export interface GroupRealtimeCallbacks {
  onGroupChange(): void;
  onMemberChange(): void;
}

export interface GroupRealtimeSubscription {
  unsubscribe(): void;
}

export interface GroupRealtimeManager {
  subscribe(groupId: string, callbacks: GroupRealtimeCallbacks): GroupRealtimeSubscription;
}

/**
 * Manages Supabase Realtime Postgres Changes subscription for a single group Lobby:
 * Channel: `group:{group_id}:state`
 * Subscriptions:
 *   1. `public.groups` (`id=eq.{group_id}`)
 *   2. `public.group_members` (`group_id=eq.{group_id}`)
 */
export function createSupabaseGroupRealtimeManager(): GroupRealtimeManager {
  return {
    subscribe(groupId, callbacks) {
      const client = getSupabaseClient();
      const channelName = `group:${groupId}:state`;

      const channel = client
        .channel(channelName)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "groups",
            filter: `id=eq.${groupId}`,
          },
          () => {
            callbacks.onGroupChange();
          },
        )
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "group_members",
            filter: `group_id=eq.${groupId}`,
          },
          () => {
            callbacks.onMemberChange();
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
