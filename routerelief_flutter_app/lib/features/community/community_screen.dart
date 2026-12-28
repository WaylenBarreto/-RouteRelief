import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/common_widgets.dart';
import '../../data/models/chat_message_model.dart';
import '../../providers/app_providers.dart';

class CommunityScreen extends ConsumerStatefulWidget {
  const CommunityScreen({super.key, required this.onOpenSettings});

  final VoidCallback onOpenSettings;

  @override
  ConsumerState<CommunityScreen> createState() => _CommunityScreenState();
}

class _CommunityScreenState extends ConsumerState<CommunityScreen> {
  final TextEditingController _inputController = TextEditingController();
  final ScrollController _scrollController = ScrollController();

  @override
  void dispose() {
    _inputController.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  void _send() {
    final text = _inputController.text.trim();
    if (text.isEmpty) return;
    final ok = ref.read(communityChatProvider.notifier).sendMessage(text);
    if (ok) {
      _inputController.clear();
      _scrollToBottom();
    } else {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Chat WebSocket is not connected yet.')),
      );
    }
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scrollController.hasClients) {
        _scrollController.animateTo(
          _scrollController.position.maxScrollExtent,
          duration: const Duration(milliseconds: 220),
          curve: Curves.easeOut,
        );
      }
    });
  }

  (String, Color) _statusBadge(AppPalette p, ChatConnectionStatus s, int online) {
    switch (s) {
      case ChatConnectionStatus.connected:
        return (online > 0 ? '$online ONLINE' : 'ONLINE', p.ok);
      case ChatConnectionStatus.connecting:
        return ('CONNECTING', p.info);
      case ChatConnectionStatus.reconnecting:
        return ('RECONNECTING', p.warn);
      case ChatConnectionStatus.disconnected:
        return ('OFFLINE', p.warn);
      case ChatConnectionStatus.error:
        return ('RETRYING', p.critical);
      case ChatConnectionStatus.unconfigured:
        return ('OFFLINE', p.warn);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final chat = ref.watch(communityChatProvider);
    final settings = ref.watch(settingsProvider);
    final (label, color) = _statusBadge(p, chat.status, chat.onlineCount);
    final isConnected = chat.status == ChatConnectionStatus.connected;

    if (chat.messages.isNotEmpty) {
      _scrollToBottom();
    }

    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
          child: SurfaceCard(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            child: Row(
              children: [
                Container(
                  width: 36,
                  height: 36,
                  decoration: BoxDecoration(
                    color: p.accent.withValues(alpha: 0.13),
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Icon(Icons.forum_outlined, color: p.accent, size: 19),
                ),
                const SizedBox(width: 11),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Panjim community room',
                        style: TextStyle(color: p.text, fontWeight: FontWeight.w700, fontSize: 13.5),
                      ),
                      Text(
                        'Joined as ${settings.displayName}',
                        style: TextStyle(color: p.muted, fontSize: 11),
                      ),
                    ],
                  ),
                ),
                StatusPill(label: label, color: color),
              ],
            ),
          ),
        ),
        if (chat.statusDetail != null && !isConnected)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
            child: SurfaceCard(
              padding: const EdgeInsets.all(11),
              borderColor: color.withValues(alpha: 0.45),
              backgroundColor: color.withValues(alpha: 0.08),
              child: Row(
                children: [
                  Icon(Icons.sync_problem_rounded, size: 16, color: color),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      chat.statusDetail!,
                      style: TextStyle(color: p.text, fontSize: 11.5),
                    ),
                  ),
                  TextButton(
                    onPressed: () => ref.read(communityChatProvider.notifier).connect(),
                    child: const Text('Retry'),
                  ),
                ],
              ),
            ),
          ),
        Expanded(
          child: chat.messages.isEmpty
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          isConnected ? Icons.chat_bubble_outline_rounded : Icons.wifi_off_rounded,
                          size: 32,
                          color: isConnected ? p.accent : p.muted,
                        ),
                        const SizedBox(height: 10),
                        Text(
                          isConnected
                              ? 'Connected to live group chat.\nSay hello to start the conversation!'
                              : 'Waiting for backend WebSocket at /ws/community…\nMake sure the FastAPI server is running.',
                          style: TextStyle(color: p.muted, fontSize: 13, height: 1.5),
                          textAlign: TextAlign.center,
                        ),
                      ],
                    ),
                  ),
                )
              : ListView.builder(
                  controller: _scrollController,
                  padding: const EdgeInsets.fromLTRB(16, 6, 16, 12),
                  itemCount: chat.messages.length,
                  itemBuilder: (context, index) =>
                      _MessageBubble(message: chat.messages[index]),
                ),
        ),
        if (chat.typingUser != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 6),
            child: Align(
              alignment: Alignment.centerLeft,
              child: Text(
                '${chat.typingUser} is typing…',
                style: TextStyle(color: p.muted, fontSize: 11, fontStyle: FontStyle.italic),
              ),
            ),
          ),
        Container(
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 14),
          decoration: BoxDecoration(
            color: p.surface,
            border: Border(top: BorderSide(color: p.border)),
          ),
          child: Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _inputController,
                  enabled: isConnected,
                  onChanged: (_) => ref.read(communityChatProvider.notifier).sendTyping(),
                  onSubmitted: (_) => _send(),
                  decoration: InputDecoration(
                    hintText: isConnected
                        ? 'Send a message to the room…'
                        : 'Chat server not connected',
                  ),
                ),
              ),
              const SizedBox(width: 8),
              IconButton.filled(
                onPressed: isConnected ? _send : null,
                icon: const Icon(Icons.send_rounded, size: 19),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _MessageBubble extends StatelessWidget {
  const _MessageBubble({required this.message});

  final ChatMessage message;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final align = message.isMine ? CrossAxisAlignment.end : CrossAxisAlignment.start;
    final bg = message.isMine ? p.accent.withValues(alpha: 0.18) : p.surface;
    final border = message.isMine ? p.accent.withValues(alpha: 0.4) : p.border;

    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Column(
        crossAxisAlignment: align,
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 2),
            child: Text(
              '${message.isMine ? 'You' : message.sender} · ${Formatters.formatClock(message.createdAt)}',
              style: TextStyle(color: p.muted, fontSize: 10.5),
            ),
          ),
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 320),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 10),
              decoration: BoxDecoration(
                color: bg,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: border),
              ),
              child: Text(
                message.text,
                style: TextStyle(color: p.text, fontSize: 13.5, height: 1.4),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
