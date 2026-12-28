import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'core/config/app_config.dart';
import 'core/theme/app_theme.dart';
import 'features/onboarding/onboarding_screen.dart';
import 'features/shell/app_shell.dart';
import 'providers/app_providers.dart';

class RouteReliefApp extends ConsumerStatefulWidget {
  const RouteReliefApp({super.key, this.startOnLanding = true});

  final bool startOnLanding;

  @override
  ConsumerState<RouteReliefApp> createState() => _RouteReliefAppState();
}

class _RouteReliefAppState extends ConsumerState<RouteReliefApp> {
  late bool _showLanding;

  @override
  void initState() {
    super.initState();
    _showLanding = widget.startOnLanding;
  }

  @override
  Widget build(BuildContext context) {
    final themeMode = ref.watch(settingsProvider.select((s) => s.themeMode));

    return MaterialApp(
      title: AppConfig.appName,
      debugShowCheckedModeBanner: false,
      theme: AppTheme.build(Brightness.light),
      darkTheme: AppTheme.build(Brightness.dark),
      themeMode: themeMode,
      home: AnimatedSwitcher(
        duration: const Duration(milliseconds: 280),
        child: _showLanding
            ? OnboardingScreen(
                key: const ValueKey('landing'),
                onGetStarted: () => setState(() => _showLanding = false),
              )
            : const AppShell(key: ValueKey('shell')),
      ),
    );
  }
}
