export const GEO_CORE_PACKAGE = "@packride/geo-core" as const;

export {
  encodePolyline6,
  decodePolyline6,
  type LatLng,
} from "./polyline.ts";

export {
  computeCorridorBounds,
  type CorridorBounds,
} from "./corridor.ts";

export {
  haversineDistanceMeters,
  computeBearingDeg,
  computeCumulativeDistances,
  projectPointOntoPolyline,
  pointAtDistanceOnPolyline,
  slicePolylineFromPoint,
  OFF_ROUTE_DEFAULTS,
  angularDifferenceDeg,
  evaluateOffRoute,
  type PolylineProjectionResult,
  type PolylinePointResult,
  type SlicedPolylineResult,
  type OffRouteEvaluationInput,
  type OffRouteEvaluationResult,
} from "./linear-referencing.ts";

export {
  DRIVING_HYSTERESIS_DEFAULTS,
  createInitialDrivingHysteresisState,
  updateDrivingHysteresis,
  computeAdaptiveGpsIntervalMs,
  type DrivingHysteresisState,
} from "./driving-state.ts";

export {
  smoothGnssSample,
  getSpeedLimitFallbackKmh,
  isSpeeding,
  shouldAcceptTelemetryFrame,
  type RoadClass,
  type SmoothedGnssState,
} from "./telemetry-math.ts";

export {
  filterVisiblePeers,
  computeLaggingAlert,
  computeAntiOverlapOffsets,
  type PeerVisibilityInput,
  type LaggingCandidate,
  type LaggingInput,
  type LaggingAlertResult,
} from "./group-visibility.ts";

export {
  DEAD_RECKONING_DEFAULTS,
  computeDeadReckoningReferenceSpeedKmh,
  stepDeadReckoning,
  interpolateRecoveryPosition,
  type ReferenceSpeedInput,
  type DeadReckoningStepInput,
  type DeadReckoningMode,
  type DeadReckoningResult,
} from "./dead-reckoning.ts";

export {
  POI_ANTI_DETOUR_DEFAULTS,
  NEAREST_STOP_REFRESH_POLICIES,
  getNearestStopRefreshPolicy,
  isWithinSpainFuelCoverage,
  getOsmCellKey,
  getLookaheadPoiCellTargets,
  formatPoiDistance,
  projectPoisOntoRoute,
  evaluateNearestStops,
  type PoiCellTarget,
  type NearestStopRefreshBand,
  type NearestStopRefreshPolicy,
  type NearestStopCandidateItem,
  type EvaluateNearestStopsOptions,
  type NearestStopsResult,
} from "./pois.ts";

export {
  WAYPOINT_TRACKING_DEFAULTS,
  isHighwayRoadContext,
  evaluatePassedWaypoints,
  type TrackedWaypoint,
  type HighwayContextInput,
  type EvaluatePassedWaypointsInput,
  type EvaluatePassedWaypointsResult,
} from "./waypoint-tracking.ts";
