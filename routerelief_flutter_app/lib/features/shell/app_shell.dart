import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../providers/app_providers.dart';
import '../alerts/alerts_screen.dart';
import '../community/community_screen.dart';
import '../home/home_screen.dart';
import '../live_map/live_map_screen.dart';
import '../profile/profile_screen.dart';
import '../simulations/simulations_screen.dart';

class AppShell extends ConsumerStatefulWidget {
  const AppShell({super.key});

  @override
  ConsumerState<AppShell> createState() => _AppShellState();
}

class _AppShellState extends ConsumerState<AppShell> {
  int _tab = 0;

  void _openSettings() {
    Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => const ProfileSettingsScreen()),
    );
  }

  static const _titles = [
    ('ROUTERELIEF', 'Disaster & transport awareness'),
    ('Simulations', 'Live & saved scenarios'),
    ('Live map', 'Backend GeoJSON network'),
    ('Alert centre', 'Simulated scenario events'),
    ('Community', 'Group chat room'),
  ];

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final sync = ref.watch(liveSyncProvider.select(
      (s) => (online: s.isOnline, refreshing: s.isRefreshing),
    ));
    final unread = ref.watch(unreadAlertsCountProvider);
    final profile = ref.watch(settingsProvider.select(
      (s) => (completed: s.profileCompleted, initials: s.initials),
    ));
    final (title, subtitle) = _titles[_tab];

    final pages = [
      HomeScreen(
        onNavigateTab: (idx) => setState(() => _tab = idx),
        onOpenSettings: _openSettings,
      ),
      SimulationsScreen(onOpenSettings: _openSettings),
      LiveMapScreen(onOpenSettings: _openSettings),
      AlertsScreen(onOpenSettings: _openSettings),
      CommunityScreen(onOpenSettings: _openSettings),
    ];

    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 10, 10, 6),
              child: Row(
                children: [
                  Container(
                    width: 36,
                    height: 36,
                    decoration: BoxDecoration(
                      color: p.accent.withValues(alpha: 0.14),
                      borderRadius: BorderRadius.circular(11),
                      border: Border.all(color: p.accent.withValues(alpha: 0.25)),
                    ),
                    child: Icon(Icons.route_rounded, color: p.accent, size: 20),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Text(
                              title,
                              style: TextStyle(
                                color: p.text,
                                fontWeight: FontWeight.w800,
                                fontSize: _tab == 0 ? 13 : 16,
                                letterSpacing: _tab == 0 ? 1.2 : -0.3,
                              ),
                            ),
                            const SizedBox(width: 7),
                            Container(
                              width: 7,
                              height: 7,
                              decoration: BoxDecoration(
                                color: sync.online ? p.ok : p.warn,
                                shape: BoxShape.circle,
                              ),
                            ),
                          ],
                        ),
                        Text(
                          subtitle,
                          style: TextStyle(color: p.muted, fontSize: 11),
                          overflow: TextOverflow.ellipsis,
                        ),
                      ],
                    ),
                  ),
                  IconButton(
                    onPressed: sync.refreshing
                        ? null
                        : () => ref.read(liveSyncProvider.notifier).refresh(),
                    tooltip: 'Refresh',
                    icon: sync.refreshing
                        ? SizedBox(
                            width: 17,
                            height: 17,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: p.accent,
                            ),
                          )
                        : Icon(Icons.refresh_rounded, color: p.muted, size: 21),
                  ),
                  IconButton(
                    onPressed: _openSettings,
                    tooltip: 'Profile & Settings',
                    icon: CircleAvatar(
                      radius: 15,
                      backgroundColor: p.accent.withValues(alpha: 0.16),
                      child: profile.completed
                          ? Text(
                              profile.initials,
                              style: TextStyle(
                                color: p.accent,
                                fontSize: 11,
                                fontWeight: FontWeight.w800,
                              ),
                            )
                          : Icon(Icons.person_outline_rounded, size: 18, color: p.accent),
                    ),
                  ),
                ],
              ),
            ),
            Expanded(
              child: IndexedStack(
                index: _tab,
                children: pages,
              ),
            ),
          ],
        ),
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (i) => setState(() => _tab = i),
        destinations: [
          const NavigationDestination(
            icon: Icon(Icons.space_dashboard_outlined),
            selectedIcon: Icon(Icons.space_dashboard_rounded),
            label: 'Home',
          ),
          const NavigationDestination(
            icon: Icon(Icons.layers_outlined),
            selectedIcon: Icon(Icons.layers_rounded),
            label: 'Simulations',
          ),
          const NavigationDestination(
            icon: Icon(Icons.map_outlined),
            selectedIcon: Icon(Icons.map_rounded),
            label: 'Live Map',
          ),
          NavigationDestination(
            icon: Badge(
              isLabelVisible: unread > 0,
              label: Text('$unread'),
              child: const Icon(Icons.notifications_none_rounded),
            ),
            selectedIcon: Badge(
              isLabelVisible: unread > 0,
              label: Text('$unread'),
              child: const Icon(Icons.notifications_rounded),
            ),
            label: 'Alerts',
          ),
          const NavigationDestination(
            icon: Icon(Icons.forum_outlined),
            selectedIcon: Icon(Icons.forum_rounded),
            label: 'Community',
          ),
        ],
      ),
    );
  }
}
