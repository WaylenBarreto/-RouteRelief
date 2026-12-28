import '../../core/utils/formatters.dart';

class ScenarioEvent {
  const ScenarioEvent({
    required this.kind,
    this.target,
    this.label,
    this.modes = const [],
    this.severity,
    this.incidentType,
    this.facilityId,
    this.fleetDelta,
    this.eventId,
  });

  final String kind;
  final String? target;
  final String? label;
  final List<String> modes;
  final double? severity;
  final String? incidentType;
  final String? facilityId;
  final int? fleetDelta;
  final String? eventId;

  String get displayTitle {
    if (label != null && label!.trim().isNotEmpty) return label!.trim();
    if (incidentType != null && incidentType!.trim().isNotEmpty) {
      return Formatters.humanizeKind(incidentType!);
    }
    return Formatters.humanizeKind(kind);
  }

  factory ScenarioEvent.fromJson(Map<String, dynamic> json) {
    return ScenarioEvent(
      kind: (json['kind'] ?? 'event').toString(),
      target: json['target']?.toString(),
      label: json['label']?.toString(),
      modes: Formatters.asStringList(json['modes']),
      severity: Formatters.asDouble(json['severity']),
      incidentType: json['incident_type']?.toString(),
      facilityId: json['facility_id']?.toString(),
      fleetDelta: Formatters.asInt(json['fleet_delta']),
      eventId: json['event_id']?.toString(),
    );
  }
}

class ScenarioEventEntry {
  const ScenarioEventEntry({
    required this.eventId,
    required this.eventIndex,
    required this.event,
    this.createdAt,
  });

  final String eventId;
  final int eventIndex;
  final ScenarioEvent event;
  final String? createdAt;

  factory ScenarioEventEntry.fromJson(Map<String, dynamic> json) {
    final eventMap = json['event'] is Map
        ? Formatters.asMap(json['event'])
        : json;
    final ev = ScenarioEvent.fromJson(eventMap);
    return ScenarioEventEntry(
      eventId: (json['event_id'] ?? ev.eventId ?? 'evt_${json['event_index'] ?? 0}').toString(),
      eventIndex: Formatters.asInt(json['event_index']) ?? 0,
      event: ev,
      createdAt: json['created_at']?.toString(),
    );
  }
}

class SnapshotSummaryItem {
  const SnapshotSummaryItem({
    required this.snapshotId,
    required this.revision,
    required this.phase,
    this.createdAt,
    this.completeServed,
    this.eligiblePairs,
    this.completePct,
  });

  final String snapshotId;
  final int revision;
  final String phase;
  final String? createdAt;
  final int? completeServed;
  final int? eligiblePairs;
  final double? completePct;

  factory SnapshotSummaryItem.fromJson(Map<String, dynamic> json) {
    final summary = Formatters.asMap(json['summary']);
    return SnapshotSummaryItem(
      snapshotId: (json['snapshot_id'] ?? '').toString(),
      revision: Formatters.asInt(json['revision']) ?? 0,
      phase: (json['phase'] ?? 'baseline').toString(),
      createdAt: json['created_at']?.toString(),
      completeServed: Formatters.asInt(summary['complete_served']),
      eligiblePairs: Formatters.asInt(summary['eligible_pairs']),
      completePct: Formatters.asDouble(summary['complete_pct']),
    );
  }
}

class ScenarioModel {
  const ScenarioModel({
    required this.scenarioId,
    required this.datasetId,
    required this.name,
    required this.serviceDate,
    required this.revision,
    this.profile = 'standard',
    this.baselineSnapshotId,
    this.latestSnapshotId,
    this.createdAt,
    this.departureSec,
    this.returnDeadlineSec,
    this.events = const [],
    this.snapshots = const [],
  });

  final String scenarioId;
  final String datasetId;
  final String name;
  final String serviceDate;
  final int revision;
  final String profile;
  final String? baselineSnapshotId;
  final String? latestSnapshotId;
  final String? createdAt;
  final int? departureSec;
  final int? returnDeadlineSec;
  final List<ScenarioEventEntry> events;
  final List<SnapshotSummaryItem> snapshots;

  String? get activeSnapshotId => latestSnapshotId ?? baselineSnapshotId;

  String? get latestEventCreatedAt =>
      events.isNotEmpty ? events.last.createdAt : createdAt;

  String get primaryIncidentSummary {
    if (events.isEmpty) return 'Baseline';
    final kinds = events.map((e) => e.event.kind).toSet();
    if (kinds.any((k) => k.contains('earthquake'))) return 'Earthquake';
    if (kinds.any((k) => k.contains('flood'))) return 'Flood';
    if (kinds.any((k) => k.contains('bridge'))) return 'Bridge closure';
    if (kinds.any((k) => k.contains('facility'))) return 'Facility incident';
    if (kinds.any((k) => k.contains('route') || k.contains('stop'))) {
      return 'Transit disruption';
    }
    return 'Road disruption';
  }

  factory ScenarioModel.fromJson(Map<String, dynamic> json) {
    return ScenarioModel(
      scenarioId: (json['scenario_id'] ?? '').toString(),
      datasetId: (json['dataset_id'] ?? '').toString(),
      name: (json['name'] ?? json['scenario_id'] ?? 'Scenario').toString(),
      serviceDate: (json['service_date'] ?? '').toString(),
      revision: Formatters.asInt(json['revision']) ?? 0,
      profile: (json['profile'] ?? 'standard').toString(),
      baselineSnapshotId: json['baseline_snapshot_id']?.toString(),
      latestSnapshotId: json['latest_snapshot_id']?.toString(),
      createdAt: json['created_at']?.toString(),
      departureSec: Formatters.asInt(json['departure_sec']),
      returnDeadlineSec: Formatters.asInt(json['return_deadline_sec']),
      events: Formatters.asMapList(json['events'])
          .map(ScenarioEventEntry.fromJson)
          .toList(),
      snapshots: Formatters.asMapList(json['snapshots'])
          .map(SnapshotSummaryItem.fromJson)
          .toList(),
    );
  }
}

class ScenarioDirectoryItem {
  const ScenarioDirectoryItem({
    required this.scenarioId,
    required this.datasetId,
    required this.name,
    required this.serviceDate,
    required this.revision,
    required this.phase,
    this.profile = 'standard',
    this.eventCount = 0,
    this.isActive = false,
    this.completePct,
    this.updatedAt,
    this.createdAt,
  });

  final String scenarioId;
  final String datasetId;
  final String name;
  final String serviceDate;
  final int revision;
  final String phase;
  final String profile;
  final int eventCount;
  final bool isActive;
  final double? completePct;
  final String? updatedAt;
  final String? createdAt;

  factory ScenarioDirectoryItem.fromJson(Map<String, dynamic> json) {
    final summary = Formatters.asMap(json['latest_summary']);
    return ScenarioDirectoryItem(
      scenarioId: (json['scenario_id'] ?? '').toString(),
      datasetId: (json['dataset_id'] ?? '').toString(),
      name: (json['name'] ?? json['scenario_id'] ?? 'Scenario').toString(),
      serviceDate: (json['service_date'] ?? '').toString(),
      revision: Formatters.asInt(json['revision']) ?? 0,
      phase: (json['phase'] ?? summary['phase'] ?? 'baseline').toString(),
      profile: (json['profile'] ?? 'standard').toString(),
      eventCount: Formatters.asInt(json['event_count']) ?? 0,
      isActive: json['is_active'] == true,
      completePct: Formatters.asDouble(summary['complete_pct']),
      updatedAt: json['updated_at']?.toString(),
      createdAt: json['created_at']?.toString(),
    );
  }
}
