import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/common_widgets.dart';
import '../../data/models/alert_model.dart';
import '../../providers/app_providers.dart';

class AlertsScreen extends ConsumerStatefulWidget {
  const AlertsScreen({super.key, required this.onOpenSettings});

  final VoidCallback onOpenSettings;

  @override
  ConsumerState<AlertsScreen> createState() => _AlertsScreenState();
}

class _AlertsScreenState extends ConsumerState<AlertsScreen> {
  AlertSeverity? _severityFilter;
  AlertCategory? _categoryFilter;

  void _openAlertDetail(AlertItem alert) {
    final p = context.palette;
    ref.read(settingsProvider.notifier).markAlertRead(alert.id);
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: p.surface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (ctx) => Padding(
        padding: const EdgeInsets.fromLTRB(20, 18, 20, 28),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Center(
              child: Container(
                width: 36,
                height: 4,
                margin: const EdgeInsets.only(bottom: 16),
                decoration: BoxDecoration(
                  color: p.border,
                  borderRadius: BorderRadius.circular(4),
                ),
              ),
            ),
            Wrap(
              spacing: 8,
              runSpacing: 6,
              children: [
                StatusPill(
                  label: alert.severity.label,
                  color: _severityColor(p, alert.severity),
                ),
                StatusPill(label: alert.category.label.toUpperCase(), color: p.info),
                if (alert.isSimulated) StatusPill(label: 'SIMULATED', color: p.muted),
              ],
            ),
            const SizedBox(height: 14),
            Text(alert.title, style: AppTheme.display(ctx, size: 24)),
            const SizedBox(height: 8),
            Text(alert.message, style: TextStyle(color: p.muted, height: 1.5, fontSize: 13.5)),
            const SizedBox(height: 14),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: p.sage,
                borderRadius: BorderRadius.circular(10),
                border: Border.all(color: p.border),
              ),
              child: Text(
                'SOURCE   ${alert.isSimulated ? 'Simulated scenario event' : 'System'}\n'
                'SCENARIO ${alert.scenarioId ?? '—'}\n'
                'TARGET   ${alert.target ?? 'Network'}\n'
                'TIME     ${Formatters.formatIsoShort(alert.timestamp.toIso8601String())}',
                style: AppTheme.mono(ctx, size: 10.5, color: p.text),
              ),
            ),
            const SizedBox(height: 18),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () {
                      ref.read(settingsProvider.notifier).dismissAlert(alert.id);
                      Navigator.pop(ctx);
                    },
                    icon: const Icon(Icons.delete_outline_rounded, size: 17),
                    label: const Text('Dismiss'),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: FilledButton(
                    onPressed: () => Navigator.pop(ctx),
                    child: const Text('Close'),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Color _severityColor(AppPalette p, AlertSeverity s) {
    switch (s) {
      case AlertSeverity.critical:
        return p.critical;
      case AlertSeverity.warning:
        return p.warn;
      case AlertSeverity.info:
        return p.info;
    }
  }

  IconData _categoryIcon(AlertCategory c) {
    switch (c) {
      case AlertCategory.flood:
        return Icons.water_drop_outlined;
      case AlertCategory.roadClosure:
        return Icons.block_rounded;
      case AlertCategory.bridgeDisruption:
        return Icons.alt_route_rounded;
      case AlertCategory.transportDisruption:
        return Icons.directions_bus_outlined;
      case AlertCategory.infrastructure:
        return Icons.apartment_rounded;
      case AlertCategory.recovery:
        return Icons.check_circle_outline_rounded;
      case AlertCategory.simulationUpdate:
        return Icons.sync_rounded;
      case AlertCategory.system:
        return Icons.info_outline_rounded;
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final allAlerts = ref.watch(alertsProvider);
    final unreadCount = ref.watch(unreadAlertsCountProvider);
    final hasScenario =
        ref.watch(liveSyncProvider.select((s) => s.bundle?.scenario != null));

    final critCount =
        allAlerts.where((a) => a.severity == AlertSeverity.critical).length;
    final warnCount =
        allAlerts.where((a) => a.severity == AlertSeverity.warning).length;

    final filtered = allAlerts.where((a) {
      if (_severityFilter != null && a.severity != _severityFilter) return false;
      if (_categoryFilter != null && a.category != _categoryFilter) return false;
      return true;
    }).toList();

    final activeIncidents = filtered
        .where((a) =>
            a.category != AlertCategory.simulationUpdate &&
            a.category != AlertCategory.system)
        .toList();
    final systemUpdates = filtered
        .where((a) =>
            a.category == AlertCategory.simulationUpdate ||
            a.category == AlertCategory.system)
        .toList();

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 32),
      children: [
        // Unified single summary rail (tappable quick-filters)
        Container(
          padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 4),
          decoration: BoxDecoration(
            color: p.surface,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: p.border),
          ),
          child: IntrinsicHeight(
            child: Row(
              children: [
                Expanded(
                  child: _SummaryRailSegment(
                    label: 'CRITICAL',
                    count: critCount,
                    color: p.critical,
                    active: _severityFilter == AlertSeverity.critical,
                    onTap: () => setState(() {
                      _severityFilter = _severityFilter == AlertSeverity.critical
                          ? null
                          : AlertSeverity.critical;
                    }),
                  ),
                ),
                VerticalDivider(width: 1, color: p.border),
                Expanded(
                  child: _SummaryRailSegment(
                    label: 'WARNING',
                    count: warnCount,
                    color: p.warn,
                    active: _severityFilter == AlertSeverity.warning,
                    onTap: () => setState(() {
                      _severityFilter = _severityFilter == AlertSeverity.warning
                          ? null
                          : AlertSeverity.warning;
                    }),
                  ),
                ),
                VerticalDivider(width: 1, color: p.border),
                Expanded(
                  child: _SummaryRailSegment(
                    label: 'UNREAD',
                    count: unreadCount,
                    color: p.accent,
                    active: false,
                    onTap: () => setState(() {
                      _severityFilter = null;
                      _categoryFilter = null;
                    }),
                  ),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 10),
        // Subtle slim disclaimer caption instead of heavy card
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 4),
          child: Row(
            children: [
              Icon(Icons.science_outlined, size: 13.5, color: p.muted),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  'Simulated scenario events — not live emergency dispatch.',
                  style: TextStyle(color: p.muted, fontSize: 11),
                ),
              ),
              if (unreadCount > 0)
                TextButton(
                  onPressed: () {
                    HapticFeedback.lightImpact();
                    ref
                        .read(settingsProvider.notifier)
                        .markAllAlertsRead(allAlerts.map((a) => a.id));
                  },
                  style: TextButton.styleFrom(
                    foregroundColor: p.accent,
                    minimumSize: const Size(44, 38),
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  ),
                  child: const Text(
                    'Mark all read',
                    style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800),
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(height: 12),

        // Segmented severity pill track
        Container(
          padding: const EdgeInsets.all(4),
          decoration: BoxDecoration(
            color: p.surfaceRaised,
            borderRadius: BorderRadius.circular(12),
          ),
          child: Row(
            children: [
              _SegmentedTab(
                label: 'All',
                selected: _severityFilter == null,
                onTap: () => setState(() => _severityFilter = null),
              ),
              for (final sev in AlertSeverity.values)
                _SegmentedTab(
                  label: Formatters.humanizeKind(sev.name),
                  selected: _severityFilter == sev,
                  dotColor: _severityColor(p, sev),
                  onTap: () => setState(() {
                    _severityFilter = _severityFilter == sev ? null : sev;
                  }),
                ),
            ],
          ),
        ),
        const SizedBox(height: 10),

        // Lightweight horizontal category pills
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(
            children: [
              _CategoryPill(
                label: 'All topics',
                selected: _categoryFilter == null,
                onTap: () => setState(() => _categoryFilter = null),
              ),
              for (final cat in AlertCategory.values)
                _CategoryPill(
                  label: cat.label,
                  selected: _categoryFilter == cat,
                  onTap: () => setState(() {
                    _categoryFilter = _categoryFilter == cat ? null : cat;
                  }),
                ),
            ],
          ),
        ),
        const SizedBox(height: 18),

        if (filtered.isEmpty)
          EmptyStateView(
            icon: Icons.notifications_none_rounded,
            title: hasScenario ? 'No matching alerts' : 'No scenario alerts yet',
            message: hasScenario
                ? 'Try clearing your severity or category filters.'
                : 'Select an active scenario to receive simulated alerts derived from backend events.',
            actionLabel: hasScenario ? null : 'Open settings',
            onAction: hasScenario ? null : widget.onOpenSettings,
          )
        else ...[
          if (activeIncidents.isNotEmpty) ...[
            const SectionHeader(
              eyebrow: 'Live feed',
              title: 'Active incidents',
            ),
            const SizedBox(height: 8),
            _AlertTimelineGroup(
              alerts: activeIncidents,
              severityColor: (s) => _severityColor(p, s),
              categoryIcon: _categoryIcon,
              onTap: _openAlertDetail,
            ),
          ],
          if (systemUpdates.isNotEmpty) ...[
            if (activeIncidents.isNotEmpty) const SizedBox(height: 20),
            const SectionHeader(
              eyebrow: 'Snapshot log',
              title: 'System updates',
            ),
            const SizedBox(height: 8),
            _AlertTimelineGroup(
              alerts: systemUpdates,
              severityColor: (s) => _severityColor(p, s),
              categoryIcon: _categoryIcon,
              onTap: _openAlertDetail,
            ),
          ],
        ],
      ],
    );
  }
}

class _SummaryRailSegment extends StatelessWidget {
  const _SummaryRailSegment({
    required this.label,
    required this.count,
    required this.color,
    required this.active,
    required this.onTap,
  });

