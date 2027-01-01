import { Pressable, StyleSheet, Text, View } from "react-native";
import type { PoiCategory } from "@packride/shared-types";

const CATEGORY_LABELS: Record<PoiCategory, string> = {
  fuel: "Gasolineras",
  rest_area: "Descanso",
  lodging: "Alojamiento",
  restaurant: "Restaurantes",
  tourism: "Turismo",
};

const ALL_CATEGORIES: readonly PoiCategory[] = [
  "fuel",
  "rest_area",
  "lodging",
  "restaurant",
  "tourism",
];

export interface PoiCategoryPickerProps {
  activeCategories: readonly PoiCategory[];
  hasLocalOverride: boolean;
  onToggleCategory: (category: PoiCategory) => void;
  onResetToGroupDefaults: () => void;
}

/**
 * Local per-user override picker for the 5 POI categories (FR-001, FR-002).
 * Does not mutate shared group settings.
 */
export function PoiCategoryPicker({
  activeCategories,
  hasLocalOverride,
  onToggleCategory,
  onResetToGroupDefaults,
}: PoiCategoryPickerProps) {
  const activeSet = new Set(activeCategories);

  return (
    <View style={styles.container} accessibilityLabel="Categorías de puntos de interés">
      <View style={styles.row}>
        {ALL_CATEGORIES.map((category) => {
          const isActive = activeSet.has(category);
          const isFuel = category === "fuel";
          return (
            <Pressable
              key={category}
              onPress={() => onToggleCategory(category)}
              style={[
                styles.chip,
                isActive && (isFuel ? styles.chipFuelActive : styles.chipActive),
              ]}
              accessibilityRole="button"
              accessibilityState={{ selected: isActive }}
              accessibilityLabel={`${CATEGORY_LABELS[category]} ${isActive ? "activo" : "inactivo"}`}
            >
              <Text
                style={[
                  styles.chipText,
                  isActive && styles.chipTextActive,
                ]}
              >
                {CATEGORY_LABELS[category]}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {hasLocalOverride ? (
        <Pressable
          onPress={onResetToGroupDefaults}
          style={styles.resetButton}
          accessibilityRole="button"
        >
          <Text style={styles.resetText}>Restablecer del grupo</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 8,
  },
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "rgba(15, 23, 42, 0.72)",
    borderWidth: 1,
    borderColor: "rgba(148, 163, 184, 0.35)",
  },
  chipActive: {
    backgroundColor: "#2563EB",
    borderColor: "#60A5FA",
  },
  chipFuelActive: {
    backgroundColor: "#EA580C",
    borderColor: "#FB923C",
  },
  chipText: {
    color: "#CBD5E1",
    fontSize: 12,
    fontWeight: "600",
  },
  chipTextActive: {
    color: "#FFFFFF",
  },
  resetButton: {
    alignSelf: "flex-start",
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  resetText: {
    color: "#93C5FD",
    fontSize: 11,
    fontWeight: "600",
  },
});
