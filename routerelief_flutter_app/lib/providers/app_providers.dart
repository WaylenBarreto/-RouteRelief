import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/config/app_config.dart';
import '../core/constants/api_endpoints.dart';
import '../data/models/alert_model.dart';
import '../data/models/chat_message_model.dart';
import '../data/models/scenario_model.dart';
import '../data/repositories/routerelief_repository.dart';
import '../data/services/community_ws_service.dart';
import '../data/services/events_ws_service.dart';
import '../data/services/notification_service.dart';
import '../data/services/preferences_service.dart';

final preferencesServiceProvider = Provider<PreferencesService>((ref) {
  return PreferencesService();
});

final initialPreferencesProvider = Provider<PreferencesData>((ref) {
  return PreferencesData.defaults();
});

final settingsProvider =
    StateNotifierProvider<SettingsNotifier, PreferencesData>((ref) {
  final service = ref.watch(preferencesServiceProvider);
  final initial = ref.watch(initialPreferencesProvider);
  return SettingsNotifier(service, initial);
});

class SettingsNotifier extends StateNotifier<PreferencesData> {
  SettingsNotifier(this._service, super.state);

  final PreferencesService _service;

  Future<void> update({
    String? apiBaseUrl,
    String? scenarioId,
    String? displayName,
    String? neighborhood,
    String? role,
    bool? profileCompleted,
    String? chatWsUrl,
    ThemeMode? themeMode,
    bool? onboarded,
    bool? notificationsEnabled,
    int? pollIntervalSec,
  }) async {
    final nextScenario = scenarioId?.trim();
    var saved = List<String>.from(state.savedScenarioIds);
    if (nextScenario != null && nextScenario.isNotEmpty) {
      saved.remove(nextScenario);
      saved.insert(0, nextScenario);
      if (saved.length > 10) saved = saved.sublist(0, 10);
    }

    final cleanName = displayName?.trim();
    final cleanNeighborhood = neighborhood?.trim();
    final cleanRole = role?.trim();
    state = state.copyWith(
      apiBaseUrl: apiBaseUrl != null
          ? AppConfig.normalizeBaseUrl(apiBaseUrl)
          : state.apiBaseUrl,
      scenarioId: nextScenario ?? state.scenarioId,
      savedScenarioIds: saved,
      displayName: cleanName != null
          ? (cleanName.isEmpty ? 'Community member' : cleanName)
          : state.displayName,
      neighborhood: cleanNeighborhood ?? state.neighborhood,
      role: cleanRole != null && cleanRole.isNotEmpty ? cleanRole : state.role,
      profileCompleted: profileCompleted ?? state.profileCompleted,
      chatWsUrl: chatWsUrl?.trim() ?? state.chatWsUrl,
      themeMode: themeMode ?? state.themeMode,
      onboarded: onboarded ?? state.onboarded,
      notificationsEnabled: notificationsEnabled ?? state.notificationsEnabled,
      pollIntervalSec: pollIntervalSec?.clamp(
            AppConfig.minPollIntervalSec,
            AppConfig.maxPollIntervalSec,
          ) ??
          state.pollIntervalSec,
    );
    await _service.save(state);
  }

  Future<void> markAlertRead(String id) async {
    if (state.readAlertIds.contains(id)) return;
    state = state.copyWith(readAlertIds: {...state.readAlertIds, id});
    await _service.save(state);
  }

  Future<void> markAllAlertsRead(Iterable<String> ids) async {
    state = state.copyWith(readAlertIds: {...state.readAlertIds, ...ids});
    await _service.save(state);
  }

  Future<void> dismissAlert(String id) async {
    state = state.copyWith(dismissedAlertIds: {...state.dismissedAlertIds, id});
    await _service.save(state);
  }

  Future<void> clearAlertState() async {
    state = state.copyWith(
      readAlertIds: const {},
      dismissedAlertIds: const {},
    );
    await _service.save(state);
  }

  /// Clears any pinned scenario ID so the app auto-follows the backend's active scenario.
  Future<void> followActiveScenario() async {
    state = state.copyWith(scenarioId: '');
    await _service.save(state);
  }
}

class LiveSyncState {
  const LiveSyncState({
    this.bundle,
    this.isLoading = true,
    this.isRefreshing = false,
    this.isOnline = false,
    this.wsConnected = false,
    this.error,
    this.lastSyncedAt,
  });

