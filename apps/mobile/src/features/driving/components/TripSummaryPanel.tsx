import { Pressable, StyleSheet, Text, View } from "react-native";

export interface TripSummaryPanelProps {
  destinationLabel?: string | null;
  remainingDistanceM: number | null;
  totalDistanceM: number | null;
  remainingEtaSec: number | null;
  stopCount?: number;
  onCancelTrip?: () => void;
  compact?: boolean;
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
 * Compact, non-invasive Google Maps-inspired bottom bar for driving mode.
 * Displays estimated remaining time/arrival, stop count, remaining and total distance,
 * destination label, and the cancel trip (X) action.
 */
export function TripSummaryPanel({
  destinationLabel,
  remainingDistanceM,
  totalDistanceM,
  remainingEtaSec,
  stopCount = 0,
  onCancelTrip,
  compact = false,
}: TripSummaryPanelProps) {
  const etaText = formatRemainingEta(remainingEtaSec);
  const arrivalTime = formatArrivalTime(remainingEtaSec);
  const stopsText = formatStopsCount(stopCount);
  const remainingText = formatTripDistance(remainingDistanceM);
  const totalText = formatTripDistance(totalDistanceM);
  const destText = destinationLabel?.trim() || "Destino";
  const arrivalSummary = [
    arrivalTime ? `Llegada ${arrivalTime}` : null,
    stopsText,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <View
      style={[styles.panel, compact && styles.panelCompact]}
      accessibilityRole="summary"
      accessibilityLabel={`Destino ${destText}, tiempo restante ${etaText}${arrivalTime ? `, llegada ${arrivalTime}` : ""}${stopsText ? `, ${stopsText}` : ""}, ${remainingText} restantes de ${totalText}`}
    >
      <View style={styles.infoColumn}>
        <View style={styles.etaRow}>
          <Text style={styles.etaText} numberOfLines={1}>
            {etaText}
          </Text>
          {arrivalSummary ? (
            <Text style={styles.arrivalText} numberOfLines={compact ? 2 : 1}>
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
  );
}

const styles = StyleSheet.create({
  panel: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(15, 23, 42, 0.92)",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(148, 163, 184, 0.28)",
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 12,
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
    gap: 8,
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
});
