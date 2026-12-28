import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:routerelief_flutter_app/app.dart';
import 'package:routerelief_flutter_app/data/services/preferences_service.dart';
import 'package:routerelief_flutter_app/providers/app_providers.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  testWidgets('onboarding navigates to 5-tab RouteRelief shell', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final prefsService = PreferencesService();
    final initial = await prefsService.load();

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          preferencesServiceProvider.overrideWithValue(prefsService),
          initialPreferencesProvider.overrideWithValue(initial),
        ],
        child: const RouteReliefApp(),
      ),
    );
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.text('Navigate disruptions\nwith clarity'), findsOneWidget);
    expect(find.text('Skip'), findsOneWidget);

    await tester.tap(find.text('Skip'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));

    expect(find.text('Create your profile'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'Aarav');
    await tester.pump();
    await tester.tap(find.text('Get started'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));

    expect(find.text('ROUTERELIEF'), findsOneWidget);
    expect(find.byType(NavigationBar), findsOneWidget);
    expect(find.text('Home'), findsOneWidget);
    expect(find.text('Simulations'), findsOneWidget);
    expect(find.text('Live Map'), findsOneWidget);
    expect(find.text('Alerts'), findsOneWidget);
    expect(find.text('Community'), findsOneWidget);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('community tab renders live chat room header and composer', (tester) async {
    SharedPreferences.setMockInitialValues({'onboarded': true});
    final prefsService = PreferencesService();
    final initial = await prefsService.load();

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          preferencesServiceProvider.overrideWithValue(prefsService),
          initialPreferencesProvider.overrideWithValue(initial),
        ],
        child: const RouteReliefApp(startOnLanding: false),
      ),
    );
    await tester.pump();

    await tester.tap(find.text('Community'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));

    expect(find.text('Panjim community room'), findsOneWidget);
    expect(find.byType(TextField), findsOneWidget);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });
}