  final String label;
  final int count;
  final Color color;
  final bool active;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return InkWell(
      onTap: () {
        HapticFeedback.selectionClick();
        onTap();
      },
      borderRadius: BorderRadius.circular(10),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 180),
        constraints: const BoxConstraints(minHeight: 54),
        margin: const EdgeInsets.symmetric(horizontal: 4),
        padding: const EdgeInsets.symmetric(vertical: 8),
        decoration: BoxDecoration(
          color: active ? color.withValues(alpha: 0.14) : Colors.transparent,
          borderRadius: BorderRadius.circular(10),
        ),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Text(
              '$count',
              style: AppTheme.display(
                context,
                size: 28,
                color: active ? color : p.text,
                height: 1.0,
              ),
            ),
            const SizedBox(height: 4),
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 6,
                  height: 6,
                  decoration: BoxDecoration(color: color, shape: BoxShape.circle),
                ),
                const SizedBox(width: 4),
                Text(
                  label,
                  style: AppTheme.eyebrow(
                    context,
                    color: active ? color : p.muted,
                  ).copyWith(fontSize: 9),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _SegmentedTab extends StatelessWidget {
  const _SegmentedTab({
    required this.label,
    required this.selected,
    required this.onTap,
    this.dotColor,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;
  final Color? dotColor;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Expanded(
      child: InkWell(
        onTap: () {
          HapticFeedback.selectionClick();
          onTap();
        },
        borderRadius: BorderRadius.circular(9),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 180),
          constraints: const BoxConstraints(minHeight: 40),
          padding: const EdgeInsets.symmetric(vertical: 10),
          decoration: BoxDecoration(
            color: selected ? p.surface : Colors.transparent,
            borderRadius: BorderRadius.circular(9),
            boxShadow: selected
                ? [
                    BoxShadow(
                      color: Colors.black.withValues(alpha: context.isDark ? 0.25 : 0.06),
                      blurRadius: 6,
                      offset: const Offset(0, 2),
                    ),
                  ]
                : null,
          ),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              if (dotColor != null) ...[
                Container(
                  width: 6,
                  height: 6,
                  decoration: BoxDecoration(color: dotColor, shape: BoxShape.circle),
                ),
                const SizedBox(width: 4),
              ],
              Flexible(
                child: Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    color: selected ? p.text : p.muted,
                    fontSize: 11.5,
                    fontWeight: selected ? FontWeight.w800 : FontWeight.w600,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _CategoryPill extends StatelessWidget {
  const _CategoryPill({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Padding(
      padding: const EdgeInsets.only(right: 6),
      child: InkWell(
        onTap: () {
          HapticFeedback.selectionClick();
          onTap();
        },
        borderRadius: BorderRadius.circular(99),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 160),
          constraints: const BoxConstraints(minHeight: 38),
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
          decoration: BoxDecoration(
            color: selected ? p.accent : Colors.transparent,
            borderRadius: BorderRadius.circular(99),
            border: Border.all(
              color: selected ? p.accent : p.border,
            ),
          ),
          child: Text(
            label,
            style: TextStyle(
              color: selected
                  ? (context.isDark ? const Color(0xFF141714) : Colors.white)
                  : p.muted,
              fontSize: 11,
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
      ),
    );
  }
}

class _AlertTimelineGroup extends StatelessWidget {
  const _AlertTimelineGroup({
    required this.alerts,
    required this.severityColor,
    required this.categoryIcon,
    required this.onTap,
  });

  final List<AlertItem> alerts;
  final Color Function(AlertSeverity) severityColor;
  final IconData Function(AlertCategory) categoryIcon;
  final ValueChanged<AlertItem> onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Container(
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: p.border),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        children: [
          for (var i = 0; i < alerts.length; i++) ...[
            if (i > 0) Divider(height: 1, indent: 42, color: p.border),
            _AlertTimelineRow(
              alert: alerts[i],
              color: severityColor(alerts[i].severity),
              icon: categoryIcon(alerts[i].category),
              isFirst: i == 0,
              isLast: i == alerts.length - 1,
              onTap: () => onTap(alerts[i]),
            ),
          ],
        ],
      ),
    );
  }
}

class _AlertTimelineRow extends StatelessWidget {
  const _AlertTimelineRow({
    required this.alert,
    required this.color,
    required this.icon,
    required this.isFirst,
    required this.isLast,
    required this.onTap,
  });

  final AlertItem alert;
  final Color color;
  final IconData icon;
  final bool isFirst;
  final bool isLast;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return InkWell(
      onTap: onTap,
      child: Container(
        color: alert.isRead
            ? Colors.transparent
            : color.withValues(alpha: context.isDark ? 0.08 : 0.05),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
        child: IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Timeline node + vertical connector rail
              SizedBox(
                width: 18,
                child: Column(
                  children: [
                    Expanded(
                      flex: 1,
                      child: Container(
                        width: 1.5,
                        color: isFirst ? Colors.transparent : p.border,
                      ),
                    ),
                    Container(
                      width: alert.isRead ? 9 : 11,
                      height: alert.isRead ? 9 : 11,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: alert.isRead ? p.surface : color,
                        border: Border.all(color: color, width: 2),
                      ),
                    ),
                    Expanded(
                      flex: 3,
                      child: Container(
                        width: 1.5,
                        color: isLast ? Colors.transparent : p.border,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 10),
              // Content
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Icon(icon, size: 15, color: color),
                        const SizedBox(width: 6),
                        Expanded(
                          child: Text(
                            alert.title,
                            style: TextStyle(
                              color: p.text,
                              fontWeight: alert.isRead ? FontWeight.w700 : FontWeight.w800,
                              fontSize: 13.5,
                              height: 1.2,
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Text(
                          Formatters.formatRelativeAge(alert.timestamp),
                          style: AppTheme.mono(context, size: 10, color: p.muted),
                        ),
                      ],
                    ),
                    const SizedBox(height: 5),
                    Text(
                      alert.message,
                      style: TextStyle(
                        color: p.muted,
                        fontSize: 12,
                        height: 1.4,
                      ),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                    ),
                    const SizedBox(height: 7),
                    Row(
                      children: [
                        Text(
                          alert.severity.label,
                          style: AppTheme.mono(
                            context,
                            size: 9.5,
                            weight: FontWeight.w700,
                            color: color,
                          ),
                        ),
                        Text(
                          '  ·  ${alert.category.label.toUpperCase()}',
                          style: AppTheme.mono(context, size: 9.5, color: p.muted),
                        ),
                        if (alert.isSimulated)
                          Text(
                            '  ·  SIM',
                            style: AppTheme.mono(context, size: 9.5, color: p.muted),
                          ),
                        const Spacer(),
                        Icon(Icons.chevron_right_rounded, size: 16, color: p.muted),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
