import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:web_socket_channel/web_socket_channel.dart';

import '../models/chat_message_model.dart';

/// Events emitted by [CommunityWsService].
sealed class CommunityWsEvent {
  const CommunityWsEvent();
}

class WsStatusChanged extends CommunityWsEvent {
  const WsStatusChanged(this.status, {this.detail});
  final ChatConnectionStatus status;
  final String? detail;
}

class WsMessageReceived extends CommunityWsEvent {
  const WsMessageReceived(this.message);
  final ChatMessage message;
}

class WsHistoryReceived extends CommunityWsEvent {
  const WsHistoryReceived(this.messages, this.onlineCount);
  final List<ChatMessage> messages;
  final int onlineCount;
}

class WsPresenceChanged extends CommunityWsEvent {
  const WsPresenceChanged(this.onlineCount);
  final int onlineCount;
}

class WsTypingReceived extends CommunityWsEvent {
  const WsTypingReceived(this.sender);
  final String sender;
}

/// Real-time WebSocket client for `/ws/community`.
class CommunityWsService {
  WebSocketChannel? _channel;
  StreamSubscription<dynamic>? _sub;
  Timer? _reconnectTimer;
  final StreamController<CommunityWsEvent> _events =
      StreamController<CommunityWsEvent>.broadcast();

  String _url = '';
  String _displayName = 'Community member';
  bool _manualDisconnect = false;
  bool _disposed = false;
  int _attempt = 0;

  Stream<CommunityWsEvent> get events => _events.stream;

  Future<void> connect({
    required String wsUrl,
    required String displayName,
  }) async {
    _url = wsUrl.trim();
    _displayName = displayName.trim().isEmpty ? 'Community member' : displayName.trim();
    _manualDisconnect = false;
    _reconnectTimer?.cancel();
    await _closeChannel();

    if (_disposed) return;

    if (_url.isEmpty) {
      _emit(const WsStatusChanged(
        ChatConnectionStatus.unconfigured,
        detail: 'No WebSocket chat URL configured.',
      ));
      return;
    }

    final parsed = Uri.tryParse(_url);
    if (parsed == null || (parsed.scheme != 'ws' && parsed.scheme != 'wss')) {
      _emit(const WsStatusChanged(
        ChatConnectionStatus.error,
        detail: 'Invalid WebSocket URL. Expected ws:// or wss:// address.',
      ));
      return;
    }

    final withName = parsed.replace(
      queryParameters: {
        ...parsed.queryParameters,
        'display_name': _displayName,
      },
    );

    _emit(WsStatusChanged(
      _attempt == 0
          ? ChatConnectionStatus.connecting
          : ChatConnectionStatus.reconnecting,
    ));

    try {
      final channel = WebSocketChannel.connect(withName);
      _channel = channel;
      await channel.ready;
      if (_disposed) {
        await _closeChannel();
        return;
      }
      _attempt = 0;
      _emit(const WsStatusChanged(ChatConnectionStatus.connected));

      _sub = channel.stream.listen(
        _handleIncoming,
        onError: (Object err) {
          _emit(WsStatusChanged(
            ChatConnectionStatus.error,
            detail: 'Connection error: $err',
          ));
          _scheduleReconnect();
        },
        onDone: () {
          if (_manualDisconnect || _disposed) {
            _emit(const WsStatusChanged(ChatConnectionStatus.disconnected));
          } else {
            _emit(const WsStatusChanged(
              ChatConnectionStatus.disconnected,
              detail: 'Disconnected from chat server. Retrying…',
            ));
            _scheduleReconnect();
          }
        },
        cancelOnError: false,
      );
    } catch (e) {
      _emit(WsStatusChanged(
        ChatConnectionStatus.error,
        detail: 'Could not connect to chat server: $e',
      ));
      _scheduleReconnect();
    }
  }

  ChatMessage _parseMessage(Map<dynamic, dynamic> decoded) {
    final sender = (decoded['sender'] ?? 'Member').toString();
    final id = (decoded['id'] ?? DateTime.now().microsecondsSinceEpoch).toString();
    final text = (decoded['text'] ?? '').toString();
    final createdAt = DateTime.tryParse((decoded['created_at'] ?? '').toString()) ??
        DateTime.now();
    return ChatMessage(
      id: id,
      sender: sender,
      text: text,
      createdAt: createdAt.toLocal(),
      isMine: sender == _displayName,
      deliveryStatus: ChatDeliveryStatus.sent,
    );
  }

  void _handleIncoming(dynamic raw) {
    try {
      final decoded = jsonDecode(raw.toString());
      if (decoded is! Map) return;
      final type = (decoded['type'] ?? '').toString();
      if (type == 'typing') {
        final sender = (decoded['sender'] ?? 'Someone').toString();
        if (sender != _displayName) {
          _emit(WsTypingReceived(sender));
        }
        return;
      }
      if (type == 'presence') {
        final count = decoded['online_count'] is num
            ? (decoded['online_count'] as num).toInt()
            : 0;
        _emit(WsPresenceChanged(count));
        return;
      }
      if (type == 'history') {
        final rawList = decoded['messages'];
        final msgs = <ChatMessage>[];
        if (rawList is List) {
          for (final item in rawList) {
            if (item is Map) msgs.add(_parseMessage(item));
          }
        }
        final count = decoded['online_count'] is num
            ? (decoded['online_count'] as num).toInt()
            : 0;
        _emit(WsHistoryReceived(msgs, count));
        return;
      }
      if (type == 'message') {
        _emit(WsMessageReceived(_parseMessage(decoded)));
      }
    } catch (_) {
      // Ignore malformed payloads cleanly.
    }
  }

  bool sendMessage(String text) {
    final channel = _channel;
    if (channel == null || text.trim().isEmpty) return false;
    try {
      channel.sink.add(jsonEncode({'type': 'send', 'text': text.trim()}));
      return true;
    } catch (_) {
      return false;
    }
  }

  void sendTyping() {
    final channel = _channel;
    if (channel == null) return;
    try {
      channel.sink.add(jsonEncode({'type': 'typing', 'sender': _displayName}));
    } catch (_) {
      // Non-critical hint.
    }
  }

  void _scheduleReconnect() {
    if (_manualDisconnect || _disposed || _url.isEmpty) return;
    _reconnectTimer?.cancel();
    final delaySec = min(30, pow(2, min(_attempt, 5)).toInt());
    _attempt += 1;
    _reconnectTimer = Timer(Duration(seconds: delaySec), () {
      if (!_manualDisconnect && !_disposed) {
        connect(wsUrl: _url, displayName: _displayName);
      }
    });
  }

  Future<void> disconnect() async {
    _manualDisconnect = true;
    _reconnectTimer?.cancel();
    await _closeChannel();
    _emit(const WsStatusChanged(ChatConnectionStatus.disconnected));
  }

  Future<void> _closeChannel() async {
    await _sub?.cancel();
    _sub = null;
    try {
      await _channel?.sink.close();
    } catch (_) {}
    _channel = null;
  }

  void _emit(CommunityWsEvent event) {
    if (!_events.isClosed) _events.add(event);
  }

  Future<void> dispose() async {
    _disposed = true;
    _manualDisconnect = true;
    _reconnectTimer?.cancel();
    await _closeChannel();
    await _events.close();
  }
}
