import 'package:latlong2/latlong.dart';

import '../../core/utils/formatters.dart';

enum GeoGeometryType { point, lineString, polygon, unknown }

class GeoJsonFeature {
  const GeoJsonFeature({
    required this.id,
    required this.geometryType,
    required this.properties,
    this.point,
    this.linePoints = const [],
    this.polygonRings = const [],
  });

  final String id;
  final GeoGeometryType geometryType;
  final Map<String, dynamic> properties;
  final LatLng? point;
  final List<LatLng> linePoints;
  final List<List<LatLng>> polygonRings;

  String get featureKind =>
      (properties['feature_kind'] ?? properties['kind'] ?? 'feature').toString();

  String get displayName {
    final name = properties['name'] ?? properties['label'] ?? properties['id'] ?? id;
    return name.toString();
  }

  String get status => (properties['status'] ?? 'open').toString();

  bool get isClosed => status == 'closed';

  static LatLng? _coordToLatLng(dynamic raw) {
    if (raw is! List || raw.length < 2) return null;
    final lon = Formatters.asDouble(raw[0]);
    final lat = Formatters.asDouble(raw[1]);
    if (lon == null || lat == null) return null;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
    return LatLng(lat, lon);
  }

  factory GeoJsonFeature.fromJson(Map<String, dynamic> json, int fallbackIndex) {
    final props = Formatters.asMap(json['properties']);
    final geom = Formatters.asMap(json['geometry']);
    final typeStr = (geom['type'] ?? '').toString();
    final coords = geom['coordinates'];
    final id = (json['id'] ?? props['id'] ?? 'feat_$fallbackIndex').toString();

    if (typeStr == 'Point') {
      return GeoJsonFeature(
        id: id,
        geometryType: GeoGeometryType.point,
        properties: props,
        point: _coordToLatLng(coords),
      );
    }

    if (typeStr == 'LineString' && coords is List) {
      final pts = <LatLng>[];
      for (final c in coords) {
        final p = _coordToLatLng(c);
        if (p != null) pts.add(p);
      }
      return GeoJsonFeature(
        id: id,
        geometryType: GeoGeometryType.lineString,
        properties: props,
        linePoints: pts,
      );
    }

    if (typeStr == 'Polygon' && coords is List) {
      final rings = <List<LatLng>>[];
      for (final ringRaw in coords) {
        if (ringRaw is! List) continue;
        final ring = <LatLng>[];
        for (final c in ringRaw) {
          final p = _coordToLatLng(c);
          if (p != null) ring.add(p);
        }
        if (ring.length >= 3) rings.add(ring);
      }
      return GeoJsonFeature(
        id: id,
        geometryType: GeoGeometryType.polygon,
        properties: props,
        polygonRings: rings,
      );
    }

    return GeoJsonFeature(
      id: id,
      geometryType: GeoGeometryType.unknown,
      properties: props,
    );
  }
}

class GeoJsonCollection {
  const GeoJsonCollection({
    required this.datasetId,
    required this.features,
    this.snapshotId,
    this.phase,
    this.revision,
    this.isFromSnapshot = false,
  });

  final String datasetId;
  final List<GeoJsonFeature> features;
  final String? snapshotId;
  final String? phase;
  final int? revision;
  final bool isFromSnapshot;

  factory GeoJsonCollection.fromJson(
    Map<String, dynamic> json, {
    bool isFromSnapshot = false,
  }) {
    final rawList = Formatters.asMapList(json['features']);
    final features = <GeoJsonFeature>[];
    for (var i = 0; i < rawList.length; i++) {
      features.add(GeoJsonFeature.fromJson(rawList[i], i));
    }
    return GeoJsonCollection(
      datasetId: (json['dataset_id'] ?? '').toString(),
      features: features,
      snapshotId: json['snapshot_id']?.toString(),
      phase: json['phase']?.toString(),
      revision: Formatters.asInt(json['revision']),
      isFromSnapshot: isFromSnapshot,
    );
  }
}
