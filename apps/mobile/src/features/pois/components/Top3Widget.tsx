import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Line, Path, Rect } from "react-native-svg";
import type { Top3Result } from "@packride/geo-core";
import type {
  PoiCategory,
  PoiDTO,
  Top3CandidateDTO,
  Top3Layout,
} from "@packride/shared-types";
import { POI_LAYER_VISUAL_STYLE } from "./PoiMapLayer.tsx";

export interface Top3WidgetProps {
  top3: Top3Result;
  onToggleLayout?: (next: Top3Layout) => void;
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
          <Rect
            x={7}
            y={6}
            width={5}
            height={4}
            rx={0.5}
            fill={stroke}
          />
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

function CandidateRow({
  candidate,
  onPress,
}: {
  candidate: Top3CandidateDTO;
  onPress: () => void;
}) {
  return (
    <Pressable
      style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
      onPress={onPress}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={`Proponer parada ${candidate.poi.name} a ${candidate.formatted_distance}`}
    >
      <PoiCategoryIcon category={candidate.poi.category} size={20} />
      <Text style={styles.distance} numberOfLines={1}>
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
      <PoiCategoryIcon category="fuel" size={20} color="#64748B" />
      <Text style={styles.emptyDistance}>—</Text>
    </View>
  );
}

const REQUIRED_FUEL_SLOTS = 3;

/**
 * Glove-friendly Top 3 anti-detour widget.
 * Renders each candidate as an individual pressable button displaying
 * the category icon and remaining distance.
 * In `separated` layout, always renders 3 gas station slots (using placeholder
 * buttons when fewer than 3 candidates are currently available).
 */
export const Top3Widget = memo(function Top3Widget({
  top3,
  onSelectCandidate,
}: Top3WidgetProps) {
  if (top3.layout === "separated") {
    const fuelItems = top3.fuel.slice(0, REQUIRED_FUEL_SLOTS);
    const missingFuelSlots = Math.max(0, REQUIRED_FUEL_SLOTS - fuelItems.length);
    const hasOther = top3.other.length > 0;

    return (
      <View style={styles.container}>
        {fuelItems.map((c) => (
          <CandidateRow
            key={c.poi.id}
            candidate={c}
            onPress={() => onSelectCandidate(c.poi)}
          />
        ))}
        {Array.from({ length: missingFuelSlots }, (_, index) => (
          <EmptyRow key={`fuel-placeholder-${index}`} />
        ))}
        {hasOther ? <View style={styles.divider} /> : null}
        {top3.other.map((c) => (
          <CandidateRow
            key={c.poi.id}
            candidate={c}
            onPress={() => onSelectCandidate(c.poi)}
          />
        ))}
      </View>
    );
  }

  if (top3.items.length === 0) {
    return (
      <View style={styles.container}>
        <EmptyRow />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {top3.items.map((c) => (
        <CandidateRow
          key={c.poi.id}
          candidate={c}
          onPress={() => onSelectCandidate(c.poi)}
        />
      ))}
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
    minWidth: 96,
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
  buttonPressed: {
    backgroundColor: "rgba(51, 65, 85, 0.95)",
    borderColor: "#60A5FA",
  },
  buttonEmpty: {
    backgroundColor: "rgba(15, 23, 42, 0.65)",
    borderColor: "rgba(148, 163, 184, 0.25)",
  },
  distance: {
    color: "#F8FAFC",
    fontSize: 14,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  emptyDistance: {
    color: "#94A3B8",
    fontSize: 14,
    fontWeight: "700",
  },
});
