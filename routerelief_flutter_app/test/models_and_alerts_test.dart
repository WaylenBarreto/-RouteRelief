import 'package:flutter_test/flutter_test.dart';
import 'package:routerelief_flutter_app/data/models/alert_model.dart';
import 'package:routerelief_flutter_app/data/models/dataset_model.dart';
import 'package:routerelief_flutter_app/data/models/geojson_model.dart';
import 'package:routerelief_flutter_app/data/models/scenario_model.dart';
import 'package:routerelief_flutter_app/data/models/snapshot_model.dart';
import 'package:routerelief_flutter_app/data/repositories/routerelief_repository.dart';
import 'package:routerelief_flutter_app/providers/app_providers.dart';

void main() {
  group('Model parsing & alert derivation', () {
    test('parses DatasetManifest defensively', () {
      final manifest = DatasetManifest.fromJson({
        'dataset_id': 'panjim-osm',
        'name': 'Panjim',
        'center': [73.8278, 15.4989],
        'bridges': [
          {
            'id': 'BR-1',
            'name': 'Mandovi Bridge',
            'segment_ids': ['S1', 'S2'],
          }
        ],
        'service_types': ['hospital', 'market'],
      });

      expect(manifest.datasetId, 'panjim-osm');
      expect(manifest.centerLat, 15.4989);
      expect(manifest.centerLon, 73.8278);
      expect(manifest.bridges.length, 1);
      expect(manifest.serviceTypes, ['hospital', 'market']);
    });

    test('parses GeoJsonFeature for point, lineString, and polygon', () {
      final col = GeoJsonCollection.fromJson({
        'dataset_id': 'panjim-osm',
        'features': [
          {
            'type': 'Feature',
            'id': 'SEG-1',
            'properties': {'feature_kind': 'segment', 'status': 'closed', 'name': 'DB Road'},
            'geometry': {
              'type': 'LineString',
              'coordinates': [
                [73.82, 15.49],
                [73.83, 15.50],
              ],
            },
          },
          {
            'type': 'Feature',
            'id': 'STOP-1',
            'properties': {'feature_kind': 'stop', 'name': 'KTC Hub'},
            'geometry': {
              'type': 'Point',
              'coordinates': [73.8371, 15.4939],
            },
          },
          {
            'type': 'Feature',
            'properties': {'feature_kind': 'flood', 'label': 'Patto Flood'},
            'geometry': {
              'type': 'Polygon',
              'coordinates': [
                [
                  [73.83, 15.49],
                  [73.84, 15.49],
                  [73.84, 15.50],
                  [73.83, 15.49],
                ]
              ],
            },
          },
        ],
      }, isFromSnapshot: true);

      expect(col.features.length, 3);
      expect(col.features[0].isClosed, isTrue);
      expect(col.features[1].point?.latitude, 15.4939);
      expect(col.features[2].geometryType, GeoGeometryType.polygon);
    });

    test('derives simulated alerts from backend events and respects read/dismiss', () {
      final manifest = DatasetManifest.fromJson({'dataset_id': 'panjim-osm', 'name': 'Panjim'});
      final features = GeoJsonCollection.fromJson({'dataset_id': 'panjim-osm', 'features': []});
      final scenario = ScenarioModel.fromJson({
        'scenario_id': 'SCN-test1',
        'dataset_id': 'panjim-osm',
        'name': 'Panjim Flood Drill',
        'service_date': '2026-12-28',
        'revision': 2,
        'events': [
          {
            'event_id': 'EVT-1',
            'event_index': 0,
            'created_at': '2026-12-28T10:00:00Z',
            'event': {
              'kind': 'bridge_close',
              'target': 'BR-1',
              'label': 'Atal Setu Closed',
            },
          },
          {
            'event_id': 'EVT-2',
            'event_index': 1,
            'created_at': '2026-12-28T10:05:00Z',
            'event': {
              'kind': 'flood_polygon',
              'label': 'Patto Waterlogging',
            },
          },
        ],
      });
      final snapshot = SnapshotModel.fromJson({
        'snapshot_id': 'SNAP-1',
        'scenario_id': 'SCN-test1',
        'dataset_id': 'panjim-osm',
        'revision': 2,
        'phase': 'disrupted',
        'service_date': '2026-12-28',
        'mask_summary': {
          'closed_walk_segment_ids': ['S1'],
          'closed_bridge_ids': ['BR-1'],
        },
        'metrics': {
          'eligible_pairs': 10,
          'outward_served': 7,
          'outward_pct': 70.0,
          'within_threshold': 6,
          'within_threshold_pct': 60.0,
          'complete_served': 6,
          'complete_pct': 60.0,
          'partial_only': 1,
          'unreachable_count': 3,
          'isolated_zone_count': 1,
          'isolated_zones': ['Z1'],
          'missing_service_zones': [],
        },
      });

      final bundle = LiveBundle(
        datasets: const [],
        manifest: manifest,
        features: features,
        syncedAt: DateTime.now(),
        scenario: scenario,
        snapshot: snapshot,
      );

      final alerts = deriveAlertsFromBundle(
        bundle,
        readIds: {'evt:SCN-test1:EVT-2'},
        dismissedIds: {'snap:SNAP-1'},
      );

      expect(alerts.length, 2);
      expect(alerts.every((a) => a.isSimulated), isTrue);
      expect(alerts[0].category, AlertCategory.flood);
      expect(alerts[0].isRead, isTrue);
      expect(alerts[1].category, AlertCategory.bridgeDisruption);
      expect(alerts[1].isRead, isFalse);
    });
  });
}
