import 'package:flutter/foundation.dart';

/// Runtime defaults and compile-time `--dart-define` configuration.
class AppConfig {
  AppConfig._();

  static const String appName = 'RouteRelief';
  static const String appVersion = '1.0.0';

  /// Optional compile-time override:
  /// `flutter run --dart-define=ROUTERELIEF_API_BASE_URL=http://192.168.1.10:8000`
  static const String _envApiBaseUrl = String.fromEnvironment(
    'ROUTERELIEF_API_BASE_URL',
    defaultValue: '',
  );

  /// Optional compile-time override for future community WebSocket chat:
  /// `flutter run --dart-define=ROUTERELIEF_CHAT_WS_URL=ws://192.168.1.10:8000/ws/community`
  static const String _envChatWsUrl = String.fromEnvironment(
    'ROUTERELIEF_CHAT_WS_URL',
    defaultValue: '',
  );

  /// Default base URL chosen based on the running platform.
  /// - Chrome / Web / Desktop: `http://127.0.0.1:8000`
  /// - Android emulator: `http://10.0.2.2:8000`
  static String get defaultApiBaseUrl {
    if (_envApiBaseUrl.trim().isNotEmpty) {
      return normalizeBaseUrl(_envApiBaseUrl);
    }
    if (kIsWeb) {
      return 'http://127.0.0.1:8000';
    }
    if (defaultTargetPlatform == TargetPlatform.android) {
      return 'http://10.0.2.2:8000';
    }
    return 'http://127.0.0.1:8000';
  }

  /// Existing FastAPI backend does not expose a WebSocket endpoint yet,
  /// so this stays empty unless explicitly configured.
  static String get defaultChatWsUrl => _envChatWsUrl.trim();

  static const Duration connectTimeout = Duration(seconds: 6);
  static const Duration receiveTimeout = Duration(seconds: 15);
  static const int defaultPollIntervalSec = 10;
  static const int minPollIntervalSec = 3;
  static const int maxPollIntervalSec = 60;

  static const String defaultDatasetFallback = 'panjim-osm';
  static const double defaultCenterLat = 15.4989;
  static const double defaultCenterLon = 73.8278;

  static String normalizeBaseUrl(String raw) {
    final trimmed = raw.trim();
    if (trimmed.isEmpty) return defaultApiBaseUrl;
    return trimmed.replaceAll(RegExp(r'/+$'), '');
  }

  /// Derives a `ws://` or `wss://` endpoint URL from an HTTP base URL.
  static String buildWsUrl(String apiBaseUrl, String path) {
    final normalized = normalizeBaseUrl(apiBaseUrl);
    final uri = Uri.tryParse(normalized);
    if (uri == null || uri.host.isEmpty) return '';
    final wsScheme = uri.scheme == 'https' ? 'wss' : 'ws';
    final wsPath = path.startsWith('/') ? path : '/$path';
    return uri.replace(scheme: wsScheme, path: wsPath, query: null).toString();
  }
}