  final LiveBundle? bundle;
  final bool isLoading;
  final bool isRefreshing;
  final bool isOnline;
  final bool wsConnected;
  final String? error;
  final DateTime? lastSyncedAt;

  bool get isStale => !isOnline && bundle != null;

  LiveSyncState copyWith({
    LiveBundle? bundle,
    bool? isLoading,
    bool? isRefreshing,
    bool? isOnline,
    bool? wsConnected,
    String? error,
    bool clearError = false,
    DateTime? lastSyncedAt,
  }) =>
      LiveSyncState(
        bundle: bundle ?? this.bundle,
        isLoading: isLoading ?? this.isLoading,
        isRefreshing: isRefreshing ?? this.isRefreshing,
        isOnline: isOnline ?? this.isOnline,
        wsConnected: wsConnected ?? this.wsConnected,
        error: clearError ? null : (error ?? this.error),
        lastSyncedAt: lastSyncedAt ?? this.lastSyncedAt,
      );
}

final liveSyncProvider =
    StateNotifierProvider<LiveSyncNotifier, LiveSyncState>((ref) {
  final settings = ref.watch(settingsProvider.select(
    (s) => (api: s.apiBaseUrl, scenario: s.scenarioId, poll: s.pollIntervalSec),
  ));
  final notifier = LiveSyncNotifier(
    ref: ref,
    baseUrl: settings.api,
    scenarioId: settings.scenario,
    pollIntervalSec: settings.poll,
  );
  return notifier;
});

class LiveSyncNotifier extends StateNotifier<LiveSyncState> {
  LiveSyncNotifier({
    required this.ref,
    required this.baseUrl,
    required this.scenarioId,
    required this.pollIntervalSec,
  })  : _repo = RouteReliefRepository(baseUrl: baseUrl),
        super(const LiveSyncState()) {
    refresh(initial: true);
    _eventsSub = _eventsWs.events.listen(_onWsEvent);
    _eventsWs.connect(AppConfig.buildWsUrl(baseUrl, ApiEndpoints.eventsWsPath));
    _timer = Timer.periodic(
      Duration(seconds: pollIntervalSec),
      (_) => refresh(),
    );
  }

  final Ref ref;
  final String baseUrl;
  final String scenarioId;
  final int pollIntervalSec;
  final RouteReliefRepository _repo;
  final EventsWsService _eventsWs = EventsWsService();
  StreamSubscription<ScenarioWsEvent>? _eventsSub;
  Timer? _timer;
  bool _inFlight = false;
  bool _disposed = false;
  bool _refreshQueued = false;
  final Set<String> _notifiedAlertIds = {};

  void _onWsEvent(ScenarioWsEvent event) {
    if (_disposed) return;
    if (event is ScenarioWsStatus) {
      state = state.copyWith(wsConnected: event.connected);
    } else if (event is ScenarioWsUpdate) {
      if (event.type == 'scenario_created' || event.type == 'scenario_updated') {
        if (_inFlight) {
          _refreshQueued = true;
        } else {
          refresh();
        }
      }
    }
  }

  Future<void> refresh({bool initial = false}) async {
    if (_inFlight || _disposed) return;
    _inFlight = true;
    state = state.copyWith(
      isLoading: initial && state.bundle == null,
      isRefreshing: !initial || state.bundle != null,
    );

    try {
      final bundle = await _repo.fetchLiveBundle(scenarioId: scenarioId);
      if (_disposed) return;
      state = state.copyWith(
        bundle: bundle,
        isLoading: false,
        isRefreshing: false,
        isOnline: true,
        clearError: true,
        lastSyncedAt: bundle.syncedAt,
      );
      _notifyNewAlertsIfNeeded(bundle);
    } catch (e) {
      if (_disposed) return;
      state = state.copyWith(
        isLoading: false,
        isRefreshing: false,
        isOnline: false,
        error: e.toString(),
      );
    } finally {
      _inFlight = false;
      if (_refreshQueued && !_disposed) {
        _refreshQueued = false;
        refresh();
      }
    }
  }

