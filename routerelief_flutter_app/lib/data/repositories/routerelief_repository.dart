import '../../core/config/app_config.dart';
import '../../core/network/api_client.dart';
import '../models/dataset_model.dart';
import '../models/geojson_model.dart';
import '../models/response_model.dart';
import '../models/scenario_model.dart';
import '../models/snapshot_model.dart';
import '../services/routerelief_api_service.dart';

class LiveBundle {
  const LiveBundle({
    required this.datasets,
    required this.manifest,
    required this.features,
    required this.syncedAt,
    this.availableScenarios = const [],
    this.activeScenarioId,
    this.scenario,
    this.snapshot,
    this.responseSummary,
    this.scenarioError,
  });

  final List<DatasetSummary> datasets;
  final List<ScenarioDirectoryItem> availableScenarios;
  final String? activeScenarioId;
  final DatasetManifest manifest;
  final GeoJsonCollection features;
  final DateTime syncedAt;
  final ScenarioModel? scenario;
  final SnapshotModel? snapshot;
  final ResponseSummary? responseSummary;
  final String? scenarioError;

  bool get hasScenario => scenario != null;
  bool get hasSnapshot => snapshot != null;
}

class RouteReliefRepository {
  RouteReliefRepository({required String baseUrl})
      : _api = RouteReliefApiService(ApiClient(baseUrl: baseUrl));

  final RouteReliefApiService _api;

  Future<void> testHealth() async {
    await _api.checkHealth();
  }

  /// Fetches live backend data.
  ///
  /// When [scenarioId] is empty, automatically discovers the server's active
  /// scenario via `GET /api/scenarios` / `GET /api/active-scenario`.
  Future<LiveBundle> fetchLiveBundle({required String scenarioId}) async {
    await _api.checkHealth();

    final datasetList = await _api.listDatasets();
    final defaultId = datasetList.defaultDatasetId.isNotEmpty
        ? datasetList.defaultDatasetId
        : AppConfig.defaultDatasetFallback;

    List<ScenarioDirectoryItem> availableScenarios = const [];
    String? serverActiveId;
    try {
      final dir = await _api.listScenarios();
      availableScenarios = dir.scenarios;
      serverActiveId = dir.activeScenarioId;
    } catch (_) {
      try {
        serverActiveId = await _api.getActiveScenarioId();
      } catch (_) {
        serverActiveId = null;
      }
    }

    ScenarioModel? scenario;
    SnapshotModel? snapshot;
    String? scenarioError;
    String activeDatasetId = defaultId;

    final pinnedId = scenarioId.trim();
    final targetScenarioId = pinnedId.isNotEmpty
        ? pinnedId
        : (serverActiveId ??
            (availableScenarios.isNotEmpty
                ? availableScenarios.first.scenarioId
                : ''));

    if (targetScenarioId.isNotEmpty) {
      try {
        scenario = await _api.getScenario(targetScenarioId);
        if (scenario.datasetId.isNotEmpty) {
          activeDatasetId = scenario.datasetId;
        }
        final snapId = scenario.activeSnapshotId;
        if (snapId != null && snapId.isNotEmpty) {
          snapshot = await _api.getSnapshot(snapId);
        }
      } catch (e) {
        scenarioError = e.toString();
      }
    }

    final manifest = await _api.getDatasetManifest(activeDatasetId);

    // Prefer frozen snapshot GeoJSON when available so closures, flood polygons,
    // shuttles, and response routes match the admin dashboard exactly.
    GeoJsonCollection features;
    if (snapshot != null && snapshot.snapshotId.isNotEmpty) {
      try {
        features = await _api.getSnapshotGeoJson(snapshot.snapshotId);
      } catch (_) {
        features = await _api.getFeatures(activeDatasetId, kind: 'all');
      }
    } else {
      features = await _api.getFeatures(activeDatasetId, kind: 'all');
    }

    ResponseSummary? responseSummary;
    try {
      responseSummary = await _api.getResponseSummary(
        datasetId: activeDatasetId,
        scenarioId: scenario?.scenarioId,
        revision: scenario?.revision,
      );
    } catch (_) {
      responseSummary = null;
    }

    return LiveBundle(
      datasets: datasetList.datasets,
      availableScenarios: availableScenarios,
      activeScenarioId: serverActiveId,
      manifest: manifest,
      features: features,
      syncedAt: DateTime.now(),
      scenario: scenario,
      snapshot: snapshot,
      responseSummary: responseSummary,
      scenarioError: scenarioError,
    );
  }
}
