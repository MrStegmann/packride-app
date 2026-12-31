import {
  GroupRouteDTOSchema,
  type ErrorCode,
  type ExclusionKey,
  type GroupRouteDTO,
  type RouteOptions,
  type RoutePoint,
  type RouteWaypointDTO,
  type RoutingProvider,
} from "@packride/shared-types";
import { getSupabaseClient } from "../../auth/services/supabase-client.ts";

export class GroupRouteServiceError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = "GroupRouteServiceError";
    this.code = code;
  }
}

export interface SaveGroupRouteInput {
  routeId: string | null;
  groupId: string;
  updatedBy: string;
  origin: RoutePoint;
  destination: RoutePoint;
  waypoints: RouteWaypointDTO[];
  options: RouteOptions;
  polyline: string;
  distance_m: number;
  eta_sec: number;
  degraded: boolean;
  unapplied_exclusions: ExclusionKey[];
  provider: RoutingProvider;
}

export interface GroupRouteService {
  getActiveRoute(groupId: string): Promise<GroupRouteDTO | null>;
  savePlanningRoute(input: SaveGroupRouteInput): Promise<GroupRouteDTO>;
  startGroupRoute(routeId: string): Promise<GroupRouteDTO>;
  completeGroupRoute(routeId: string): Promise<GroupRouteDTO>;
}

function mapPgError(error: { code?: string | null; message?: string | null }): GroupRouteServiceError {
  const msg = error.message ?? "";
  if (msg.includes("FORBIDDEN_NOT_LEADER") || error.code === "42501") {
    return new GroupRouteServiceError(
      "FORBIDDEN_NOT_LEADER",
      "Solo el líder del grupo puede modificar o iniciar la ruta.",
    );
  }
  if (msg.includes("INVALID_ROUTE_TRANSITION") || error.code === "23505") {
    return new GroupRouteServiceError(
      "INVALID_ROUTE_TRANSITION",
      "Transición de estado de ruta no permitida.",
    );
  }
  if (msg.includes("UNAUTHORIZED")) {
    return new GroupRouteServiceError(
      "UNAUTHORIZED",
      "Sesión inválida o expirada.",
    );
  }
  return new GroupRouteServiceError(
    "VALIDATION_ERROR",
    msg || "No se pudo guardar la ruta del grupo.",
  );
}

/**
 * Persistence service for `public.group_routes` (RLS + atomic `start_group_route` RPC).
 */
export function createSupabaseGroupRouteService(): GroupRouteService {
  return {
    async getActiveRoute(groupId) {
      const client = getSupabaseClient();
      const { data, error } = await client
        .from("group_routes")
        .select("*")
        .eq("group_id", groupId)
        .in("status", ["planning", "driving"])
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) {
        throw mapPgError(error);
      }
      if (!data) {
        return null;
      }
      return GroupRouteDTOSchema.parse(data);
    },

    async savePlanningRoute(input) {
      const client = getSupabaseClient();
      const payload = {
        options: input.options,
        origin: input.origin,
        destination: input.destination,
        waypoints: input.waypoints,
        polyline: input.polyline,
        distance_m: input.distance_m,
        eta_sec: input.eta_sec,
        degraded: input.degraded,
        unapplied_exclusions: input.unapplied_exclusions,
        provider: input.provider,
        updated_by: input.updatedBy,
      };

      const query = input.routeId
        ? client
            .from("group_routes")
            .update(payload)
            .eq("id", input.routeId)
            .select("*")
            .single()
        : client
            .from("group_routes")
            .insert({
              group_id: input.groupId,
              status: "planning",
              ...payload,
            })
            .select("*")
            .single();

      const { data, error } = await query;
      if (error && !input.routeId && (error.message?.includes("INVALID_ROUTE_TRANSITION") || error.code === "23505")) {
        const existing = await this.getActiveRoute(input.groupId);
        if (existing) {
          const { data: updated, error: updateError } = await client
            .from("group_routes")
            .update(payload)
            .eq("id", existing.id)
            .select("*")
            .single();
          if (updateError || !updated) {
            throw mapPgError(updateError ?? { message: "No route returned." });
          }
          return GroupRouteDTOSchema.parse(updated);
        }
      }
      if (error || !data) {
        throw mapPgError(error ?? { message: "No route returned." });
      }

      return GroupRouteDTOSchema.parse(data);
    },

    async startGroupRoute(routeId) {
      const client = getSupabaseClient();
      const { data, error } = await client.rpc("start_group_route", {
        p_route_id: routeId,
      });

      if (error || !data) {
        throw mapPgError(error ?? { message: "No route returned." });
      }

      return GroupRouteDTOSchema.parse(data);
    },

    async completeGroupRoute(routeId) {
      const client = getSupabaseClient();
      const { data, error } = await client.rpc("complete_group_route", {
        p_route_id: routeId,
      });

      if (error || !data) {
        throw mapPgError(error ?? { message: "No route returned." });
      }

      return GroupRouteDTOSchema.parse(data);
    },
  };
}
