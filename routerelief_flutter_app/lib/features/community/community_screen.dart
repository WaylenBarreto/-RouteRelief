import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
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
      HapticFeedback.lightImpact();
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
        // Editorial channel header
        Container(
          margin: const EdgeInsets.fromLTRB(16, 12, 16, 8),
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          decoration: BoxDecoration(
            color: p.surface,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: p.border),
          ),
          child: Row(
            children: [
              Container(
                width: 38,
                height: 38,
                decoration: BoxDecoration(
                  color: p.sage,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: p.border),
                ),
                child: Icon(Icons.forum_outlined, color: p.accent, size: 19),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Panjim Field Room',
                      style: AppTheme.display(context, size: 19, letterSpacing: -0.2),
                    ),
                    Text(
                      'SIGNED IN AS ${settings.displayName.toUpperCase()}',
                      style: AppTheme.mono(context, size: 9.5),
                      overflow: TextOverflow.ellipsis,
                    ),
                  ],
                ),
              ),
              StatusPill(label: label, color: color),
            ],
          ),
        ),
        if (chat.statusDetail != null && !isConnected)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
            child: SurfaceCard(
              padding: const EdgeInsets.all(11),
              borderColor: color.withValues(alpha: 0.4),
              backgroundColor: color.withValues(alpha: 0.06),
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
                    onPressed: () =>
                        ref.read(communityChatProvider.notifier).connect(),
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
                    padding: const EdgeInsets.all(28),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Container(
                          width: 56,
                          height: 56,
                          decoration: BoxDecoration(
                            color: p.sage,
                            borderRadius: BorderRadius.circular(14),
                            border: Border.all(color: p.border),
                          ),
                          child: Icon(
                            isConnected
                                ? Icons.chat_bubble_outline_rounded
                                : Icons.wifi_off_rounded,
                            size: 26,
                            color: isConnected ? p.accent : p.muted,
                          ),
                        ),
                        const SizedBox(height: 14),
                        Text(
                          isConnected ? 'Channel is ready' : 'Reconnecting to server',
                          style: AppTheme.display(context, size: 22),
                        ),
                        const SizedBox(height: 6),
                        Text(
                          isConnected
                              ? 'Share road conditions, bridge status, or flood sightings with Panjim residents.'
                              : 'Waiting for WebSocket connection at /ws/community.',
                          style: TextStyle(color: p.muted, fontSize: 13, height: 1.45),
                          textAlign: TextAlign.center,
                        ),
                      ],
                    ),
                  ),
                )
              : ListView.builder(
                  controller: _scrollController,
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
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
                style: TextStyle(
                  color: p.muted,
                  fontSize: 11.5,
                  fontStyle: FontStyle.italic,
                ),
              ),
            ),
          ),
        // Crisp pinned composer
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
                  onChanged: (_) =>
                      ref.read(communityChatProvider.notifier).sendTyping(),
                  onSubmitted: (_) => _send(),
                  decoration: InputDecoration(
                    hintText: isConnected
                        ? 'Post an update to Panjim Field Room…'
                        : 'Chat server offline',
                    fillColor: p.bg,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              SizedBox(
                height: 48,
                width: 48,
                child: FilledButton(
                  onPressed: isConnected ? _send : null,
                  style: FilledButton.styleFrom(
                    padding: EdgeInsets.zero,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(10),
                    ),
                  ),
                  child: const Icon(Icons.send_rounded, size: 19),
                ),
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

  String _initials(String name) {
    final parts = name.trim().split(RegExp(r'\s+')).where((s) => s.isNotEmpty).toList();
    if (parts.isEmpty) return '?';
    if (parts.length == 1) return parts[0][0].toUpperCase();
    return '${parts[0][0]}${parts[1][0]}'.toUpperCase();
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final mine = message.isMine;

    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Row(
        mainAxisAlignment: mine ? MainAxisAlignment.end : MainAxisAlignment.start,
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          if (!mine) ...[
            Container(
              width: 28,
              height: 28,
              margin: const EdgeInsets.only(right: 8, bottom: 2),
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: p.accentSoft,
                border: Border.all(color: p.border),
              ),
              child: Center(
                child: Text(
                  _initials(message.sender),
                  style: TextStyle(
                    color: p.accent,
                    fontSize: 10,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
            ),
          ],
          Flexible(
            child: Column(
              crossAxisAlignment:
                  mine ? CrossAxisAlignment.end : CrossAxisAlignment.start,
              children: [
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 2),
                  child: Text(
                    '${mine ? 'You' : message.sender}  ·  ${Formatters.formatClock(message.createdAt)}',
                    style: AppTheme.mono(context, size: 9.5),
                  ),
                ),
                Container(
                  constraints: const BoxConstraints(maxWidth: 320),
                  padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 10),
                  decoration: BoxDecoration(
                    color: mine ? p.accent : p.surface,
                    borderRadius: BorderRadius.only(
                      topLeft: const Radius.circular(14),
                      topRight: const Radius.circular(14),
                      bottomLeft: Radius.circular(mine ? 14 : 4),
                      bottomRight: Radius.circular(mine ? 4 : 14),
                    ),
                    border: Border.all(color: mine ? p.accent : p.border),
                  ),
                  child: Text(
                    message.text,
                    style: TextStyle(
                      color: mine
                          ? (context.isDark ? AppColors.nightCanvas : AppColors.paper)
                          : p.text,
                      fontSize: 13.5,
                      height: 1.4,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