  void _notifyNewAlertsIfNeeded(LiveBundle bundle) {
    final prefs = ref.read(settingsProvider);
    if (!prefs.notificationsEnabled) return;
    final derived = deriveAlertsFromBundle(
      bundle,
      readIds: prefs.readAlertIds,
      dismissedIds: prefs.dismissedAlertIds,
    );
    // Avoid spamming notifications on the very first load; only notify truly new arrivals.
    final isFirstSeed = _notifiedAlertIds.isEmpty;
    for (final alert in derived) {
      if (_notifiedAlertIds.add(alert.id) && !isFirstSeed && alert.isSimulated) {
        NotificationService.instance.showSimulatedAlert(alert);
      }
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _timer?.cancel();
    _eventsSub?.cancel();
    _eventsWs.dispose();
    super.dispose();
  }
}

/// Derives alert entries strictly from real backend scenario events and snapshots.
/// Never fabricates real-world emergency alerts.
List<AlertItem> deriveAlertsFromBundle(
  LiveBundle? bundle, {
  required Set<String> readIds,
  required Set<String> dismissedIds,
}) {
  if (bundle == null) return const [];
  final items = <AlertItem>[];
  final scn = bundle.scenario;
  final snap = bundle.snapshot;

  if (scn != null) {
    for (final entry in scn.events.reversed) {
      final id = 'evt:${scn.scenarioId}:${entry.eventId}';
      if (dismissedIds.contains(id)) continue;
      final mapped = _mapEventToAlert(scn, entry, id, readIds.contains(id));
      items.add(mapped);
    }

    if (snap != null) {
      final snapAlertId = 'snap:${snap.snapshotId}';
      if (!dismissedIds.contains(snapAlertId)) {
        final ts = DateTime.tryParse(snap.createdAt ?? '')?.toLocal() ??
            bundle.syncedAt;
        final isRecovered = snap.phase == 'recovered';
        final isDisrupted = snap.phase == 'disrupted';
        items.add(
          AlertItem(
            id: snapAlertId,
            title: isRecovered
                ? 'Recovery snapshot applied (Rev ${snap.revision})'
                : isDisrupted
                    ? 'Disrupted snapshot computed (Rev ${snap.revision})'
                    : 'Baseline snapshot ready (Rev ${snap.revision})',
            message:
                '${snap.metrics.completeServed}/${snap.metrics.eligiblePairs} complete journeys served '
                '(${snap.metrics.completePct?.toStringAsFixed(1) ?? '—'}%) · '
                '${snap.metrics.isolatedZoneCount} isolated zone(s).',
            severity: isDisrupted && snap.metrics.isolatedZoneCount > 0
                ? AlertSeverity.warning
                : AlertSeverity.info,
            category: isRecovered
                ? AlertCategory.recovery
                : AlertCategory.simulationUpdate,
            timestamp: ts,
            isSimulated: true,
            scenarioId: scn.scenarioId,
            target: snap.snapshotId,
            isRead: readIds.contains(snapAlertId),
          ),
        );
      }
    }
  }

  return items;
}

AlertItem _mapEventToAlert(
  ScenarioModel scn,
  ScenarioEventEntry entry,
  String id,
  bool isRead,
) {
  final kind = entry.event.kind.toLowerCase();
  AlertSeverity severity = AlertSeverity.warning;
  AlertCategory category = AlertCategory.simulationUpdate;

  if (kind.contains('flood')) {
    category = AlertCategory.flood;
    severity = AlertSeverity.critical;
  } else if (kind.contains('earthquake')) {
    category = AlertCategory.infrastructure;
    severity = AlertSeverity.critical;
  } else if (kind.contains('bridge')) {
    category = AlertCategory.bridgeDisruption;
    severity = AlertSeverity.critical;
  } else if (kind.contains('facility')) {
    category = AlertCategory.infrastructure;
    severity = AlertSeverity.critical;
  } else if (kind.contains('link') || kind.contains('edge')) {
    category = AlertCategory.roadClosure;
    severity = AlertSeverity.warning;
  } else if (kind.contains('route') || kind.contains('stop') || kind.contains('trip')) {
    category = AlertCategory.transportDisruption;
    severity = AlertSeverity.warning;
  } else if (kind.contains('fleet')) {
    category = AlertCategory.transportDisruption;
    severity = AlertSeverity.info;
  }

  final ts = DateTime.tryParse(entry.createdAt ?? '')?.toLocal() ?? DateTime.now();
  final target = entry.event.target ?? entry.event.facilityId ?? 'Network';

  return AlertItem(
    id: id,
    title: entry.event.displayTitle,
    message:
        'Simulated ${kind.replaceAll('_', ' ')} affecting $target in scenario ${scn.name}.',
    severity: severity,
    category: category,
    timestamp: ts,
    isSimulated: true,
    scenarioId: scn.scenarioId,
    target: target,
    isRead: isRead,
  );
}

final alertsProvider = Provider<List<AlertItem>>((ref) {
  final bundle = ref.watch(liveSyncProvider.select((s) => s.bundle));
  final readIds = ref.watch(settingsProvider.select((s) => s.readAlertIds));
  final dismissedIds =
      ref.watch(settingsProvider.select((s) => s.dismissedAlertIds));
  return deriveAlertsFromBundle(
    bundle,
    readIds: readIds,
    dismissedIds: dismissedIds,
  );
});

final unreadAlertsCountProvider = Provider<int>((ref) {
  final alerts = ref.watch(alertsProvider);
  return alerts.where((a) => !a.isRead).length;
});

class CommunityChatState {
  const CommunityChatState({
    this.status = ChatConnectionStatus.connecting,
    this.statusDetail,
    this.messages = const [],
    this.typingUser,
    this.onlineCount = 0,
  });

