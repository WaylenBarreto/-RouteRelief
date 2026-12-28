import '../../core/config/app_config.dart';
import '../../core/utils/formatters.dart';

class DatasetSummary {
  const DatasetSummary({
    required this.datasetId,
    required this.name,
    this.description = '',
    this.isSynthetic = false,
  });

  final String datasetId;
  final String name;
  final String description;
  final bool isSynthetic;

  factory DatasetSummary.fromJson(Map<String, dynamic> json) {
    return DatasetSummary(
      datasetId: (json['dataset_id'] ?? json['id'] ?? '').toString(),
      name: (json['name'] ?? json['dataset_id'] ?? json['id'] ?? 'Dataset').toString(),
      description: (json['description'] ?? '').toString(),
      isSynthetic: json['is_synthetic'] == true,
    );
  }
}

class BridgeItem {
  const BridgeItem({
    required this.id,
    required this.name,
    required this.segmentIds,
    this.layer = 1,
  });

  final String id;
  final String name;
  final List<String> segmentIds;
  final int layer;

  factory BridgeItem.fromJson(Map<String, dynamic> json) => BridgeItem(
        id: (json['id'] ?? '').toString(),
        name: (json['name'] ?? json['id'] ?? 'Bridge').toString(),
        segmentIds: Formatters.asStringList(json['segment_ids']),
        layer: Formatters.asInt(json['layer']) ?? 1,
      );
}

class TransitRouteItem {
  const TransitRouteItem({
    required this.id,
    required this.shortName,
    required this.longName,
    required this.color,
  });

  final String id;
  final String shortName;
  final String longName;
  final String color;

  factory TransitRouteItem.fromJson(Map<String, dynamic> json) => TransitRouteItem(
        id: (json['id'] ?? '').toString(),
        shortName: (json['short_name'] ?? json['id'] ?? '').toString(),
        longName: (json['long_name'] ?? json['short_name'] ?? '').toString(),
        color: (json['color'] ?? '38D4CF').toString(),
      );
}

class StopItem {
  const StopItem({
    required this.id,
    required this.name,
    this.wheelchairBoarding = '0',
    this.approvedShuttle = false,
  });

  final String id;
  final String name;
  final String wheelchairBoarding;
  final bool approvedShuttle;

  factory StopItem.fromJson(Map<String, dynamic> json) => StopItem(
        id: (json['id'] ?? '').toString(),
        name: (json['name'] ?? json['id'] ?? 'Stop').toString(),
        wheelchairBoarding: (json['wheelchair_boarding'] ?? '0').toString(),
        approvedShuttle: json['approved_shuttle'] == true,
      );
}

class DatasetManifest {
  const DatasetManifest({
    required this.datasetId,
    required this.name,
    required this.description,
    required this.isSynthetic,
    required this.source,
    required this.attribution,
    required this.license,
    required this.serviceDate,
    required this.centerLon,
    required this.centerLat,
    required this.bounds,
    required this.counts,
    required this.eligiblePairCount,
    required this.originNames,
    required this.facilityNames,
    required this.bridges,
    required this.routes,
    required this.stops,
    required this.serviceTypes,
    required this.dataGaps,
    required this.assumptions,
    required this.hasDemand,
  });

  final String datasetId;
  final String name;
  final String description;
  final bool isSynthetic;
  final String source;
  final String attribution;
  final String license;
  final String serviceDate;
  final double centerLon;
  final double centerLat;
  final List<double> bounds;
  final Map<String, int> counts;
  final int eligiblePairCount;
  final Map<String, String> originNames;
  final Map<String, String> facilityNames;
  final List<BridgeItem> bridges;
  final List<TransitRouteItem> routes;
  final List<StopItem> stops;
  final List<String> serviceTypes;
  final List<String> dataGaps;
  final List<String> assumptions;
  final bool hasDemand;

  factory DatasetManifest.fromJson(Map<String, dynamic> json) {
    final centerRaw = json['center'];
    double lon = AppConfig.defaultCenterLon;
    double lat = AppConfig.defaultCenterLat;
    if (centerRaw is List && centerRaw.length >= 2) {
      lon = Formatters.asDouble(centerRaw[0]) ?? lon;
      lat = Formatters.asDouble(centerRaw[1]) ?? lat;
    }

    final countsRaw = Formatters.asMap(json['counts']);
    final counts = <String, int>{};
    countsRaw.forEach((k, v) {
      final n = Formatters.asInt(v);
      if (n != null) counts[k] = n;
    });

    final boundsRaw = json['bounds'];
    final bounds = boundsRaw is List
        ? boundsRaw.map((e) => Formatters.asDouble(e) ?? 0.0).toList()
        : const <double>[];

    Map<String, String> toStringMap(dynamic raw) {
      final m = Formatters.asMap(raw);
      return m.map((k, v) => MapEntry(k, v.toString()));
    }

    return DatasetManifest(
      datasetId: (json['dataset_id'] ?? AppConfig.defaultDatasetFallback).toString(),
      name: (json['name'] ?? 'Panjim').toString(),
      description: (json['description'] ?? '').toString(),
      isSynthetic: json['is_synthetic'] == true,
      source: (json['source'] ?? '').toString(),
      attribution: (json['attribution'] ?? '').toString(),
      license: (json['license'] ?? '').toString(),
      serviceDate: (json['service_date'] ?? '').toString(),
      centerLon: lon,
      centerLat: lat,
      bounds: bounds,
      counts: counts,
      eligiblePairCount: Formatters.asInt(json['eligible_pair_count']) ?? 0,
      originNames: toStringMap(json['origin_names']),
      facilityNames: toStringMap(json['facility_names']),
      bridges: Formatters.asMapList(json['bridges']).map(BridgeItem.fromJson).toList(),
      routes: Formatters.asMapList(json['routes']).map(TransitRouteItem.fromJson).toList(),
      stops: Formatters.asMapList(json['stops']).map(StopItem.fromJson).toList(),
      serviceTypes: Formatters.asStringList(json['service_types']),
      dataGaps: Formatters.asStringList(json['data_gaps']),
      assumptions: Formatters.asStringList(json['assumptions']),
      hasDemand: json['has_demand'] == true,
    );
  }
}
