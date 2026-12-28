import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../core/config/app_config.dart';

class PreferencesData {
  const PreferencesData({
    required this.apiBaseUrl,
    required this.scenarioId,
    required this.savedScenarioIds,
    required this.displayName,
    required this.neighborhood,
    required this.role,
    required this.profileCompleted,
    required this.chatWsUrl,
    required this.themeMode,
    required this.onboarded,
    required this.notificationsEnabled,
    required this.pollIntervalSec,
    required this.readAlertIds,
    required this.dismissedAlertIds,
  });

  final String apiBaseUrl;
  final String scenarioId;
  final List<String> savedScenarioIds;
  final String displayName;
  final String neighborhood;
  final String role;
  final bool profileCompleted;
  final String chatWsUrl;
  final ThemeMode themeMode;
  final bool onboarded;
  final bool notificationsEnabled;
  final int pollIntervalSec;
  final Set<String> readAlertIds;
  final Set<String> dismissedAlertIds;

  String get initials {
    final parts = displayName
        .trim()
        .split(RegExp(r'\s+'))
        .where((s) => s.isNotEmpty)
        .toList();
    if (parts.isEmpty) return '?';
    if (parts.length == 1) {
      return parts[0].substring(0, parts[0].length >= 2 ? 2 : 1).toUpperCase();
    }
    return '${parts[0][0]}${parts[1][0]}'.toUpperCase();
  }

  factory PreferencesData.defaults() => PreferencesData(
        apiBaseUrl: AppConfig.defaultApiBaseUrl,
        scenarioId: '',
        savedScenarioIds: const [],
        displayName: 'Community member',
        neighborhood: '',
        role: 'Resident',
        profileCompleted: false,
        chatWsUrl: AppConfig.defaultChatWsUrl,
        themeMode: ThemeMode.dark,
        onboarded: false,
        notificationsEnabled: true,
        pollIntervalSec: AppConfig.defaultPollIntervalSec,
        readAlertIds: const {},
        dismissedAlertIds: const {},
      );

  PreferencesData copyWith({
    String? apiBaseUrl,
    String? scenarioId,
    List<String>? savedScenarioIds,
    String? displayName,
    String? neighborhood,
    String? role,
    bool? profileCompleted,
    String? chatWsUrl,
    ThemeMode? themeMode,
    bool? onboarded,
    bool? notificationsEnabled,
    int? pollIntervalSec,
    Set<String>? readAlertIds,
    Set<String>? dismissedAlertIds,
  }) =>
      PreferencesData(
        apiBaseUrl: apiBaseUrl ?? this.apiBaseUrl,
        scenarioId: scenarioId ?? this.scenarioId,
        savedScenarioIds: savedScenarioIds ?? this.savedScenarioIds,
        displayName: displayName ?? this.displayName,
        neighborhood: neighborhood ?? this.neighborhood,
        role: role ?? this.role,
        profileCompleted: profileCompleted ?? this.profileCompleted,
        chatWsUrl: chatWsUrl ?? this.chatWsUrl,
        themeMode: themeMode ?? this.themeMode,
        onboarded: onboarded ?? this.onboarded,
        notificationsEnabled: notificationsEnabled ?? this.notificationsEnabled,
        pollIntervalSec: pollIntervalSec ?? this.pollIntervalSec,
        readAlertIds: readAlertIds ?? this.readAlertIds,
        dismissedAlertIds: dismissedAlertIds ?? this.dismissedAlertIds,
      );
}

class PreferencesService {
  static const _kApi = 'api';
  static const _kScenario = 'scenario';
  static const _kSavedScenarios = 'saved_scenarios';
  static const _kName = 'name';
  static const _kNeighborhood = 'neighborhood';
  static const _kRole = 'role';
  static const _kProfileCompleted = 'profile_completed';
  static const _kChatWs = 'chat_ws_url';
  static const _kThemeMode = 'theme_mode';
  static const _kDarkLegacy = 'dark';
  static const _kOnboarded = 'onboarded';
  static const _kNotifications = 'notifications_enabled';
  static const _kPollSec = 'poll_interval_sec';
  static const _kReadAlerts = 'read_alert_ids';
  static const _kDismissedAlerts = 'dismissed_alert_ids';

  Future<PreferencesData> load() async {
    final p = await SharedPreferences.getInstance();
    final savedTheme = p.getString(_kThemeMode);
    ThemeMode mode;
    if (savedTheme == 'light') {
      mode = ThemeMode.light;
    } else if (savedTheme == 'system') {
      mode = ThemeMode.system;
    } else if (savedTheme == 'dark') {
      mode = ThemeMode.dark;
    } else {
      final legacyDark = p.getBool(_kDarkLegacy);
      mode = legacyDark == false ? ThemeMode.light : ThemeMode.dark;
    }

    final pollRaw = p.getInt(_kPollSec) ?? AppConfig.defaultPollIntervalSec;
    final pollClamped = pollRaw.clamp(
      AppConfig.minPollIntervalSec,
      AppConfig.maxPollIntervalSec,
    );

    final rawName = (p.getString(_kName) ?? 'Community member').trim();
    final rawRole = (p.getString(_kRole) ?? 'Resident').trim();

    return PreferencesData(
      apiBaseUrl: AppConfig.normalizeBaseUrl(
        p.getString(_kApi) ?? AppConfig.defaultApiBaseUrl,
      ),
      scenarioId: (p.getString(_kScenario) ?? '').trim(),
      savedScenarioIds: p.getStringList(_kSavedScenarios) ?? const [],
      displayName: rawName.isEmpty ? 'Community member' : rawName,
      neighborhood: (p.getString(_kNeighborhood) ?? '').trim(),
      role: rawRole.isEmpty ? 'Resident' : rawRole,
      profileCompleted: p.getBool(_kProfileCompleted) ?? false,
      chatWsUrl: (p.getString(_kChatWs) ?? AppConfig.defaultChatWsUrl).trim(),
      themeMode: mode,
      onboarded: p.getBool(_kOnboarded) ?? false,
      notificationsEnabled: p.getBool(_kNotifications) ?? true,
      pollIntervalSec: pollClamped,
      readAlertIds: (p.getStringList(_kReadAlerts) ?? const []).toSet(),
      dismissedAlertIds: (p.getStringList(_kDismissedAlerts) ?? const []).toSet(),
    );
  }

  Future<void> save(PreferencesData data) async {
    final p = await SharedPreferences.getInstance();
    await p.setString(_kApi, data.apiBaseUrl);
    await p.setString(_kScenario, data.scenarioId);
    await p.setStringList(_kSavedScenarios, data.savedScenarioIds);
    await p.setString(_kName, data.displayName);
    await p.setString(_kNeighborhood, data.neighborhood);
    await p.setString(_kRole, data.role);
    await p.setBool(_kProfileCompleted, data.profileCompleted);
    await p.setString(_kChatWs, data.chatWsUrl);
    await p.setString(_kThemeMode, data.themeMode.name);
    await p.setBool(_kDarkLegacy, data.themeMode != ThemeMode.light);
    await p.setBool(_kOnboarded, data.onboarded);
    await p.setBool(_kNotifications, data.notificationsEnabled);
    await p.setInt(_kPollSec, data.pollIntervalSec);
    await p.setStringList(_kReadAlerts, data.readAlertIds.take(300).toList());
    await p.setStringList(
      _kDismissedAlerts,
      data.dismissedAlertIds.take(300).toList(),
    );
  }
}
