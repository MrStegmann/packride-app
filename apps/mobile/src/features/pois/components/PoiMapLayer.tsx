import { memo, useCallback, useMemo } from "react";
import MapLibreGL from "@maplibre/maplibre-react-native";
import type { PoiDTO } from "@packride/shared-types";
import {
  FUEL_STOP_MATCH_RADIUS_M,
  POI_LAYER_VISUAL_STYLE,
  partitionPoisForMap,
  type PartitionedPois,
} from "./poi-map-utils.ts";

export {
  FUEL_STOP_MATCH_RADIUS_M,
  POI_LAYER_VISUAL_STYLE,
  partitionPoisForMap,
  type PartitionedPois,
};

export const FUEL_MARKER_IMAGE_NAME = "fuel-marker";
// eslint-disable-next-line @typescript-eslint/no-require-imports
export const FUEL_MARKER_ASSET = require("../../../../assets/fuel-marker.png") as number;

export interface PoiMapLayerProps {
  pois: readonly PoiDTO[];
  /** When true, tones down non-stop POIs so the added fuel stop stands out clearly. */
  hasActiveFuelStop?: boolean;
  onSelectPoi?: (poi: PoiDTO) => void;
}

/**
 * Memoized MapLibre layer for background (non-stop) POIs.
 * Renders below route lines and tracking markers so roads and rider positions
 * remain unobstructed. Automatically dims and shrinks regular gas stations when
 * a gas station has been added as a route stop.
 */
export const PoiMapLayer = memo(function PoiMapLayer({
  pois,
  hasActiveFuelStop = false,
  onSelectPoi,
}: PoiMapLayerProps) {
  const fuelRadius = hasActiveFuelStop
    ? POI_LAYER_VISUAL_STYLE.fuelReducedRadius * POI_LAYER_VISUAL_STYLE.fuelReducedScale
    : POI_LAYER_VISUAL_STYLE.fuelRadius * POI_LAYER_VISUAL_STYLE.fuelScale;
  const fuelOpacity = hasActiveFuelStop
    ? POI_LAYER_VISUAL_STYLE.fuelReducedOpacity
    : POI_LAYER_VISUAL_STYLE.fuelOpacity;
  const fuelIconSize = hasActiveFuelStop
    ? POI_LAYER_VISUAL_STYLE.fuelReducedIconSize
    : POI_LAYER_VISUAL_STYLE.fuelIconSize;
  const fuelIconOpacity = hasActiveFuelStop
    ? POI_LAYER_VISUAL_STYLE.fuelReducedIconOpacity
    : POI_LAYER_VISUAL_STYLE.fuelOpacity;
  const fuelStrokeWidth = hasActiveFuelStop
    ? POI_LAYER_VISUAL_STYLE.fuelReducedStrokeWidth
    : POI_LAYER_VISUAL_STYLE.fuelStrokeWidth;

  const otherRadius = hasActiveFuelStop
    ? POI_LAYER_VISUAL_STYLE.otherRadius * POI_LAYER_VISUAL_STYLE.otherReducedScale
    : POI_LAYER_VISUAL_STYLE.otherRadius * POI_LAYER_VISUAL_STYLE.otherScale;
  const otherOpacity = hasActiveFuelStop
    ? POI_LAYER_VISUAL_STYLE.otherReducedOpacity
    : POI_LAYER_VISUAL_STYLE.otherOpacity;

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
            sortKey: 5,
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
            sortKey: 1,
          },
        })),
    }),
    [pois],
  );

  const handlePress = useCallback(
    (event: {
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
    },
    [onSelectPoi, pois],
  );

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
            circleRadius: otherRadius,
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
            circleOpacity: otherOpacity,
            circleStrokeWidth: POI_LAYER_VISUAL_STYLE.otherStrokeWidth,
            circleStrokeColor: "#FFFFFF",
            circleStrokeOpacity: otherOpacity,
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
            circleRadius: fuelRadius,
            circleColor: POI_LAYER_VISUAL_STYLE.colors.fuel,
            circleOpacity: fuelOpacity,
            circleStrokeWidth: fuelStrokeWidth,
            circleStrokeColor: "#FFFFFF",
            circleStrokeOpacity: fuelOpacity,
          }}
        />
        <MapLibreGL.SymbolLayer
          id="packride-pois-fuel-icon"
          style={{
            iconImage: FUEL_MARKER_IMAGE_NAME,
            iconSize: fuelIconSize,
            iconColor: "#FFFFFF",
            iconOpacity: fuelIconOpacity,
            iconAllowOverlap: true,
            iconIgnorePlacement: true,
          }}
        />
      </MapLibreGL.ShapeSource>
    </>
  );
});

