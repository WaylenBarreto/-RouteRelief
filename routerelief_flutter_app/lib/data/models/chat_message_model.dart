enum ChatConnectionStatus {
  unconfigured,
  connecting,
  connected,
  reconnecting,
  disconnected,
  error,
}

enum ChatDeliveryStatus { sending, sent, failed }

class ChatMessage {
  const ChatMessage({
    required this.id,
    required this.sender,
    required this.text,
    required this.createdAt,
    required this.isMine,
    this.deliveryStatus = ChatDeliveryStatus.sent,
  });

  final String id;
  final String sender;
  final String text;
  final DateTime createdAt;
  final bool isMine;
  final ChatDeliveryStatus deliveryStatus;

  ChatMessage copyWith({ChatDeliveryStatus? deliveryStatus}) => ChatMessage(
        id: id,
        sender: sender,
        text: text,
        createdAt: createdAt,
        isMine: isMine,
        deliveryStatus: deliveryStatus ?? this.deliveryStatus,
      );
}
