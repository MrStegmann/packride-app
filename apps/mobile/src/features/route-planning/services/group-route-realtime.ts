import { GroupRouteDTOSchema, type GroupRouteDTO } from "@packride/shared-types";
import { getSupabaseClient } from "../../auth/services/supabase-client.ts";

export interface GroupRouteRealtimeSubscription {
  unsubscribe(): void;
}

export interface GroupRouteRealtimeManager {
  subscribe(
    groupId: string,
    onRouteChange: (route: GroupRouteDTO) => void,
  ): GroupRouteRealtimeSubscription;
}

/**
 * Subscribes exclusively via Supabase Realtime Postgres Changes filtered by `group_id=eq.{id}`
 * (`CONST-ARCH-004`).
 */
export function createSupabaseGroupRouteRealtimeManager(): GroupRouteRealtimeManager {
  return {
    subscribe(groupId, onRouteChange) {
      const client = getSupabaseClient();
      const channelName = `group:${groupId}:routes`;

      const channel = client
        .channel(channelName)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "group_routes",
            filter: `group_id=eq.${groupId}`,
          },
          (payload) => {
            if (!payload.new || typeof payload.new !== "object") {
              return;
            }
            const parsed = GroupRouteDTOSchema.safeParse(payload.new);
            if (parsed.success) {
              onRouteChange(parsed.data);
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
