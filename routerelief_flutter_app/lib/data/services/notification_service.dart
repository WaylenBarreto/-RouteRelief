import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';

import '../models/alert_model.dart';

/// Local notifications wrapper.
///
/// On Web (Chrome), `flutter_local_notifications` is safely no-op'd so the app
/// runs cleanly without platform exceptions.
class NotificationService {
  NotificationService._();

  static final NotificationService instance = NotificationService._();

  final FlutterLocalNotificationsPlugin _plugin =
      FlutterLocalNotificationsPlugin();
  bool _initialized = false;

  bool get isSupportedOnPlatform => !kIsWeb;

  Future<void> initialize() async {
    if (!isSupportedOnPlatform || _initialized) return;
    try {
      const androidSettings =
          AndroidInitializationSettings('@mipmap/ic_launcher');
      const initSettings = InitializationSettings(android: androidSettings);
      await _plugin.initialize(initSettings);
      _initialized = true;
    } catch (_) {
      // Fail gracefully on unsupported platforms or missing channels.
    }
  }

  Future<void> showSimulatedAlert(AlertItem alert) async {
    if (!isSupportedOnPlatform) return;
    if (!_initialized) {
      await initialize();
      if (!_initialized) return;
    }

    final importance = alert.severity == AlertSeverity.critical
        ? Importance.max
        : alert.severity == AlertSeverity.warning
            ? Importance.high
            : Importance.defaultImportance;
    final priority = alert.severity == AlertSeverity.critical
        ? Priority.max
        : alert.severity == AlertSeverity.warning
            ? Priority.high
            : Priority.defaultPriority;

    final details = NotificationDetails(
      android: AndroidNotificationDetails(
        'routerelief_simulated_events',
        'Simulated Scenario Alerts',
        channelDescription:
            'Notifications generated from RouteRelief simulation events (not verified real-world emergencies).',
        importance: importance,
        priority: priority,
      ),
    );

    try {
      await _plugin.show(
        alert.id.hashCode & 0x7fffffff,
        '[SIMULATED] ${alert.title}',
        alert.message,
        details,
      );
    } catch (_) {
      // Ignore notification delivery errors so UI flow is never interrupted.
    }
  }
}
