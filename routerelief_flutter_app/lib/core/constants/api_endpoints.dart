/// Verified READ-ONLY FastAPI endpoints in `backend/backend/app.py`.
///
/// The Flutter community app deliberately exposes NO write/mutation endpoints
/// (no scenario create/edit/delete/reset, disruption commit, or dispatch control).
class ApiEndpoints {
  ApiEndpoints._();

  static const String health = '/api/health';
  static const String datasets = '/api/datasets';
  static const String dataset = '/api/dataset';
  static const String features = '/api/features';
  static const String facilities = '/api/facilities';
  static const String responseStations = '/api/response/stations';
  static const String buildings = '/api/buildings';
  static const String scenarios = '/api/scenarios';
  static const String activeScenario = '/api/active-scenario';

  static String scenario(String scenarioId) =>
      '/api/scenarios/${Uri.encodeComponent(scenarioId)}';

  static String scenarioMissions(String scenarioId) =>
      '/api/scenarios/${Uri.encodeComponent(scenarioId)}/response/missions';

  static String snapshot(String snapshotId) =>
      '/api/snapshots/${Uri.encodeComponent(snapshotId)}';

  static String snapshotGeoJson(String snapshotId) =>
      '/api/snapshots/${Uri.encodeComponent(snapshotId)}/geojson';

  static String report(String snapshotId, String format) =>
      '/api/reports/${Uri.encodeComponent(snapshotId)}?format=${Uri.encodeQueryComponent(format)}';

  /// Live FastAPI WebSocket endpoints.
  static const String eventsWsPath = '/ws/events';
  static const String communityWsPath = '/ws/community';
}
