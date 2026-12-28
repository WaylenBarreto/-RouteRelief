import 'package:flutter/material.dart';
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
            Row(
              children: [
                StatusPill(
                  label: alert.severity.label,
                  color: _severityColor(p, alert.severity),
                ),
                const SizedBox(width: 8),
                StatusPill(label: alert.category.label.toUpperCase(), color: p.info),
                if (alert.isSimulated) ...[
                  const SizedBox(width: 8),
                  StatusPill(label: 'SIMULATED', color: p.warn),
                ],
              ],
            ),
            const SizedBox(height: 14),
            Text(alert.title, style: Theme.of(ctx).textTheme.titleMedium),
            const SizedBox(height: 8),
            Text(alert.message, style: TextStyle(color: p.muted, height: 1.5)),
            const SizedBox(height: 12),
            Text(
              'Source: ${alert.isSimulated ? 'Simulated backend scenario event' : 'System'}\n'
              'Scenario: ${alert.scenarioId ?? '—'}\n'
              'Target: ${alert.target ?? 'Network'}\n'
              'Time: ${alert.timestamp.toLocal()}',
              style: TextStyle(color: p.muted, fontSize: 11.5, height: 1.5),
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
                    label: const Text('Dismiss locally'),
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
    final hasScenario = ref.watch(liveSyncProvider.select((s) => s.bundle?.scenario != null));

    final filtered = allAlerts.where((a) {
      if (_severityFilter != null && a.severity != _severityFilter) return false;
      if (_categoryFilter != null && a.category != _categoryFilter) return false;
      return true;
    }).toList();

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 28),
      children: [
        const SimulatedNoticeBanner(),
        const SizedBox(height: 12),
        Row(
          children: [
            Text(
              '$unreadCount unread',
              style: TextStyle(color: p.muted, fontSize: 12.5, fontWeight: FontWeight.w600),
            ),
            const Spacer(),
            if (unreadCount > 0)
              TextButton.icon(
                onPressed: () {
                  ref
                      .read(settingsProvider.notifier)
                      .markAllAlertsRead(allAlerts.map((a) => a.id));
                },
                icon: const Icon(Icons.done_all_rounded, size: 16),
                label: const Text('Mark all read'),
              ),
          ],
        ),
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(
            children: [
              Padding(
                padding: const EdgeInsets.only(right: 8),
                child: ChoiceChip(
                  label: const Text('All severities'),
                  selected: _severityFilter == null,
                  onSelected: (_) => setState(() => _severityFilter = null),
                ),
              ),
              for (final sev in AlertSeverity.values)
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: ChoiceChip(
                    label: Text(Formatters.humanizeKind(sev.name)),
                    selected: _severityFilter == sev,
                    onSelected: (_) => setState(() {
                      _severityFilter = _severityFilter == sev ? null : sev;
                    }),
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(height: 8),
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(
            children: [
              Padding(
                padding: const EdgeInsets.only(right: 8),
                child: FilterChip(
                  label: const Text('All categories'),
                  selected: _categoryFilter == null,
                  onSelected: (_) => setState(() => _categoryFilter = null),
                ),
              ),
              for (final cat in AlertCategory.values)
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: FilterChip(
                    label: Text(cat.label),
                    selected: _categoryFilter == cat,
                    onSelected: (_) => setState(() {
                      _categoryFilter = _categoryFilter == cat ? null : cat;
                    }),
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(height: 14),

        if (filtered.isEmpty)
          EmptyStateView(
            icon: Icons.notifications_none_rounded,
            title: hasScenario ? 'No matching alerts' : 'No scenario alerts yet',
            message: hasScenario
                ? 'Try clearing your severity or category filters.'
                : 'Link an active scenario ID in Settings to receive simulated scenario alerts derived from real backend events.',
            actionLabel: hasScenario ? null : 'Open settings',
            onAction: hasScenario ? null : widget.onOpenSettings,
          )
        else
          ...filtered.map((a) {
            final c = _severityColor(p, a.severity);
            return Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: SurfaceCard(
                onTap: () => _openAlertDetail(a),
                borderColor: a.isRead ? p.border : c.withValues(alpha: 0.48),
                backgroundColor: a.isRead ? p.surface : p.surfaceRaised,
                padding: const EdgeInsets.all(14),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Container(
                      width: 36,
                      height: 36,
                      decoration: BoxDecoration(
                        color: c.withValues(alpha: 0.14),
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Icon(_categoryIcon(a.category), color: c, size: 19),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              if (!a.isRead) ...[
                                Container(
                                  width: 7,
                                  height: 7,
                                  decoration: BoxDecoration(color: c, shape: BoxShape.circle),
                                ),
                                const SizedBox(width: 6),
                              ],
                              Expanded(
                                child: Text(
                                  a.title,
                                  style: TextStyle(
                                    color: p.text,
                                    fontWeight: a.isRead ? FontWeight.w600 : FontWeight.w800,
                                    fontSize: 13.5,
                                  ),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 4),
                          Text(
                            a.message,
                            style: TextStyle(color: p.muted, fontSize: 12, height: 1.4),
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                          ),
                          const SizedBox(height: 8),
                          Wrap(
                            spacing: 6,
                            runSpacing: 4,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [
                              StatusPill(label: a.severity.label, color: c),
                              if (a.isSimulated)
                                StatusPill(label: 'SIMULATED', color: p.warn),
                              Text(
                                '${a.category.label} · ${Formatters.formatRelativeAge(a.timestamp)}',
                                style: TextStyle(color: p.muted, fontSize: 10.5),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            );
          }),
      ],
    );
  }
}
