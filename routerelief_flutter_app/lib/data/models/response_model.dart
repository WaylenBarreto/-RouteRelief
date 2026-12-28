import '../../core/utils/formatters.dart';

class ResponseVehicle {
  const ResponseVehicle({
    required this.vehicleId,
    required this.vehicleType,
    required this.status,
    this.stationId,
    this.activeMissionId,
  });

  final String vehicleId;
  final String vehicleType;
  final String status;
  final String? stationId;
  final String? activeMissionId;

  bool get isAvailable => status == 'available';

  factory ResponseVehicle.fromJson(Map<String, dynamic> json) => ResponseVehicle(
        vehicleId: (json['vehicle_id'] ?? json['id'] ?? '').toString(),
        vehicleType: (json['vehicle_type'] ?? 'vehicle').toString(),
        status: (json['status'] ?? 'unknown').toString(),
        stationId: json['station_id']?.toString(),
        activeMissionId: json['active_mission_id']?.toString(),
      );
}

class ResponseMission {
  const ResponseMission({
    required this.missionId,
    required this.vehicleId,
    required this.vehicleType,
    required this.status,
    this.incidentId,
    this.etaSimSec,
    this.durationSec,
  });

  final String missionId;
  final String vehicleId;
  final String vehicleType;
  final String status;
  final String? incidentId;
  final double? etaSimSec;
  final double? durationSec;

  factory ResponseMission.fromJson(Map<String, dynamic> json) => ResponseMission(
        missionId: (json['mission_id'] ?? '').toString(),
        vehicleId: (json['vehicle_id'] ?? '').toString(),
        vehicleType: (json['vehicle_type'] ?? 'vehicle').toString(),
        status: (json['status'] ?? 'unknown').toString(),
        incidentId: json['incident_id']?.toString(),
        etaSimSec: Formatters.asDouble(json['eta_sim_s']),
        durationSec: Formatters.asDouble(json['duration_s']),
      );
}

class ResponseSummary {
  const ResponseSummary({
    required this.fleet,
    required this.missions,
    required this.activeIncidentsCount,
    this.disclaimer,
  });

  final List<ResponseVehicle> fleet;
  final List<ResponseMission> missions;
  final int activeIncidentsCount;
  final String? disclaimer;

  int get totalVehicles => fleet.length;
  int get availableVehicles => fleet.where((v) => v.isAvailable).length;
  int get activeMissionsCount => missions
      .where((m) => m.status != 'cleared' && m.status != 'cancelled')
      .length;

  factory ResponseSummary.fromJson({
    Map<String, dynamic>? stationsJson,
    Map<String, dynamic>? missionsJson,
  }) {
    final fleetRaw = missionsJson?['fleet'] ?? stationsJson?['fleet'];
    final missionsRaw = missionsJson?['missions'];
    final incidentsRaw = missionsJson?['incidents'];
    return ResponseSummary(
      fleet: Formatters.asMapList(fleetRaw).map(ResponseVehicle.fromJson).toList(),
      missions: Formatters.asMapList(missionsRaw).map(ResponseMission.fromJson).toList(),
      activeIncidentsCount: incidentsRaw is List ? incidentsRaw.length : 0,
      disclaimer: (stationsJson?['disclaimer'] ?? missionsJson?['disclaimer'])?.toString(),
    );
  }
}
