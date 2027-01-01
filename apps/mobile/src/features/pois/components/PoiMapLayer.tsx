import { useMemo } from "react";
import MapLibreGL from "@maplibre/maplibre-react-native";
import type { PoiDTO } from "@packride/shared-types";

export const POI_LAYER_VISUAL_STYLE = {
  fuelScale: 1.25,
  fuelOpacity: 1.0,
  fuelRadius: 10,
  otherScale: 0.85,
  otherOpacity: 0.65,
  otherRadius: 7,
  colors: {
    fuel: "#EA580C",
    rest_area: "#38BDF8",
    lodging: "#8B5CF6",
    restaurant: "#10B981",
    tourism: "#F59E0B",
  },
} as const;

export interface PoiMapLayerProps {
  pois: readonly PoiDTO[];
  onSelectPoi?: (poi: PoiDTO) => void;
}

/**
 * Memoized MapLibre layer highlighting `fuel` POIs at 1.25x scale / 100% opacity
 * vs 0.85x scale / 65% opacity for other categories (`CONST-ARCH-002`, `FR-003`).
 *
 * Design decision: uses `CircleLayer` with category-distinct vector colors
 * (instead of bitmap `SymbolLayer` sprites) so markers remain crisp across all
 * zoom levels and MapLibre styles without requiring bundled sprite assets.
 */
export function PoiMapLayer({ pois, onSelectPoi }: PoiMapLayerProps) {
  const fuelGeoJson = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: pois
        .filter((p) => p.category === "fuel")
        .map((p) => ({
          type: "Feature" as const,
          id: p.id,
          geometry: {
            type: "Point" as const,
            coordinates: [p.lng, p.lat] as [number, number],
          },
          properties: {
            id: p.id,
            category: p.category,
            name: p.name,
            scale: POI_LAYER_VISUAL_STYLE.fuelScale,
            opacity: POI_LAYER_VISUAL_STYLE.fuelOpacity,
            sortKey: 10,
          },
        })),
    }),
    [pois],
  );

  const otherGeoJson = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: pois
        .filter((p) => p.category !== "fuel")
        .map((p) => ({
          type: "Feature" as const,
          id: p.id,
          geometry: {
            type: "Point" as const,
            coordinates: [p.lng, p.lat] as [number, number],
          },
          properties: {
            id: p.id,
            category: p.category,
            name: p.name,
            scale: POI_LAYER_VISUAL_STYLE.otherScale,
            opacity: POI_LAYER_VISUAL_STYLE.otherOpacity,
            sortKey: 1,
          },
        })),
    }),
    [pois],
  );

  const handlePress = (event: {
    features?: Array<{ properties?: Record<string, unknown> | null }>;
  }) => {
    if (!onSelectPoi) {
      return;
    }
    const poiId = event.features?.[0]?.properties?.id;
    if (typeof poiId !== "string") {
      return;
    }
    const matched = pois.find((p) => p.id === poiId);
    if (matched) {
      onSelectPoi(matched);
    }
  };

  return (
    <>
      <MapLibreGL.ShapeSource
        id="packride-pois-other-source"
        shape={otherGeoJson}
        onPress={handlePress}
      >
        <MapLibreGL.CircleLayer
          id="packride-pois-other-circle"
          style={{
            circleRadius: POI_LAYER_VISUAL_STYLE.otherRadius * POI_LAYER_VISUAL_STYLE.otherScale,
            circleColor: [
              "match",
              ["get", "category"],
              "rest_area",
              POI_LAYER_VISUAL_STYLE.colors.rest_area,
              "lodging",
              POI_LAYER_VISUAL_STYLE.colors.lodging,
              "restaurant",
              POI_LAYER_VISUAL_STYLE.colors.restaurant,
              "tourism",
              POI_LAYER_VISUAL_STYLE.colors.tourism,
              POI_LAYER_VISUAL_STYLE.colors.rest_area,
            ],
            circleOpacity: POI_LAYER_VISUAL_STYLE.otherOpacity,
            circleStrokeWidth: 1.5,
            circleStrokeColor: "#FFFFFF",
            circleStrokeOpacity: POI_LAYER_VISUAL_STYLE.otherOpacity,
          }}
        />
      </MapLibreGL.ShapeSource>

      <MapLibreGL.ShapeSource
        id="packride-pois-fuel-source"
        shape={fuelGeoJson}
        onPress={handlePress}
      >
        <MapLibreGL.CircleLayer
          id="packride-pois-fuel-circle"
          style={{
            circleRadius: POI_LAYER_VISUAL_STYLE.fuelRadius * POI_LAYER_VISUAL_STYLE.fuelScale,
            circleColor: POI_LAYER_VISUAL_STYLE.colors.fuel,
            circleOpacity: POI_LAYER_VISUAL_STYLE.fuelOpacity,
            circleStrokeWidth: 2.5,
            circleStrokeColor: "#FFFFFF",
            circleStrokeOpacity: 1,
          }}
        />
      </MapLibreGL.ShapeSource>
    </>
  );
}
