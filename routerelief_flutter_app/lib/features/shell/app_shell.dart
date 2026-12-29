import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../core/widgets/common_widgets.dart';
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
    HapticFeedback.selectionClick();
    Navigator.push(
      context,
      softSlideRoute<void>(const ProfileSettingsScreen()),
    );
  }

  static const _titles = [
    ('ROUTERELIEF', 'Panjim mobility & response'),
    ('Simulations', 'Live & saved scenarios'),
    ('Live Map', 'Panjim GeoJSON & 3D city'),
    ('Alerts', 'Scenario incident updates'),
    ('Community', 'Local group chat'),
  ];

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final sync = ref.watch(liveSyncProvider.select(
      (s) => (online: s.isOnline, refreshing: s.isRefreshing, ws: s.wsConnected),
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
            // Editorial topbar with hairline bottom border matching dashboard
            Container(
              padding: const EdgeInsets.fromLTRB(16, 10, 10, 10),
              decoration: BoxDecoration(
                color: p.bg,
                border: Border(bottom: BorderSide(color: p.border)),
              ),
              child: Row(
                children: [
                  const RouteReliefLogoMark(size: 34),
                  const SizedBox(width: 11),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Text(
                              title,
                              style: _tab == 0
                                  ? TextStyle(
                                      color: p.text,
                                      fontWeight: FontWeight.w900,
                                      fontSize: 12.5,
                                      letterSpacing: 1.5,
                                    )
                                  : AppTheme.display(context, size: 21, letterSpacing: -0.2),
                            ),
                            const SizedBox(width: 8),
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
                          style: TextStyle(
                            color: p.muted,
                            fontSize: 11,
                            fontWeight: FontWeight.w600,
                          ),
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
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: p.accent,
                            ),
                          )
                        : Icon(Icons.refresh_rounded, color: p.muted, size: 20),
                  ),
                  IconButton(
                    onPressed: _openSettings,
                    tooltip: 'Profile & Settings',
                    icon: Container(
                      width: 32,
                      height: 32,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: p.accentSoft,
                        border: Border.all(color: p.border),
                      ),
                      child: Center(
                        child: profile.completed
                            ? Text(
                                profile.initials,
                                style: TextStyle(
                                  color: p.accent,
                                  fontSize: 11,
                                  fontWeight: FontWeight.w800,
                                ),
                              )
                            : Icon(Icons.person_outline_rounded, size: 17, color: p.accent),
                      ),
                    ),
                  ),
                ],
              ),
            ),
            Expanded(
              child: TweenAnimationBuilder<double>(
                key: ValueKey(_tab),
                tween: Tween(begin: 0.0, end: 1.0),
                duration: const Duration(milliseconds: 200),
                curve: Curves.easeOutCubic,
                builder: (_, t, child) => Opacity(
                  opacity: 0.72 + (0.28 * t),
                  child: Transform.translate(
                    offset: Offset(0, (1 - t) * 5),
                    child: child,
                  ),
                ),
                child: IndexedStack(
                  index: _tab,
                  children: pages,
                ),
              ),
            ),
          ],
        ),
      ),
      bottomNavigationBar: _FloatingPillNavBar(
        selectedIndex: _tab,
        unreadAlerts: unread,
        onSelected: (i) {
          if (i != _tab) {
            HapticFeedback.selectionClick();
            setState(() => _tab = i);
          }
        },
      ),
    );
  }
}

class _FloatingPillNavBar extends StatelessWidget {
  const _FloatingPillNavBar({
    required this.selectedIndex,
    required this.unreadAlerts,
    required this.onSelected,
  });

  final int selectedIndex;
  final int unreadAlerts;
  final ValueChanged<int> onSelected;

