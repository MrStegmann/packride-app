import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Top3Result } from "@packride/geo-core";
import type {
  PoiDTO,
  Top3CandidateDTO,
  Top3Layout,
} from "@packride/shared-types";

export interface Top3WidgetProps {
  top3: Top3Result;
  onToggleLayout: (next: Top3Layout) => void;
  onSelectCandidate: (poi: PoiDTO) => void;
  pricesOutOfCoverage?: boolean;
}

function CandidateRow({
  candidate,
  onPress,
}: {
  candidate: Top3CandidateDTO;
  onPress: () => void;
}) {
  const isFuel = candidate.poi.category === "fuel";
  const g95 = candidate.poi.fuel_prices?.gasolina_95;

  return (
    <Pressable
      style={styles.row}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Proponer parada ${candidate.poi.name} a ${candidate.formatted_distance}`}
    >
      <View style={styles.rowLeft}>
        <View style={[styles.dot, isFuel ? styles.dotFuel : styles.dotOther]} />
        <Text style={styles.name} numberOfLines={1}>
          {candidate.poi.name}
        </Text>
      </View>
      <View style={styles.rowRight}>
        {isFuel && g95 !== null && g95 !== undefined ? (
          <Text style={styles.price}>{g95.toFixed(3)} €/L</Text>
        ) : null}
        <Text style={styles.distance}>{candidate.formatted_distance}</Text>
      </View>
    </Pressable>
  );
}

/**
 * Compact Top 3 anti-detour widget supporting `separated` and `unified` layouts (FR-004..FR-007).
 */
export function Top3Widget({
  top3,
  onToggleLayout,
  onSelectCandidate,
  pricesOutOfCoverage = false,
}: Top3WidgetProps) {
  const nextLayout: Top3Layout =
    top3.layout === "separated" ? "unified" : "separated";

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Top 3 en ruta</Text>
        <Pressable
          onPress={() => onToggleLayout(nextLayout)}
          style={styles.layoutBtn}
          accessibilityRole="button"
        >
          <Text style={styles.layoutBtnText}>
            {top3.layout === "separated" ? "Separado" : "Unificado"}
          </Text>
        </Pressable>
      </View>

      {pricesOutOfCoverage ? (
        <Text style={styles.coverageHint}>
          Precios oficiales no disponibles fuera de España
        </Text>
      ) : null}

      {top3.layout === "separated" ? (
        <View style={styles.sections}>
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Gasolineras</Text>
            {top3.fuel.length === 0 ? (
              <Text style={styles.empty}>Sin gasolineras válidas</Text>
            ) : (
              top3.fuel.map((c) => (
                <CandidateRow
                  key={c.poi.id}
                  candidate={c}
                  onPress={() => onSelectCandidate(c.poi)}
                />
              ))
            )}
          </View>
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Otras paradas</Text>
            {top3.other.length === 0 ? (
              <Text style={styles.empty}>Sin paradas válidas</Text>
            ) : (
              top3.other.map((c) => (
                <CandidateRow
                  key={c.poi.id}
                  candidate={c}
                  onPress={() => onSelectCandidate(c.poi)}
                />
              ))
            )}
          </View>
        </View>
      ) : (
        <View style={styles.section}>
          {top3.items.length === 0 ? (
            <Text style={styles.empty}>Sin POIs válidos en tu sentido</Text>
          ) : (
            top3.items.map((c) => (
              <CandidateRow
                key={c.poi.id}
                candidate={c}
                onPress={() => onSelectCandidate(c.poi)}
              />
            ))
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: "rgba(15, 23, 42, 0.88)",
    borderRadius: 12,
    padding: 10,
    gap: 6,
    borderWidth: 1,
    borderColor: "rgba(148, 163, 184, 0.25)",
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  title: {
    color: "#F8FAFC",
    fontSize: 13,
    fontWeight: "700",
  },
  layoutBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: "rgba(59, 130, 246, 0.25)",
  },
  layoutBtnText: {
    color: "#BFDBFE",
    fontSize: 11,
    fontWeight: "600",
  },
  coverageHint: {
    color: "#FCD34D",
    fontSize: 11,
  },
  sections: {
    gap: 6,
  },
  section: {
    gap: 4,
  },
  sectionLabel: {
    color: "#94A3B8",
    fontSize: 11,
    fontWeight: "600",
    textTransform: "uppercase",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 4,
    paddingHorizontal: 6,
    borderRadius: 8,
    backgroundColor: "rgba(30, 41, 59, 0.7)",
  },
  rowLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flex: 1,
  },
  rowRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  dotFuel: {
    backgroundColor: "#EA580C",
  },
  dotOther: {
    backgroundColor: "#38BDF8",
  },
  name: {
    color: "#F1F5F9",
    fontSize: 12,
    fontWeight: "600",
    flexShrink: 1,
  },
  price: {
    color: "#FDBA74",
    fontSize: 11,
    fontWeight: "600",
  },
  distance: {
    color: "#E2E8F0",
    fontSize: 12,
    fontWeight: "700",
  },
  empty: {
    color: "#64748B",
    fontSize: 11,
    fontStyle: "italic",
  },
});
