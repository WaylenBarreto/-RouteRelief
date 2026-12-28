import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'app.dart';
import 'data/services/notification_service.dart';
import 'data/services/preferences_service.dart';
import 'providers/app_providers.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final prefsService = PreferencesService();
  final initialPrefs = await prefsService.load();
  await NotificationService.instance.initialize();

  runApp(
    ProviderScope(
      overrides: [
        preferencesServiceProvider.overrideWithValue(prefsService),
        initialPreferencesProvider.overrideWithValue(initialPrefs),
      ],
      child: const RouteReliefApp(),
    ),
  );
}
