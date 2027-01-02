import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Line, Path, Rect } from "react-native-svg";
import type { NearestStopsResult } from "@packride/geo-core";
import type {
  NearestStopCandidateDTO,
  PoiCategory,
  PoiDTO,
} from "@packride/shared-types";
import { POI_LAYER_VISUAL_STYLE } from "./PoiMapLayer.tsx";

export interface NearestStopsWidgetProps {
  nearestStops: NearestStopsResult<PoiDTO>;
  onSelectCandidate: (poi: PoiDTO) => void;
  pricesOutOfCoverage?: boolean;
}

export function PoiCategoryIcon({
  category,
  size = 14,
  color,
}: {
  category: PoiCategory;
  size?: number;
  color?: string;
}) {
  const stroke = color ?? POI_LAYER_VISUAL_STYLE.colors[category];

  switch (category) {
    case "fuel":
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M4 20V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v15M3 20h13"
            stroke={stroke}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Rect x={7} y={6} width={5} height={4} rx={0.5} fill={stroke} />
          <Path
            d="M15 8h2a2 2 0 0 1 2 2v5a1.5 1.5 0 0 0 3 0V8l-3-3"
            stroke={stroke}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case "restaurant":
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M6 3v7a3 3 0 0 0 3 3v8M9 3v5M12 3v5a3 3 0 0 1-3 3"
            stroke={stroke}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M17 3v18M17 3c2.2 0 3 2.5 3 6s-1.2 4-3 4"
            stroke={stroke}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case "lodging":
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M3 18V7M3 14h18v4M21 14v-3a3 3 0 0 0-3-3h-7v6"
            stroke={stroke}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Circle cx={7} cy={10.5} r={1.8} fill={stroke} />
        </Svg>
      );
    case "rest_area":
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M4 9h12v6a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V9Z"
            stroke={stroke}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M16 10h2a2.5 2.5 0 0 1 0 5h-2"
            stroke={stroke}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Line
            x1={7}
            y1={5}
            x2={7}
            y2={3}
            stroke={stroke}
            strokeWidth={2}
            strokeLinecap="round"
          />
          <Line
            x1={11}
            y1={5}
            x2={11}
            y2={3}
            stroke={stroke}
            strokeWidth={2}
            strokeLinecap="round"
          />
        </Svg>
      );
    case "tourism":
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M3 9a2 2 0 0 1 2-2h2.2a2 2 0 0 0 1.6-.8l.9-1.2A2 2 0 0 1 11.3 4h1.4a2 2 0 0 1 1.6.8l.9 1.2a2 2 0 0 0 1.6.8H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9Z"
            stroke={stroke}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Circle cx={12} cy={13} r={3.2} stroke={stroke} strokeWidth={2} />
        </Svg>
      );
  }
}

function NearestStopButton({
  candidate,
  isNextFuel = false,
  onPress,
}: {
  candidate: NearestStopCandidateDTO;
  isNextFuel?: boolean;
  onPress: () => void;
}) {
  const showAmberWarning = isNextFuel && candidate.exceeds_remaining_range;
  const labelPrefix = isNextFuel ? "Siguiente gasolinera" : "Proponer parada";
  const categoriesLabel = candidate.combined_categories.join(", ");

  return (
    <Pressable
      style={({ pressed }) => [
        styles.button,
        isNextFuel && styles.buttonSecondary,
        showAmberWarning && styles.buttonAmberWarning,
        pressed && styles.buttonPressed,
      ]}
      onPress={onPress}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={`${labelPrefix} ${candidate.poi.name} (${categoriesLabel}) a ${candidate.formatted_distance}${showAmberWarning ? ", supera autonomía restante" : ""}`}
    >
      <View style={styles.iconsRow}>
        {candidate.combined_categories.map((cat) => (
          <PoiCategoryIcon
            key={`${candidate.poi.id}-${cat}`}
            category={cat}
            size={18}
            color={showAmberWarning && cat === "fuel" ? "#F59E0B" : undefined}
          />
        ))}
      </View>
      <Text
        style={[
          styles.distance,
          showAmberWarning && styles.distanceAmberWarning,
        ]}
        numberOfLines={1}
      >
        {candidate.formatted_distance}
      </Text>
    </Pressable>
  );
}

function EmptyRow() {
  return (
    <View
      style={[styles.button, styles.buttonEmpty]}
      accessibilityLabel="Sin paradas cercanas en ruta"
    >
      <PoiCategoryIcon category="fuel" size={18} color="#64748B" />
      <Text style={styles.emptyDistance}>—</Text>
    </View>
  );
}

/**
 * Glove-friendly **Próxima Parada Más Cercana** widget.
 * - Shows 1 closest valid stop per active type (`fuel`, `restaurant`, pure `rest_area`).
 * - Unifies icons in a single button when POIs are within `<= 250 m` or share an exit.
 * - Shows a 2nd `next_fuel` button at `<= 5.0 km` / `<= 4 min` with absolute distance
 *   and mandatory amber highlight when `exceeds_remaining_range === true`.
 */
export const NearestStopsWidget = memo(function NearestStopsWidget({
  nearestStops,
  onSelectCandidate,
}: NearestStopsWidgetProps) {
  const { fuel, next_fuel, restaurant, rest_area } = nearestStops;
  const hasAny = Boolean(fuel || next_fuel || restaurant || rest_area);

  if (!hasAny) {
    return (
      <View style={styles.container}>
        <EmptyRow />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {fuel ? (
        <NearestStopButton
          candidate={fuel}
          onPress={() => onSelectCandidate(fuel.poi)}
        />
      ) : null}
      {next_fuel ? (
        <NearestStopButton
          candidate={next_fuel}
          isNextFuel
          onPress={() => onSelectCandidate(next_fuel.poi)}
        />
      ) : null}
      {(fuel || next_fuel) && (restaurant || rest_area) ? (
        <View style={styles.divider} />
      ) : null}
      {restaurant ? (
        <NearestStopButton
          candidate={restaurant}
          onPress={() => onSelectCandidate(restaurant.poi)}
        />
      ) : null}
      {rest_area ? (
        <NearestStopButton
          candidate={rest_area}
          onPress={() => onSelectCandidate(rest_area.poi)}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    alignItems: "flex-end",
    gap: 6,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    width: "100%",
    backgroundColor: "rgba(148, 163, 184, 0.35)",
    marginVertical: 2,
  },
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 42,
    minWidth: 100,
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: "rgba(30, 41, 59, 0.9)",
    borderWidth: 1,
    borderColor: "rgba(148, 163, 184, 0.45)",
    shadowColor: "#000000",
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 6,
  },
  buttonSecondary: {
    borderColor: "rgba(234, 88, 12, 0.55)",
    backgroundColor: "rgba(30, 41, 59, 0.82)",
  },
  buttonAmberWarning: {
    borderColor: "#F59E0B",
    backgroundColor: "rgba(120, 53, 15, 0.88)",
    borderWidth: 1.5,
  },
  buttonPressed: {
    backgroundColor: "rgba(51, 65, 85, 0.95)",
    borderColor: "#60A5FA",
  },
  buttonEmpty: {
    backgroundColor: "rgba(15, 23, 42, 0.65)",
    borderColor: "rgba(148, 163, 184, 0.25)",
  },
  iconsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  distance: {
    color: "#F8FAFC",
    fontSize: 14,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  distanceAmberWarning: {
    color: "#FDE68A",
  },
  emptyDistance: {
    color: "#94A3B8",
    fontSize: 14,
    fontWeight: "700",
  },
});
