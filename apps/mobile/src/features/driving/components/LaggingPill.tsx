import { StyleSheet, Text, View } from "react-native";
import type { LaggingAlert } from "../store/use-driving-store.ts";

export interface LaggingPillProps {
  alert: LaggingAlert;
  compact?: boolean;
}

function formatDistanceBehind(distanceM: number): string {
  if (distanceM >= 1000) {
    return `${(distanceM / 1000).toFixed(1)} km`;
  }
  return `${Math.round(distanceM)} m`;
}

function formatStoppedDuration(stoppedSec: number): string {
  const mins = Math.floor(stoppedSec / 60);
  const secs = Math.floor(stoppedSec % 60);
  if (mins > 0) {
    return `${mins} min`;
  }
  return `${secs} s`;
}

/**
 * Non-intrusive peripheral indicator for lagging riders (FR-012).
 */
export function LaggingPill({ alert, compact = false }: LaggingPillProps) {
  let detail = "";
  if (alert.reason === "both") {
    detail = `${formatDistanceBehind(alert.distanceBehindLeaderM)} atrás · detenido ${formatStoppedDuration(alert.stoppedDurationSec)}`;
  } else if (alert.reason === "stopped") {
    detail = `detenido ${formatStoppedDuration(alert.stoppedDurationSec)}`;
  } else {
    detail = `${formatDistanceBehind(alert.distanceBehindLeaderM)} detrás del Líder`;
  }

  return (
    <View
      accessibilityRole="alert"
      accessibilityLabel={`Rezagado: ${alert.displayName}, ${detail}`}
      style={[styles.pill, compact && styles.pillCompact]}
    >
      <View style={styles.dot} />
      <Text style={styles.name} numberOfLines={1}>
        {alert.displayName}
      </Text>
      <Text
        style={[styles.detail, compact && styles.detailCompact]}
        numberOfLines={1}
      >
        {detail}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(15, 23, 42, 0.9)",
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.7)",
    paddingHorizontal: 12,
    paddingVertical: 6,
    gap: 6,
    maxWidth: "85%",
  },
  pillCompact: {
    width: "33.33%",
    maxWidth: "33.33%",
    alignSelf: "flex-start",
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#F59E0B",
  },
  name: {
    color: "#F8FAFC",
    fontSize: 12,
    fontWeight: "700",
    flexShrink: 1,
  },
  detail: {
    color: "#FCD34D",
    fontSize: 12,
    fontWeight: "600",
  },
  detailCompact: {
    flexShrink: 1,
  },
});
