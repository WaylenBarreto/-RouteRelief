import '../../core/constants/api_endpoints.dart';
import '../../core/network/api_client.dart';
import '../../core/utils/formatters.dart';
import '../models/dataset_model.dart';
import '../models/geojson_model.dart';
import '../models/response_model.dart';
import '../models/scenario_model.dart';
import '../models/snapshot_model.dart';

/// Read-only API service wrapping verified FastAPI GET endpoints.
class RouteReliefApiService {
  RouteReliefApiService(this._client);

  final ApiClient _client;

  Future<Map<String, dynamic>> checkHealth() => _client.getJson(ApiEndpoints.health);

  Future<({String defaultDatasetId, List<DatasetSummary> datasets})> listDatasets() async {
    final json = await _client.getJson(ApiEndpoints.datasets);
    final def = (json['default_dataset_id'] ?? '').toString();
    final items = Formatters.asMapList(json['datasets'])
        .map(DatasetSummary.fromJson)
        .toList();
    return (defaultDatasetId: def, datasets: items);
  }

  Future<DatasetManifest> getDatasetManifest(String datasetId) async {
    final json = await _client.getJson(
      ApiEndpoints.dataset,
      queryParameters: {'dataset_id': datasetId},
    );
    return DatasetManifest.fromJson(json);
  }

  Future<GeoJsonCollection> getFeatures(
    String datasetId, {
    String kind = 'all',
  }) async {
    final json = await _client.getJson(
      ApiEndpoints.features,
      queryParameters: {'dataset_id': datasetId, 'kind': kind},
    );
    return GeoJsonCollection.fromJson(json, isFromSnapshot: false);
  }

  Future<ScenarioModel> getScenario(String scenarioId) async {
    final json = await _client.getJson(ApiEndpoints.scenario(scenarioId));
    return ScenarioModel.fromJson(json);
  }

  Future<({String? activeScenarioId, List<ScenarioDirectoryItem> scenarios})>
      listScenarios({String? datasetId}) async {
    final json = await _client.getJson(
      ApiEndpoints.scenarios,
      queryParameters: {
        if (datasetId != null && datasetId.isNotEmpty) 'dataset_id': datasetId,
      },
    );
    final activeId = json['active_scenario_id']?.toString();
    final items = Formatters.asMapList(json['scenarios'])
        .map(ScenarioDirectoryItem.fromJson)
        .toList();
    return (activeScenarioId: activeId, scenarios: items);
  }

  Future<String?> getActiveScenarioId() async {
    final json = await _client.getJson(ApiEndpoints.activeScenario);
    return json['active_scenario_id']?.toString();
  }

  Future<SnapshotModel> getSnapshot(String snapshotId) async {
    final json = await _client.getJson(ApiEndpoints.snapshot(snapshotId));
    return SnapshotModel.fromJson(json);
  }

  Future<GeoJsonCollection> getSnapshotGeoJson(String snapshotId) async {
    final json = await _client.getJson(ApiEndpoints.snapshotGeoJson(snapshotId));
    return GeoJsonCollection.fromJson(json, isFromSnapshot: true);
  }

  Future<ResponseSummary> getResponseSummary({
    required String datasetId,
    String? scenarioId,
    int? revision,
  }) async {
    final stationsFuture = _client.getJson(
      ApiEndpoints.responseStations,
      queryParameters: {
        'dataset_id': datasetId,
        if (scenarioId != null && scenarioId.isNotEmpty) 'scenario_id': scenarioId,
      },
    );

    Map<String, dynamic>? stationsJson;
    Map<String, dynamic>? missionsJson;

    try {
      stationsJson = await stationsFuture;
    } catch (_) {
      stationsJson = null;
    }

    if (scenarioId != null && scenarioId.isNotEmpty) {
      try {
        missionsJson = await _client.getJson(
          ApiEndpoints.scenarioMissions(scenarioId),
          queryParameters: {
            if (revision != null) 'revision': revision,
          },
        );
      } catch (_) {
        missionsJson = null;
      }
    }

    return ResponseSummary.fromJson(
      stationsJson: stationsJson,
      missionsJson: missionsJson,
    );
  }
}
