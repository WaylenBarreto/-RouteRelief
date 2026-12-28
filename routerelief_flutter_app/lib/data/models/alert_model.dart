enum AlertSeverity { critical, warning, info }

enum AlertCategory {
  flood,
  roadClosure,
  bridgeDisruption,
  transportDisruption,
  infrastructure,
  recovery,
  simulationUpdate,
  system,
}

extension AlertSeverityX on AlertSeverity {
  String get label {
    switch (this) {
      case AlertSeverity.critical:
        return 'CRITICAL';
      case AlertSeverity.warning:
        return 'WARNING';
      case AlertSeverity.info:
        return 'INFO';
    }
  }
}

extension AlertCategoryX on AlertCategory {
  String get label {
    switch (this) {
      case AlertCategory.flood:
        return 'Flood';
      case AlertCategory.roadClosure:
        return 'Road closure';
      case AlertCategory.bridgeDisruption:
        return 'Bridge';
      case AlertCategory.transportDisruption:
        return 'Transport';
      case AlertCategory.infrastructure:
        return 'Infrastructure';
      case AlertCategory.recovery:
        return 'Recovery';
      case AlertCategory.simulationUpdate:
        return 'Simulation';
      case AlertCategory.system:
        return 'System';
    }
  }
}

class AlertItem {
  const AlertItem({
    required this.id,
    required this.title,
    required this.message,
    required this.severity,
    required this.category,
    required this.timestamp,
    required this.isSimulated,
    this.scenarioId,
    this.target,
    this.isRead = false,
  });

  final String id;
  final String title;
  final String message;
  final AlertSeverity severity;
  final AlertCategory category;
  final DateTime timestamp;
  final bool isSimulated;
  final String? scenarioId;
  final String? target;
  final bool isRead;

  AlertItem copyWith({bool? isRead}) => AlertItem(
        id: id,
        title: title,
        message: message,
        severity: severity,
        category: category,
        timestamp: timestamp,
        isSimulated: isSimulated,
        scenarioId: scenarioId,
        target: target,
        isRead: isRead ?? this.isRead,
      );
}
