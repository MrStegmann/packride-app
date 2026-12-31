import { StyleSheet, Text, View } from "react-native";

export interface SpeedLimitBadgeProps {
  currentSpeedKmh: number;
  speedLimitKmh: number;
  isSpeeding: boolean;
}

/**
 * Discrete speed vs. legal limit badge (FR-013).
 * Uses a single amber warning state when `isSpeeding` (`smoothedSpeed > limit + 5 km/h`).
 */
export function SpeedLimitBadge({
  currentSpeedKmh,
  speedLimitKmh,
  isSpeeding,
}: SpeedLimitBadgeProps) {
  return (
    <View
      accessibilityRole="text"
      accessibilityLabel={`Velocidad ${currentSpeedKmh} kilómetros por hora, límite ${speedLimitKmh}`}
      style={[styles.container, isSpeeding && styles.containerWarning]}
    >
      <Text style={[styles.speedValue, isSpeeding && styles.speedValueWarning]}>
        {Math.max(0, Math.round(currentSpeedKmh))}
      </Text>
      <Text style={styles.speedUnit}>km/h</Text>
      <View style={[styles.limitCircle, isSpeeding && styles.limitCircleWarning]}>
        <Text style={styles.limitText}>{Math.round(speedLimitKmh)}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(15, 23, 42, 0.88)",
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: "rgba(148, 163, 184, 0.35)",
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
  },
  containerWarning: {
    borderColor: "#F59E0B",
    backgroundColor: "rgba(120, 53, 15, 0.92)",
  },
  speedValue: {
    color: "#F8FAFC",
    fontSize: 24,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  speedValueWarning: {
    color: "#FCD34D",
  },
  speedUnit: {
    color: "#CBD5E1",
    fontSize: 11,
    fontWeight: "600",
    marginTop: 6,
  },
  limitCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "#FFFFFF",
    borderWidth: 3,
    borderColor: "#DC2626",
    alignItems: "center",
    justifyContent: "center",
  },
  limitCircleWarning: {
    borderColor: "#F59E0B",
  },
  limitText: {
    color: "#0F172A",
    fontSize: 13,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
});
