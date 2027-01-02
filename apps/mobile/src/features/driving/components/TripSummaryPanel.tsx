import { memo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import type { RoutePoint, RouteWaypointDTO } from "@packride/shared-types";

export interface TripSummaryPanelProps {
  destinationLabel?: string | null;
  destination?: RoutePoint | null;
  remainingDistanceM: number | null;
  totalDistanceM: number | null;
  remainingEtaSec: number | null;
  stopCount?: number;
  waypoints?: readonly RouteWaypointDTO[];
  onFocusWaypoint?: (waypoint: RouteWaypointDTO) => void;
  onRemoveWaypoint?: (waypointId: string) => void;
  onFocusDestination?: (destination: RoutePoint) => void;
  onCancelTrip?: () => void;
  compact?: boolean;
}

function ChevronIcon({
  expanded,
  size = 18,
  color = "#CBD5E1",
}: {
  expanded: boolean;
  size?: number;
  color?: string;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d={expanded ? "M6 9L12 15L18 9" : "M6 15L12 9L18 15"}
        stroke={color}
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function FocusIcon({ size = 16, color = "#93C5FD" }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M2 12C4.6 7.4 8.1 5 12 5C15.9 5 19.4 7.4 22 12C19.4 16.6 15.9 19 12 19C8.1 19 4.6 16.6 2 12Z"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Circle cx="12" cy="12" r="3" stroke={color} strokeWidth={2} />
    </Svg>
  );
}

function TrashIcon({ size = 15, color = "#FCA5A5" }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M3 6H5H21"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M8 6V4C8 3.44772 8.44772 3 9 3H15C15.5523 3 16 3.44772 16 4V6M19 6V20C19 20.5523 18.5523 21 18 21H6C5.44772 21 5 20.5523 5 20V6H19Z"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function formatTripDistance(distanceM: number | null): string {
  if (distanceM === null || !Number.isFinite(distanceM)) {
    return "—";
  }
  const safe = Math.max(0, distanceM);
  if (safe < 1000) {
    return `${Math.round(safe)} m`;
  }
  return `${(safe / 1000).toFixed(1)} km`;
}

export function formatRemainingEta(etaSec: number | null): string {
  if (etaSec === null || !Number.isFinite(etaSec)) {
    return "—";
  }
  if (etaSec <= 0) {
    return "0 min";
  }
  const totalMin = Math.max(1, Math.round(etaSec / 60));
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours > 0) {
    return mins > 0 ? `${hours} h ${mins} min` : `${hours} h`;
  }
  return `${mins} min`;
}

export function formatArrivalTime(
  etaSec: number | null,
  nowMs: number = Date.now(),
): string | null {
  if (etaSec === null || !Number.isFinite(etaSec) || etaSec < 0) {
    return null;
  }
  const arrival = new Date(nowMs + etaSec * 1000);
  const hours = String(arrival.getHours()).padStart(2, "0");
  const mins = String(arrival.getMinutes()).padStart(2, "0");
  return `${hours}:${mins}`;
}

export function formatStopsCount(stopCount: number | undefined): string | null {
  if (stopCount === undefined || !Number.isFinite(stopCount)) {
    return null;
  }
  const safeCount = Math.floor(stopCount);
  if (safeCount <= 0) {
    return null;
  }
  return safeCount === 1 ? "1 parada" : `${safeCount} paradas`;
}

/**
 * Expandable Google Maps-inspired bottom bar for driving mode.
 * Displays estimated remaining time/arrival, stop count, remaining and total distance,
 * destination label, and the cancel trip (X) action.
 * When expanded, shows the full list of intermediate stops (with single-tap focus & remove)
 * and the destination details (with single-tap focus).
 */
export const TripSummaryPanel = memo(function TripSummaryPanel({
  destinationLabel,
  destination = null,
  remainingDistanceM,
  totalDistanceM,
  remainingEtaSec,
  stopCount = 0,
  waypoints = [],
  onFocusWaypoint,
  onRemoveWaypoint,
  onFocusDestination,
  onCancelTrip,
  compact = false,
}: TripSummaryPanelProps) {
  const [expanded, setExpanded] = useState(false);

  const resolvedStopCount = waypoints.length > 0 ? waypoints.length : stopCount;
  const etaText = formatRemainingEta(remainingEtaSec);
  const arrivalTime = formatArrivalTime(remainingEtaSec);
  const stopsText = formatStopsCount(resolvedStopCount);
  const remainingText = formatTripDistance(remainingDistanceM);
  const totalText = formatTripDistance(totalDistanceM);
  const destText = destinationLabel?.trim() || destination?.label?.trim() || "Destino";
  const arrivalSummary = [
    arrivalTime ? `Llegada ${arrivalTime}` : null,
    stopsText,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <View
      style={[
        styles.panel,
        compact && (expanded ? styles.panelCompactExpanded : styles.panelCompact),
      ]}
      accessibilityRole="summary"
      accessibilityLabel={`Destino ${destText}, tiempo restante ${etaText}${arrivalTime ? `, llegada ${arrivalTime}` : ""}${stopsText ? `, ${stopsText}` : ""}, ${remainingText} restantes de ${totalText}`}
    >
      <View style={styles.headerRow}>
        <Pressable
          style={styles.headerToggle}
          onPress={() => setExpanded((prev) => !prev)}
          accessibilityRole="button"
          accessibilityLabel={
            expanded
              ? "Contraer detalles de la ruta"
              : "Desplegar detalles de la ruta"
          }
          accessibilityState={{ expanded }}
          hitSlop={4}
        >
          <View style={styles.infoColumn}>
            <View style={styles.etaRow}>
              <Text style={styles.etaText} numberOfLines={1}>
                {etaText}
              </Text>
              {arrivalSummary ? (
                <Text style={styles.arrivalText} numberOfLines={compact && !expanded ? 2 : 1}>
                  · {arrivalSummary}
                </Text>
              ) : null}
            </View>

            <View style={styles.distanceRow}>
              <Text style={styles.distanceText} numberOfLines={1}>
                <Text style={styles.distanceStrong}>{remainingText}</Text> rest.
                {" · "}
                <Text style={styles.distanceStrong}>{totalText}</Text> total
              </Text>
            </View>

            <Text style={styles.destinationText} numberOfLines={1}>
              {destText}
            </Text>
          </View>

          <View style={styles.chevronWrap}>
            <ChevronIcon expanded={expanded} size={18} />
          </View>
        </Pressable>

        {onCancelTrip ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cancelar viaje"
            style={styles.cancelButton}
            onPress={onCancelTrip}
            hitSlop={8}
          >
            <Text style={styles.cancelButtonText}>✕</Text>
          </Pressable>
        ) : null}
      </View>

      {expanded ? (
        <View style={styles.expandedSection}>
          <ScrollView
            style={[styles.detailsScroll, compact && styles.detailsScrollCompact]}
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.sectionBlock}>
              <Text style={styles.sectionTitle}>
                Paradas intermedias{waypoints.length > 0 ? ` (${waypoints.length})` : ""}
              </Text>
              {waypoints.length === 0 ? (
                <Text style={styles.emptyText}>Sin paradas intermedias</Text>
              ) : (
                waypoints.map((wp, idx) => (
                  <View key={wp.id} style={styles.stopRow}>
                    <View style={styles.stopIndexBadge}>
                      <Text style={styles.stopIndexText}>{idx + 1}</Text>
                    </View>
                    <Text style={styles.stopLabel} numberOfLines={2}>
                      {wp.label}
                    </Text>
                    <View style={styles.stopActions}>
                      {onFocusWaypoint ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Visualizar parada ${wp.label}`}
                          style={styles.actionIconBtn}
                          onPress={() => onFocusWaypoint(wp)}
                          hitSlop={6}
                        >
                          <FocusIcon size={16} color="#93C5FD" />
                        </Pressable>
                      ) : null}
                      {onRemoveWaypoint ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Eliminar parada ${wp.label}`}
                          style={[styles.actionIconBtn, styles.removeIconBtn]}
                          onPress={() => onRemoveWaypoint(wp.id)}
                          hitSlop={6}
                        >
                          <TrashIcon size={15} color="#FCA5A5" />
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                ))
              )}
            </View>

            <View style={[styles.sectionBlock, styles.destinationBlock]}>
              <Text style={styles.sectionTitle}>Destino</Text>
              <View style={styles.stopRow}>
                <View style={styles.destinationDot} />
                <Text style={styles.stopLabel} numberOfLines={2}>
                  {destText}
                </Text>
                {destination && onFocusDestination ? (
                  <View style={styles.stopActions}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Visualizar destino ${destText}`}
                      style={styles.actionIconBtn}
                      onPress={() => onFocusDestination(destination)}
                      hitSlop={6}
                    >
                      <FocusIcon size={16} color="#93C5FD" />
                    </Pressable>
                  </View>
                ) : null}
              </View>
            </View>
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  panel: {
    backgroundColor: "rgba(15, 23, 42, 0.92)",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(148, 163, 184, 0.28)",
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
    shadowColor: "#000000",
    shadowOpacity: 0.28,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 8,
  },
  panelCompact: {
    width: "33.33%",
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 6,
  },
  panelCompactExpanded: {
    width: "55%",
    minWidth: 280,
    maxWidth: 420,
    alignSelf: "flex-start",
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 6,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  headerToggle: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  chevronWrap: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: "rgba(51, 65, 85, 0.65)",
    alignItems: "center",
    justifyContent: "center",
  },
  infoColumn: {
    flex: 1,
    gap: 2,
  },
  etaRow: {
    flexDirection: "row",
    alignItems: "baseline",
    flexWrap: "wrap",
    columnGap: 6,
    rowGap: 0,
  },
  etaText: {
    color: "#4ADE80",
    fontSize: 20,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  arrivalText: {
    color: "#CBD5E1",
    fontSize: 12,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
    flexShrink: 1,
  },
  distanceRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  distanceText: {
    color: "#94A3B8",
    fontSize: 12,
    fontWeight: "500",
    fontVariant: ["tabular-nums"],
  },
  distanceStrong: {
    color: "#F8FAFC",
    fontWeight: "700",
  },
  destinationText: {
    color: "#CBD5E1",
    fontSize: 12,
    fontWeight: "600",
  },
  cancelButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: "#DC2626",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000000",
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 6,
  },
  cancelButtonText: {
    color: "#FFFFFF",
    fontSize: 18,
    fontWeight: "700",
    lineHeight: 20,
  },
  expandedSection: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(148, 163, 184, 0.3)",
    paddingTop: 8,
  },
  detailsScroll: {
    maxHeight: 210,
  },
  detailsScrollCompact: {
    maxHeight: 140,
  },
  sectionBlock: {
    gap: 6,
  },
  destinationBlock: {
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(148, 163, 184, 0.2)",
  },
  sectionTitle: {
    color: "#94A3B8",
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  emptyText: {
    color: "#64748B",
    fontSize: 12,
    fontStyle: "italic",
    paddingVertical: 2,
  },
  stopRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 4,
  },
  stopIndexBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "rgba(245, 158, 11, 0.2)",
    borderWidth: 1,
    borderColor: "#F59E0B",
    alignItems: "center",
    justifyContent: "center",
  },
  stopIndexText: {
    color: "#FCD34D",
    fontSize: 11,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  destinationDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: "#EF4444",
    borderWidth: 2,
    borderColor: "#FFFFFF",
    marginHorizontal: 5,
  },
  stopLabel: {
    flex: 1,
    color: "#F8FAFC",
    fontSize: 13,
    fontWeight: "500",
  },
  stopActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  actionIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: "rgba(37, 99, 235, 0.22)",
    borderWidth: 1,
    borderColor: "rgba(96, 165, 250, 0.4)",
    alignItems: "center",
    justifyContent: "center",
  },
  removeIconBtn: {
    backgroundColor: "rgba(220, 38, 38, 0.2)",
    borderColor: "rgba(248, 113, 113, 0.4)",
  },
});