export interface FuelStopHighlightLayerProps {
  fuelStops: readonly PoiDTO[];
  onSelectPoi?: (poi: PoiDTO) => void;
}

/**
 * Highlighted MapLibre layer for gas stations added as an active route stop.
 * Place above route/waypoint layers and below rider tracking layers so the
 * stop stands out cleanly without ever obscuring riders or roads.
 */
export const FuelStopHighlightLayer = memo(function FuelStopHighlightLayer({
  fuelStops,
  onSelectPoi,
}: FuelStopHighlightLayerProps) {
  const stopGeoJson = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: fuelStops.map((p) => ({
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
          isStop: true,
          sortKey: 20,
        },
      })),
    }),
    [fuelStops],
  );

  const handlePress = useCallback(
    (event: {
      features?: Array<{ properties?: Record<string, unknown> | null }>;
    }) => {
      if (!onSelectPoi) {
        return;
      }
      const poiId = event.features?.[0]?.properties?.id;
      if (typeof poiId !== "string") {
        return;
      }
      const matched = fuelStops.find((p) => p.id === poiId);
      if (matched) {
        onSelectPoi(matched);
      }
    },
    [onSelectPoi, fuelStops],
  );

  if (fuelStops.length === 0) {
    return null;
  }

  return (
    <MapLibreGL.ShapeSource
      id="packride-pois-fuel-stop-source"
      shape={stopGeoJson}
      onPress={handlePress}
    >
      <MapLibreGL.CircleLayer
        id="packride-pois-fuel-stop-halo"
        style={{
          circleRadius: POI_LAYER_VISUAL_STYLE.fuelStopHaloRadius,
          circleColor: POI_LAYER_VISUAL_STYLE.colors.fuel,
          circleOpacity: POI_LAYER_VISUAL_STYLE.fuelStopHaloOpacity,
          circleStrokeWidth: POI_LAYER_VISUAL_STYLE.fuelStopHaloStrokeWidth,
          circleStrokeColor: POI_LAYER_VISUAL_STYLE.fuelStopHaloStrokeColor,
          circleStrokeOpacity: 0.9,
        }}
      />
      <MapLibreGL.CircleLayer
        id="packride-pois-fuel-stop-circle"
        style={{
          circleRadius: POI_LAYER_VISUAL_STYLE.fuelStopRadius,
          circleColor: POI_LAYER_VISUAL_STYLE.colors.fuel,
          circleOpacity: POI_LAYER_VISUAL_STYLE.fuelStopOpacity,
          circleStrokeWidth: POI_LAYER_VISUAL_STYLE.fuelStopStrokeWidth,
          circleStrokeColor: "#FFFFFF",
          circleStrokeOpacity: 1,
        }}
      />
      <MapLibreGL.SymbolLayer
        id="packride-pois-fuel-stop-icon"
        style={{
          iconImage: FUEL_MARKER_IMAGE_NAME,
          iconSize: POI_LAYER_VISUAL_STYLE.fuelStopIconSize,
          iconColor: "#FFFFFF",
          iconOpacity: POI_LAYER_VISUAL_STYLE.fuelStopOpacity,
          iconAllowOverlap: true,
          iconIgnorePlacement: true,
        }}
      />
    </MapLibreGL.ShapeSource>
  );
});