  final ChatConnectionStatus status;
  final String? statusDetail;
  final List<ChatMessage> messages;
  final String? typingUser;
  final int onlineCount;

  CommunityChatState copyWith({
    ChatConnectionStatus? status,
    String? statusDetail,
    bool clearDetail = false,
    List<ChatMessage>? messages,
    String? typingUser,
    bool clearTyping = false,
    int? onlineCount,
  }) =>
      CommunityChatState(
        status: status ?? this.status,
        statusDetail: clearDetail ? null : (statusDetail ?? this.statusDetail),
        messages: messages ?? this.messages,
        typingUser: clearTyping ? null : (typingUser ?? this.typingUser),
        onlineCount: onlineCount ?? this.onlineCount,
      );
}

final communityChatProvider =
    StateNotifierProvider<CommunityChatNotifier, CommunityChatState>((ref) {
  final config = ref.watch(
    settingsProvider.select(
      (s) => (
        wsUrl: s.chatWsUrl.trim().isNotEmpty
            ? s.chatWsUrl.trim()
            : AppConfig.buildWsUrl(s.apiBaseUrl, ApiEndpoints.communityWsPath),
        name: s.displayName,
      ),
    ),
  );
  final notifier = CommunityChatNotifier(
    wsUrl: config.wsUrl,
    displayName: config.name,
  );
  return notifier;
});

class CommunityChatNotifier extends StateNotifier<CommunityChatState> {
  CommunityChatNotifier({
    required this.wsUrl,
    required this.displayName,
  }) : super(const CommunityChatState()) {
    _sub = _service.events.listen(_onEvent);
    connect();
  }

  final String wsUrl;
  final String displayName;
  final CommunityWsService _service = CommunityWsService();
  StreamSubscription<CommunityWsEvent>? _sub;
  Timer? _typingClearTimer;

  void _onEvent(CommunityWsEvent event) {
    if (event is WsStatusChanged) {
      state = state.copyWith(
        status: event.status,
        statusDetail: event.detail,
        clearDetail: event.detail == null,
      );
    } else if (event is WsHistoryReceived) {
      state = state.copyWith(
        messages: event.messages,
        onlineCount: event.onlineCount,
      );
    } else if (event is WsPresenceChanged) {
      state = state.copyWith(onlineCount: event.onlineCount);
    } else if (event is WsMessageReceived) {
      final exists = state.messages.any((m) => m.id == event.message.id);
      if (!exists) {
        state = state.copyWith(
          messages: [...state.messages, event.message],
          clearTyping: true,
        );
      }
    } else if (event is WsTypingReceived) {
      state = state.copyWith(typingUser: event.sender);
      _typingClearTimer?.cancel();
      _typingClearTimer = Timer(const Duration(seconds: 3), () {
        if (mounted) state = state.copyWith(clearTyping: true);
      });
    }
  }

  Future<void> connect() async {
    await _service.connect(wsUrl: wsUrl, displayName: displayName);
  }

  Future<void> disconnect() => _service.disconnect();

  bool sendMessage(String text) => _service.sendMessage(text);

  void sendTyping() => _service.sendTyping();

  @override
  void dispose() {
    _typingClearTimer?.cancel();
    _sub?.cancel();
    _service.dispose();
    super.dispose();
  }
}