  static const _items = [
    (
      label: 'Home',
      icon: Icons.grid_view_outlined,
      activeIcon: Icons.grid_view_rounded,
    ),
    (
      label: 'Simulations',
      icon: Icons.layers_outlined,
      activeIcon: Icons.layers_rounded,
    ),
    (
      label: 'Live Map',
      icon: Icons.map_outlined,
      activeIcon: Icons.map_rounded,
    ),
    (
      label: 'Alerts',
      icon: Icons.notifications_none_rounded,
      activeIcon: Icons.notifications_rounded,
    ),
    (
      label: 'Community',
      icon: Icons.forum_outlined,
      activeIcon: Icons.forum_rounded,
    ),
  ];

  @override
  Widget build(BuildContext context) {
    final isDark = context.isDark;
    // Distinct warm asphalt-olive floating capsule that grounds the cream UI.
    final dockBg = isDark ? const Color(0xFF252D23) : const Color(0xFF232922);
    final dockBorder = isDark ? const Color(0xFF394435) : const Color(0xFF323B31);
    final activePillBg = isDark ? AppColors.lawn : AppColors.lawnDeep;
    final activeFg = isDark ? const Color(0xFF141714) : const Color(0xFFFFFDF8);
    final inactiveFg = isDark ? const Color(0xFFABA99E) : const Color(0xFFC8C5BA);

    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 6, 12, 12),
        child: Align(
          heightFactor: 1,
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 520),
            child: Container(
              height: 68,
              padding: const EdgeInsets.all(6),
              decoration: BoxDecoration(
                color: dockBg,
                borderRadius: BorderRadius.circular(34),
                border: Border.all(color: dockBorder, width: 1),
                boxShadow: [
                  BoxShadow(
                    color: Colors.black.withValues(alpha: isDark ? 0.36 : 0.18),
                    blurRadius: 18,
                    offset: const Offset(0, 7),
                  ),
                ],
              ),
              child: Row(
                children: [
                  for (var i = 0; i < _items.length; i++)
                    Expanded(
                      child: _FloatingNavItem(
                        label: _items[i].label,
                        icon: i == selectedIndex
                            ? _items[i].activeIcon
                            : _items[i].icon,
                        selected: i == selectedIndex,
                        badgeCount: i == 3 ? unreadAlerts : 0,
                        badgeColor: isDark ? AppColors.roofBright : AppColors.roof,
                        activeBg: activePillBg,
                        activeFg: activeFg,
                        inactiveFg: inactiveFg,
                        onTap: () => onSelected(i),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _FloatingNavItem extends StatelessWidget {
  const _FloatingNavItem({
    required this.label,
    required this.icon,
    required this.selected,
    required this.badgeCount,
    required this.badgeColor,
    required this.activeBg,
    required this.activeFg,
    required this.inactiveFg,
    required this.onTap,
  });

  final String label;
  final IconData icon;
  final bool selected;
  final int badgeCount;
  final Color badgeColor;
  final Color activeBg;
  final Color activeFg;
  final Color inactiveFg;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final fg = selected ? activeFg : inactiveFg;

    Widget iconWidget = Icon(icon, size: 20, color: fg);
    if (badgeCount > 0) {
      iconWidget = Badge(
        backgroundColor: badgeColor,
        textColor: Colors.white,
        label: Text(
          badgeCount > 99 ? '99+' : '$badgeCount',
          style: const TextStyle(fontSize: 9.5, fontWeight: FontWeight.w800),
        ),
        child: iconWidget,
      );
    }

    return Semantics(
      button: true,
      selected: selected,
      label: label,
      child: Tooltip(
        message: label,
        child: Material(
          color: Colors.transparent,
          child: InkWell(
            onTap: onTap,
            borderRadius: BorderRadius.circular(28),
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 220),
              curve: Curves.easeOutCubic,
              height: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 6),
              decoration: BoxDecoration(
                color: selected ? activeBg : Colors.transparent,
                borderRadius: BorderRadius.circular(28),
              ),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  iconWidget,
                  const SizedBox(height: 3),
                  Text(
                    label,
                    maxLines: 1,
                    softWrap: false,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      color: fg,
                      fontSize: 9.8,
                      fontWeight: selected ? FontWeight.w800 : FontWeight.w600,
                      letterSpacing: 0.1,
                      height: 1.05,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
