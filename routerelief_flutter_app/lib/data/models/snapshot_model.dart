import '../../core/utils/formatters.dart';

class ServiceMetric {
  const ServiceMetric({
    required this.name,
    required this.eligible,
    required this.outwardServed,
    required this.completeServed,
    this.outwardPct,
    this.completePct,
    this.avgOutboundMin,
    this.unreachableCount = 0,
  });

  final String name;
  final int eligible;
  final int outwardServed;
  final int completeServed;
  final double? outwardPct;
  final double? completePct;
  final double? avgOutboundMin;
  final int unreachableCount;

  factory ServiceMetric.fromJson(String name, Map<String, dynamic> json) {
    return ServiceMetric(
      name: name,
      eligible: Formatters.asInt(json['eligible']) ?? 0,
      outwardServed: Formatters.asInt(json['outward_served']) ?? 0,
      completeServed: Formatters.asInt(json['complete_served']) ?? 0,
      outwardPct: Formatters.asDouble(json['outward_pct']),
      completePct: Formatters.asDouble(json['complete_pct']),
      avgOutboundMin: Formatters.asDouble(json['avg_outbound_min']),
      unreachableCount: Formatters.asInt(json['unreachable_count']) ?? 0,
    );
  }
}

class SnapshotMetrics {
  const SnapshotMetrics({
    required this.eligiblePairs,
    required this.outwardServed,
    required this.outwardPct,
    required this.withinThreshold,
    required this.withinThresholdPct,
    required this.completeServed,
    required this.completePct,
    required this.partialOnly,
    required this.unreachableCount,
    required this.isolatedZoneCount,
    required this.isolatedZones,
    required this.missingServiceZones,
    this.avgOutboundMin,
    this.medianOutboundMin,
    this.avgRoundtripTravelMin,
    this.byService = const {},
    this.failureReasons = const {},
    this.lossRestoredPct,
    this.baselineCompletePct,
    this.gainPpVsDisrupted,
  });

  final int eligiblePairs;
  final int outwardServed;
  final double? outwardPct;
  final int withinThreshold;
  final double? withinThresholdPct;
  final int completeServed;
  final double? completePct;
  final int partialOnly;
  final int unreachableCount;
  final int isolatedZoneCount;
  final List<String> isolatedZones;
  final List<String> missingServiceZones;
  final double? avgOutboundMin;
  final double? medianOutboundMin;
  final double? avgRoundtripTravelMin;
  final Map<String, ServiceMetric> byService;
  final Map<String, int> failureReasons;
  final double? lossRestoredPct;
  final double? baselineCompletePct;
  final double? gainPpVsDisrupted;

  factory SnapshotMetrics.fromJson(Map<String, dynamic> json) {
    final byServiceRaw = Formatters.asMap(json['by_service']);
    final byService = <String, ServiceMetric>{};
    byServiceRaw.forEach((k, v) {
      if (v is Map) {
        byService[k] = ServiceMetric.fromJson(k, Formatters.asMap(v));
      }
    });

    final reasonsRaw = Formatters.asMap(json['failure_reasons']);
    final reasons = <String, int>{};
    reasonsRaw.forEach((k, v) {
      final n = Formatters.asInt(v);
      if (n != null) reasons[k] = n;
    });

    final comparison = Formatters.asMap(json['comparison']);

    return SnapshotMetrics(
      eligiblePairs: Formatters.asInt(json['eligible_pairs']) ?? 0,
      outwardServed: Formatters.asInt(json['outward_served']) ?? 0,
      outwardPct: Formatters.asDouble(json['outward_pct']),
      withinThreshold: Formatters.asInt(json['within_threshold']) ?? 0,
      withinThresholdPct: Formatters.asDouble(json['within_threshold_pct']),
      completeServed: Formatters.asInt(json['complete_served']) ?? 0,
      completePct: Formatters.asDouble(json['complete_pct']),
      partialOnly: Formatters.asInt(json['partial_only']) ?? 0,
      unreachableCount: Formatters.asInt(json['unreachable_count']) ?? 0,
      isolatedZoneCount: Formatters.asInt(json['isolated_zone_count']) ?? 0,
      isolatedZones: Formatters.asStringList(json['isolated_zones']),
      missingServiceZones: Formatters.asStringList(json['missing_service_zones']),
      avgOutboundMin: Formatters.asDouble(json['avg_outbound_min']),
      medianOutboundMin: Formatters.asDouble(json['median_outbound_min']),
      avgRoundtripTravelMin: Formatters.asDouble(json['avg_roundtrip_travel_min']),
      byService: byService,
      failureReasons: reasons,
      lossRestoredPct: Formatters.asDouble(comparison['loss_restored_pct']),
      baselineCompletePct: Formatters.asDouble(comparison['baseline_complete_pct']),
      gainPpVsDisrupted: Formatters.asDouble(comparison['gain_pp_vs_disrupted']),
    );
  }
}

