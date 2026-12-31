import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import type {
  ExclusionKey,
  RouteOptions,
  RouteWaypointDTO,
  RoutingProvider,
  TripStatus,
} from "@packride/shared-types";

function GearIcon({ color = "#111827", size = 20 }: { color?: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export interface RouteOptionsPanelProps {
  canEdit: boolean;
  status: TripStatus;
  options: RouteOptions;
  waypoints: RouteWaypointDTO[];
  distanceM: number | null;
  etaSec: number | null;
  provider: RoutingProvider | null;
  degraded: boolean;
  unappliedExclusions: ExclusionKey[];
  isCalculating: boolean;
  isStarting: boolean;
  errorMessage: string | null;
  onToggleExclusion(key: ExclusionKey): void;
  onMoveWaypoint(fromIndex: number, toIndex: number): void;
  onRemoveWaypoint(waypointId: string): void;
  onStartTrip(): void;
  onCancelRoute?(): void;
}

const EXCLUSION_LABELS: Record<ExclusionKey, string> = {
  avoid_tolls: "Evitar peajes",
  avoid_highways: "Evitar autopistas",
  avoid_expressways: "Evitar autovías",
};

function formatDistance(distanceM: number | null): string {
  if (distanceM === null) return "—";
  if (distanceM < 1000) return `${distanceM} m`;
  return `${(distanceM / 1000).toFixed(1)} km`;
}

function formatEta(etaSec: number | null): string {
  if (etaSec === null) return "—";
  const totalMin = Math.round(etaSec / 60);
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return hours > 0 ? `${hours} h ${mins} min` : `${mins} min`;
}

export function RouteOptionsPanel({
  canEdit,
  status,
  options,
  waypoints,
  distanceM,
  etaSec,
  provider,
  degraded,
  unappliedExclusions,
  isCalculating,
  isStarting,
  errorMessage,
  onToggleExclusion,
  onMoveWaypoint,
  onRemoveWaypoint,
  onStartTrip,
  onCancelRoute,
}: RouteOptionsPanelProps) {
  const [showExclusions, setShowExclusions] = useState(false);
  const showDegradedBanner = degraded || unappliedExclusions.length > 0;
  const isPlanning = status === "planning";
  const isEditableStatus = status === "planning" || status === "driving";
  const activeExclusionCount = (Object.keys(EXCLUSION_LABELS) as ExclusionKey[]).filter(
    (key) => options[key],
  ).length;

  return (
    <View style={styles.panel}>
      {showDegradedBanner ? (
        <View style={styles.warningBanner} accessibilityRole="alert">
          <Text style={styles.warningTitle}>Ruta en modo respaldo</Text>
          <Text style={styles.warningText}>
            {provider === "osrm" ? "Proveedor secundario (OSRM). " : ""}
            {unappliedExclusions.length > 0
              ? `Exclusiones no aplicadas: ${unappliedExclusions
                  .map((k) => EXCLUSION_LABELS[k])
                  .join(", ")}.`
              : "Algunas preferencias podrían variar respecto al proveedor principal."}
          </Text>
        </View>
      ) : null}

      {errorMessage ? (
        <View style={styles.errorBanner} accessibilityRole="alert">
          <Text style={styles.errorText}>{errorMessage}</Text>
        </View>
      ) : null}

      <View style={styles.metricsRow}>
        <View style={styles.metric}>
          <Text style={styles.metricLabel}>Distancia</Text>
          <Text style={styles.metricValue}>{formatDistance(distanceM)}</Text>
        </View>
        <View style={styles.metric}>
          <Text style={styles.metricLabel}>ETA</Text>
          <Text style={styles.metricValue}>{formatEta(etaSec)}</Text>
        </View>
        <View style={styles.metric}>
          <Text style={styles.metricLabel}>Estado</Text>
          <Text style={styles.metricValue}>
            {status === "driving"
              ? "En ruta"
              : status === "completed"
                ? "Finalizada"
                : "Planificación"}
          </Text>
        </View>
        {canEdit && isEditableStatus ? (
          <View style={styles.metricActions}>
            <Pressable
              style={[
                styles.gearBtn,
                (showExclusions || activeExclusionCount > 0) && styles.gearBtnActive,
              ]}
              onPress={() => setShowExclusions((prev) => !prev)}
              accessibilityRole="button"
              accessibilityLabel="Opciones de ruta"
              accessibilityState={{ expanded: showExclusions }}
            >
              <GearIcon
                color={showExclusions || activeExclusionCount > 0 ? "#1d4ed8" : "#374151"}
                size={20}
              />
              {activeExclusionCount > 0 ? (
                <View style={styles.gearBadge}>
                  <Text style={styles.gearBadgeText}>{activeExclusionCount}</Text>
                </View>
              ) : null}
            </Pressable>
            {onCancelRoute ? (
              <Pressable
                style={styles.cancelRouteBtn}
                onPress={onCancelRoute}
                accessibilityRole="button"
                accessibilityLabel="Detener ruta actual"
              >
                <Text style={styles.cancelRouteBtnText}>✕</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>

      {canEdit && isEditableStatus && showExclusions ? (
        <View style={styles.toggles}>
          <Text style={styles.togglesTitle}>Preferencias de ruta</Text>
          {(Object.keys(EXCLUSION_LABELS) as ExclusionKey[]).map((key) => (
            <View key={key} style={styles.toggleRow}>
              <Text style={styles.toggleLabel}>{EXCLUSION_LABELS[key]}</Text>
              <Switch
                value={options[key]}
                onValueChange={() => onToggleExclusion(key)}
                disabled={isCalculating}
              />
            </View>
          ))}
        </View>
      ) : null}

      {waypoints.length > 0 ? (
        <ScrollView style={styles.waypointList}>
          {waypoints.map((wp, idx) => (
            <View key={wp.id} style={styles.waypointRow}>
              <Text style={styles.waypointLabel} numberOfLines={1}>
                {idx + 1}. {wp.label}
              </Text>
              {canEdit && isEditableStatus ? (
                <View style={styles.waypointActions}>
                  <Pressable
                    disabled={idx === 0}
                    onPress={() => onMoveWaypoint(idx, idx - 1)}
                    style={styles.iconBtn}
                    accessibilityRole="button"
                    accessibilityLabel="Subir parada"
                  >
                    <Text style={styles.iconBtnText}>↑</Text>
                  </Pressable>
                  <Pressable
                    disabled={idx === waypoints.length - 1}
                    onPress={() => onMoveWaypoint(idx, idx + 1)}
                    style={styles.iconBtn}
                    accessibilityRole="button"
                    accessibilityLabel="Bajar parada"
                  >
                    <Text style={styles.iconBtnText}>↓</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => onRemoveWaypoint(wp.id)}
                    style={[styles.iconBtn, styles.removeBtn]}
                    accessibilityRole="button"
                    accessibilityLabel="Eliminar parada"
                  >
                    <Text style={styles.removeBtnText}>✕</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          ))}
        </ScrollView>
      ) : null}

      {canEdit && isPlanning && distanceM !== null ? (
        <Pressable
          style={[styles.startBtn, (isStarting || isCalculating) && styles.disabledBtn]}
          disabled={isStarting || isCalculating}
          onPress={onStartTrip}
          accessibilityRole="button"
        >
          <Text style={styles.startBtnText}>
            {isStarting ? "Iniciando..." : "Iniciar viaje"}
          </Text>
        </Pressable>
      ) : null}

      {!canEdit ? (
        <Text style={styles.readOnlyNote}>
          Vista de solo lectura. Solo el líder del grupo puede editar o iniciar la ruta.
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    backgroundColor: "#ffffff",
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: 16,
    gap: 12,
    shadowColor: "#000000",
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: -2 },
    elevation: 8,
  },
  warningBanner: {
    backgroundColor: "#fef3c7",
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: "#f59e0b",
  },
  warningTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: "#92400e",
  },
  warningText: {
    fontSize: 12,
    color: "#78350f",
    marginTop: 2,
  },
  errorBanner: {
    backgroundColor: "#fee2e2",
    borderRadius: 10,
    padding: 10,
  },
  errorText: {
    fontSize: 12,
    color: "#991b1b",
    fontWeight: "500",
  },
  metricsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  metricActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  cancelRouteBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#dc2626",
    alignItems: "center",
    justifyContent: "center",
  },
  cancelRouteBtnText: {
    color: "#ffffff",
    fontSize: 18,
    fontWeight: "700",
    lineHeight: 20,
  },
  gearBtn: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: "#f3f4f6",
    alignItems: "center",
    justifyContent: "center",
  },
  gearBtnActive: {
    backgroundColor: "#dbeafe",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#93c5fd",
  },
  gearBadge: {
    position: "absolute",
    top: -4,
    right: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: "#2563eb",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 3,
  },
  gearBadgeText: {
    color: "#ffffff",
    fontSize: 10,
    fontWeight: "700",
  },
  metric: {
    flex: 1,
  },
  metricLabel: {
    fontSize: 11,
    color: "#6b7280",
    textTransform: "uppercase",
  },
  metricValue: {
    fontSize: 16,
    fontWeight: "700",
    color: "#111827",
    marginTop: 2,
  },
  toggles: {
    gap: 6,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#e5e7eb",
  },
  togglesTitle: {
    fontSize: 12,
    fontWeight: "600",
    color: "#6b7280",
    textTransform: "uppercase",
    marginBottom: 2,
  },
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  toggleLabel: {
    fontSize: 14,
    color: "#111827",
  },
  waypointList: {
    maxHeight: 140,
  },
  waypointRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#e5e7eb",
  },
  waypointLabel: {
    flex: 1,
    fontSize: 13,
    color: "#111827",
    marginRight: 8,
  },
  waypointActions: {
    flexDirection: "row",
    gap: 6,
  },
  iconBtn: {
    backgroundColor: "#f3f4f6",
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  iconBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#111827",
  },
  removeBtn: {
    backgroundColor: "#fee2e2",
  },
  removeBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#b91c1c",
  },
  startBtn: {
    backgroundColor: "#111827",
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
  },
  disabledBtn: {
    opacity: 0.6,
  },
  startBtnText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "700",
  },
  readOnlyNote: {
    fontSize: 12,
    color: "#6b7280",
    textAlign: "center",
  },
});
