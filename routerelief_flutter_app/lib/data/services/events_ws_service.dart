import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:web_socket_channel/web_socket_channel.dart';

/// Events emitted by `/ws/events` for automatic scenario discovery & live sync.
sealed class ScenarioWsEvent {
  const ScenarioWsEvent();
}

class ScenarioWsStatus extends ScenarioWsEvent {
  const ScenarioWsStatus(this.connected);
  final bool connected;
}

class ScenarioWsUpdate extends ScenarioWsEvent {
  const ScenarioWsUpdate({
    required this.type,
    this.activeScenarioId,
    this.scenarioId,
    this.revision,
    this.phase,
    this.snapshotId,
  });

  final String type;
  final String? activeScenarioId;
  final String? scenarioId;
  final int? revision;
  final String? phase;
  final String? snapshotId;
}

/// Live WebSocket client for `/ws/events` with bounded reconnect backoff.
class EventsWsService {
  WebSocketChannel? _channel;
  StreamSubscription<dynamic>? _sub;
  Timer? _reconnectTimer;
  Timer? _pingTimer;
  final StreamController<ScenarioWsEvent> _events =
      StreamController<ScenarioWsEvent>.broadcast();

  String _url = '';
  bool _disposed = false;
  int _attempt = 0;

  Stream<ScenarioWsEvent> get events => _events.stream;

  Future<void> connect(String wsUrl) async {
    _url = wsUrl.trim();
    _reconnectTimer?.cancel();
    _pingTimer?.cancel();
    await _closeChannel();

    if (_disposed || _url.isEmpty) {
      _emit(const ScenarioWsStatus(false));
      return;
    }

    final parsed = Uri.tryParse(_url);
    if (parsed == null || (parsed.scheme != 'ws' && parsed.scheme != 'wss')) {
      _emit(const ScenarioWsStatus(false));
      return;
    }

    try {
      final channel = WebSocketChannel.connect(parsed);
      _channel = channel;
      await channel.ready;
      if (_disposed) {
        await _closeChannel();
        return;
      }
      _attempt = 0;
      _emit(const ScenarioWsStatus(true));

      _pingTimer = Timer.periodic(const Duration(seconds: 25), (_) {
        try {
          _channel?.sink.add(jsonEncode({'type': 'ping'}));
        } catch (_) {}
      });

      _sub = channel.stream.listen(
        _handleIncoming,
        onError: (_) {
          _emit(const ScenarioWsStatus(false));
          _scheduleReconnect();
        },
        onDone: () {
          _emit(const ScenarioWsStatus(false));
          _scheduleReconnect();
        },
        cancelOnError: false,
      );
    } catch (_) {
      _emit(const ScenarioWsStatus(false));
      _scheduleReconnect();
    }
  }

  void _handleIncoming(dynamic raw) {
    try {
      final decoded = jsonDecode(raw.toString());
      if (decoded is! Map) return;
      final type = (decoded['type'] ?? '').toString();
      if (type == 'connected' ||
          type == 'scenario_created' ||
          type == 'scenario_updated') {
        _emit(ScenarioWsUpdate(
          type: type,
          activeScenarioId: decoded['active_scenario_id']?.toString(),
          scenarioId: decoded['scenario_id']?.toString(),
          revision: decoded['revision'] is num
              ? (decoded['revision'] as num).toInt()
              : null,
          phase: decoded['phase']?.toString(),
          snapshotId: decoded['snapshot_id']?.toString(),
        ));
      }
    } catch (_) {
      // Ignore malformed payloads.
    }
  }

  void _scheduleReconnect() {
    if (_disposed || _url.isEmpty) return;
    _reconnectTimer?.cancel();
    _pingTimer?.cancel();
    final delaySec = min(30, pow(2, min(_attempt, 5)).toInt());
    _attempt += 1;
    _reconnectTimer = Timer(Duration(seconds: delaySec), () {
      if (!_disposed) connect(_url);
    });
  }

  Future<void> _closeChannel() async {
    await _sub?.cancel();
    _sub = null;
    try {
      await _channel?.sink.close();
    } catch (_) {}
    _channel = null;
  }

  void _emit(ScenarioWsEvent event) {
    if (!_events.isClosed) _events.add(event);
  }

  Future<void> dispose() async {
    _disposed = true;
    _reconnectTimer?.cancel();
    _pingTimer?.cancel();
    await _closeChannel();
    await _events.close();
  }
}
