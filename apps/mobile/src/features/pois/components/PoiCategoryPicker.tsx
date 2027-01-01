import { Pressable, StyleSheet, Switch, Text, View } from "react-native";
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
      {ALL_CATEGORIES.map((category) => {
        const isActive = activeSet.has(category);
        const isFuel = category === "fuel";
        return (
          <View key={category} style={styles.toggleRow}>
            <Text style={styles.toggleLabel}>{CATEGORY_LABELS[category]}</Text>
            <Switch
              value={isActive}
              onValueChange={() => onToggleCategory(category)}
              trackColor={{
                false: "#475569",
                true: isFuel ? "#EA580C" : "#2563EB",
              }}
              thumbColor="#F8FAFC"
              accessibilityLabel={`${CATEGORY_LABELS[category]} ${isActive ? "activo" : "inactivo"}`}
            />
          </View>
        );
      })}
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
    gap: 4,
  },
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 1,
  },
  toggleLabel: {
    color: "#F8FAFC",
    fontSize: 14,
    fontWeight: "500",
    flex: 1,
    marginRight: 10,
  },
  resetButton: {
    alignSelf: "flex-start",
    paddingVertical: 4,
    paddingHorizontal: 2,
  },
  resetText: {
    color: "#93C5FD",
    fontSize: 12,
    fontWeight: "600",
  },
});