class MaskSummary {
  const MaskSummary({
    this.closedWalkSegmentIds = const [],
    this.closedBusSegmentIds = const [],
    this.closedBridgeIds = const [],
    this.skippedBoardingStopIds = const [],
    this.fullyClosedStopIds = const [],
    this.cancelledTripIds = const [],
    this.suspendedRouteIds = const [],
    this.floodPolygonCount = 0,
  });

  final List<String> closedWalkSegmentIds;
  final List<String> closedBusSegmentIds;
  final List<String> closedBridgeIds;
  final List<String> skippedBoardingStopIds;
  final List<String> fullyClosedStopIds;
  final List<String> cancelledTripIds;
  final List<String> suspendedRouteIds;
  final int floodPolygonCount;

  int get totalClosedRoadSegments => {
        ...closedWalkSegmentIds,
        ...closedBusSegmentIds,
      }.length;

  int get totalAffectedStops => {
        ...skippedBoardingStopIds,
        ...fullyClosedStopIds,
      }.length;

  factory MaskSummary.fromJson(Map<String, dynamic> json) {
    final floods = json['flood_polygons'];
    return MaskSummary(
      closedWalkSegmentIds: Formatters.asStringList(json['closed_walk_segment_ids']),
      closedBusSegmentIds: Formatters.asStringList(json['closed_bus_segment_ids']),
      closedBridgeIds: Formatters.asStringList(json['closed_bridge_ids']),
      skippedBoardingStopIds: Formatters.asStringList(json['skipped_boarding_stop_ids']),
      fullyClosedStopIds: Formatters.asStringList(json['fully_closed_stop_ids']),
      cancelledTripIds: Formatters.asStringList(json['cancelled_trip_ids']),
      suspendedRouteIds: Formatters.asStringList(json['suspended_route_ids']),
      floodPolygonCount: floods is List ? floods.length : 0,
    );
  }
}

class ActiveShuttle {
  const ActiveShuttle({
    required this.id,
    required this.name,
    this.vehiclesNeeded,
    this.busHours,
  });

  final String id;
  final String name;
  final int? vehiclesNeeded;
  final double? busHours;

  factory ActiveShuttle.fromJson(Map<String, dynamic> json) => ActiveShuttle(
        id: (json['id'] ?? '').toString(),
        name: (json['name'] ?? json['id'] ?? 'Shuttle').toString(),
        vehiclesNeeded: Formatters.asInt(json['vehicles_needed']),
        busHours: Formatters.asDouble(json['bus_hours']),
      );
}

class SnapshotModel {
  const SnapshotModel({
    required this.snapshotId,
    required this.scenarioId,
    required this.datasetId,
    required this.revision,
    required this.phase,
    required this.serviceDate,
    this.createdAt,
    this.activeTripCount,
    this.suspendedTripCount,
    required this.maskSummary,
    required this.metrics,
    this.activeShuttles = const [],
    this.featuredRouteCount = 0,
  });

  final String snapshotId;
  final String scenarioId;
  final String datasetId;
  final int revision;
  final String phase;
  final String serviceDate;
  final String? createdAt;
  final int? activeTripCount;
  final int? suspendedTripCount;
  final MaskSummary maskSummary;
  final SnapshotMetrics metrics;
  final List<ActiveShuttle> activeShuttles;
  final int featuredRouteCount;

  factory SnapshotModel.fromJson(Map<String, dynamic> json) {
    final routes = json['featured_routes'];
    return SnapshotModel(
      snapshotId: (json['snapshot_id'] ?? '').toString(),
      scenarioId: (json['scenario_id'] ?? '').toString(),
      datasetId: (json['dataset_id'] ?? '').toString(),
      revision: Formatters.asInt(json['revision']) ?? 0,
      phase: (json['phase'] ?? 'baseline').toString(),
      serviceDate: (json['service_date'] ?? '').toString(),
      createdAt: json['created_at']?.toString(),
      activeTripCount: Formatters.asInt(json['active_trip_count']),
      suspendedTripCount: Formatters.asInt(json['suspended_trip_count']),
      maskSummary: MaskSummary.fromJson(Formatters.asMap(json['mask_summary'])),
      metrics: SnapshotMetrics.fromJson(Formatters.asMap(json['metrics'])),
      activeShuttles: Formatters.asMapList(json['active_shuttles'])
          .map(ActiveShuttle.fromJson)
          .toList(),
      featuredRouteCount: routes is List ? routes.length : 0,
    );
  }
}
