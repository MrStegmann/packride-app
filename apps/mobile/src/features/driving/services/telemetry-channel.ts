import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import {
  buildTelemetryChannelName,
  TELEMETRY_EVENT,
  TelemetryFrameDTOSchema,
  type TelemetryFrameDTO,
} from "@packride/shared-types";
import { safeLogger } from "../../../shared/safe-logger.ts";

export interface TelemetryChannelCallbacks {
  onFrame: (frame: TelemetryFrameDTO) => void;
  onStatusChange?: (connected: boolean) => void;
}

export interface TelemetryChannel {
  subscribe(groupId: string, callbacks: TelemetryChannelCallbacks): () => void;
  sendFrame(frame: TelemetryFrameDTO): Promise<boolean>;
  unsubscribe(): void;
}

/**
 * Ephemeral, private Supabase Realtime Broadcast channel manager (`group:{id}:telemetry`).
 * Guarantees ZERO persistent PostgreSQL writes (`CONST-ARCH-004`).
 * Validates all outbound and inbound payloads with `TelemetryFrameDTOSchema`.
 */
export function createSupabaseTelemetryChannel(
  clientFactory: () => SupabaseClient,
): TelemetryChannel {
  let activeChannel: RealtimeChannel | null = null;
  let activeClient: SupabaseClient | null = null;
  let activeGroupId: string | null = null;
  let invalidReceivedCount = 0;

  function unsubscribe() {
    if (activeChannel && activeClient) {
      void activeClient.removeChannel(activeChannel);
    }
    activeChannel = null;
    activeClient = null;
    activeGroupId = null;
  }

  function subscribe(groupId: string, callbacks: TelemetryChannelCallbacks): () => void {
    unsubscribe();

    const channelName = buildTelemetryChannelName(groupId);
    const client = clientFactory();
    const channel = client.channel(channelName, {
      config: {
        private: true,
        broadcast: {
          self: false,
          ack: false,
        },
      },
    });

    activeClient = client;
    activeChannel = channel;
    activeGroupId = groupId;

    channel
      .on("broadcast", { event: TELEMETRY_EVENT }, (envelope: { payload?: unknown }) => {
        const parsed = TelemetryFrameDTOSchema.safeParse(envelope?.payload);
        if (!parsed.success) {
          invalidReceivedCount += 1;
          safeLogger.warn("telemetry_frame_invalid", {
            group_id: activeGroupId,
            dropped_count: invalidReceivedCount,
          });
          return;
        }
        callbacks.onFrame(parsed.data);
      })
      .subscribe((status) => {
        const connected = status === "SUBSCRIBED";
        callbacks.onStatusChange?.(connected);
        safeLogger.info("telemetry_channel_status", {
          group_id: activeGroupId,
          connected,
        });
      });

    return () => {
      if (activeChannel === channel) {
        unsubscribe();
        callbacks.onStatusChange?.(false);
      }
    };
  }

  async function sendFrame(frame: TelemetryFrameDTO): Promise<boolean> {
    if (!activeChannel) {
      return false;
    }

    const parsed = TelemetryFrameDTOSchema.safeParse(frame);
    if (!parsed.success) {
      safeLogger.warn("telemetry_outbound_invalid", {
        group_id: activeGroupId,
      });
      return false;
    }

    const status = await activeChannel.send({
      type: "broadcast",
      event: TELEMETRY_EVENT,
      payload: parsed.data,
    });

    return status === "ok";
  }

  return {
    subscribe,
    sendFrame,
    unsubscribe,
  };
}
