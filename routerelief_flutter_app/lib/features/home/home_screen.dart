import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/common_widgets.dart';
import '../../data/models/alert_model.dart';
import '../../data/models/snapshot_model.dart';
import '../../providers/app_providers.dart';
import '../live_map/live_map_screen.dart';

class HomeScreen extends ConsumerWidget {
  const HomeScreen({
    super.key,
    required this.onNavigateTab,
    required this.onOpenSettings,
  });

  final ValueChanged<int> onNavigateTab;
  final VoidCallback onOpenSettings;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.palette;
    final sync = ref.watch(liveSyncProvider);
    final alerts = ref.watch(alertsProvider);
    final bundle = sync.bundle;

    if (sync.isLoading && bundle == null) {
      return ListView(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
        children: const [
          SkeletonCard(height: 150),
          SizedBox(height: 12),
          SkeletonCard(height: 100),
          SizedBox(height: 12),
          SkeletonCard(height: 190),
        ],
      );
    }

    if (bundle == null) {
      return ListView(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
        children: [
          OfflineBanner(
            error: sync.error ?? 'Could not reach the RouteRelief FastAPI backend.',
            onRetry: () => ref.read(liveSyncProvider.notifier).refresh(initial: true),
            onSettings: onOpenSettings,
          ),
          const SizedBox(height: 12),
          const SimulatedNoticeBanner(),
        ],
      );
    }

    final scn = bundle.scenario;
    final snap = bundle.snapshot;
    final metrics = snap?.metrics;
    final mask = snap?.maskSummary;
    final resp = bundle.responseSummary;

    final statusColor = sync.isOnline
        ? (snap?.phase == 'disrupted' ? p.warn : p.ok)
        : p.warn;
    final statusLabel = sync.isOnline
        ? (snap != null ? snap.phase.toUpperCase() : 'CONNECTED')
        : 'STALE';

    return RefreshIndicator(
      onRefresh: () => ref.read(liveSyncProvider.notifier).refresh(),
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 28),
        children: [
          if (sync.isStale) ...[
            OfflineBanner(
              error: sync.error ?? 'Connection interrupted.',
              isStale: true,
              onRetry: () => ref.read(liveSyncProvider.notifier).refresh(),
            ),
            const SizedBox(height: 12),
          ],
          if (bundle.scenarioError != null) ...[
            SurfaceCard(
              borderColor: p.warn.withValues(alpha: 0.45),
              backgroundColor: p.warn.withValues(alpha: 0.08),
              padding: const EdgeInsets.all(12),
              child: Row(
                children: [
                  Icon(Icons.link_off_rounded, color: p.warn, size: 18),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'Could not load configured scenario: ${bundle.scenarioError}',
                      style: TextStyle(color: p.text, fontSize: 12),
                    ),
                  ),
                  TextButton(onPressed: onOpenSettings, child: const Text('Fix')),
                ],
              ),
            ),
            const SizedBox(height: 12),
          ],

          // Hero active scenario card
          SurfaceCard(
            padding: const EdgeInsets.all(18),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    StatusPill(label: statusLabel, color: statusColor),
                    if (sync.wsConnected) ...[
                      const SizedBox(width: 6),
                      StatusPill(label: 'WS LIVE', color: p.accent, icon: Icons.bolt_rounded),
                    ],
                    const Spacer(),
                    Icon(Icons.sync_rounded, size: 13, color: p.muted),
                    const SizedBox(width: 4),
                    Text(
                      'Synced ${Formatters.formatClock(sync.lastSyncedAt)}',
                      style: TextStyle(color: p.muted, fontSize: 11),
                    ),
                  ],
                ),
                const SizedBox(height: 14),
                Text(
                  scn?.name ?? '${bundle.manifest.name} (No Scenario Linked)',
                  style: Theme.of(context).textTheme.headlineSmall,
                ),
                const SizedBox(height: 4),
                Text(
                  scn != null
                      ? '${bundle.manifest.name} · ${scn.scenarioId} · Revision ${scn.revision}'
                      : 'Dataset: ${bundle.manifest.datasetId} · Link a scenario ID from the admin dashboard in Settings.',
                  style: TextStyle(color: p.muted, fontSize: 12),
                ),
                const SizedBox(height: 16),
                Row(
                  children: [
                    Expanded(
                      child: _HeroMetric(
                        label: 'Complete access',
                        value: Formatters.formatPercent(metrics?.completePct),
                        color: p.accent,
                      ),
                    ),
                    Expanded(
                      child: _HeroMetric(
                        label: 'Outward access',
                        value: Formatters.formatPercent(metrics?.outwardPct),
                        color: p.ok,
                      ),
                    ),
                    Expanded(
                      child: _HeroMetric(
                        label: 'Isolated zones',
                        value: Formatters.formatInt(metrics?.isolatedZoneCount),
                        color: (metrics?.isolatedZoneCount ?? 0) > 0
                            ? p.critical
                            : p.ok,
                      ),
                    ),
                  ],
                ),
                if (scn == null) ...[
                  const SizedBox(height: 14),
                  SizedBox(
                    width: double.infinity,
                    child: OutlinedButton.icon(
                      onPressed: onOpenSettings,
                      icon: const Icon(Icons.link_rounded, size: 16),
                      label: const Text('Link active scenario ID'),
                    ),
                  ),
                ],
              ],
            ),
          ),

          const SizedBox(height: 14),
          const SimulatedNoticeBanner(),
          const SizedBox(height: 18),

          // Infrastructure impact grid (strictly real backend counts or "—")
          SectionHeader(
            title: 'Network & impact summary',
            actionLabel: 'Simulations',
            onAction: () => onNavigateTab(1),
          ),
          const SizedBox(height: 10),
          LayoutBuilder(
            builder: (context, constraints) {
              final w = constraints.maxWidth;
              final cols = w >= 1040
                  ? 6
                  : w >= 620
                      ? 3
                      : 2;
              return GridView(
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                  crossAxisCount: cols,
                  crossAxisSpacing: 12,
                  mainAxisSpacing: 12,
                  mainAxisExtent: 132,
                ),
                children: [
                  StatTile(
                    label: 'Active events',
                    value: scn != null ? '${scn.events.length}' : '—',
                    icon: Icons.warning_amber_rounded,
                    accent: (scn?.events.length ?? 0) > 0 ? p.warn : p.ok,
                    subtitle: scn != null ? scn.primaryIncidentSummary : 'No scenario',
                  ),
                  StatTile(
                    label: 'Affected roads',
                    value: mask != null ? '${mask.totalClosedRoadSegments}' : '—',
                    icon: Icons.block_rounded,
                    accent: (mask?.totalClosedRoadSegments ?? 0) > 0 ? p.critical : p.accent,
                    subtitle: mask != null ? '${mask.floodPolygonCount} flood polygon(s)' : 'Unavailable',
                  ),
                  StatTile(
                    label: 'Affected bridges',
                    value: mask != null ? '${mask.closedBridgeIds.length}' : '—',
                    icon: Icons.alt_route_rounded,
                    accent: (mask?.closedBridgeIds.length ?? 0) > 0 ? p.critical : p.accent,
                    subtitle: 'of ${bundle.manifest.bridges.length} mapped',
                  ),
                  StatTile(
                    label: 'Affected stops',
                    value: mask != null ? '${mask.totalAffectedStops}' : '—',
                    icon: Icons.directions_bus_outlined,
                    accent: (mask?.totalAffectedStops ?? 0) > 0 ? p.warn : p.accent,
                    subtitle: 'of ${bundle.manifest.stops.length} mapped',
                  ),
                  StatTile(
                    label: 'Response vehicles',
                    value: resp != null && resp.totalVehicles > 0
                        ? '${resp.availableVehicles}/${resp.totalVehicles}'
                        : '—',
                    icon: Icons.emergency_outlined,
                    accent: p.info,
                    subtitle: resp != null
                        ? '${resp.activeMissionsCount} active mission(s)'
                        : 'Unavailable',
                  ),
                  StatTile(
                    label: 'Recovery restored',
                    value: metrics?.lossRestoredPct != null
                        ? Formatters.formatPercent(metrics!.lossRestoredPct)
                        : '—',
                    icon: Icons.trending_up_rounded,
                    accent: p.ok,
                    subtitle: snap != null
                        ? '${snap.activeShuttles.length} shuttle(s) active'
                        : 'No snapshot',
                  ),
                ],
              );
            },
          ),

          // Service breakdown chart using real backend metrics
          if (metrics != null && metrics.byService.isNotEmpty) ...[
            const SizedBox(height: 20),
            const SectionHeader(
              title: 'Access by essential service',
              trailing: 'Complete %',
            ),
            const SizedBox(height: 10),
            ServiceAccessChart(metrics: metrics),
          ],

          const SizedBox(height: 20),
          SectionHeader(
            title: 'Live map preview',
            actionLabel: 'Full map',
            onAction: () => onNavigateTab(2),
          ),
          const SizedBox(height: 10),
          SurfaceCard(
            padding: EdgeInsets.zero,
            onTap: () => onNavigateTab(2),
            child: ClipRRect(
              borderRadius: BorderRadius.circular(16),
              child: SizedBox(
                height: 195,
                child: RouteReliefMapView(
                  features: bundle.features,
                  centerLat: bundle.manifest.centerLat,
                  centerLon: bundle.manifest.centerLon,
                  interactive: false,
                  initialZoom: 12.8,
                ),
              ),
            ),
          ),

          const SizedBox(height: 20),
          SectionHeader(
            title: 'Recent simulated alerts',
            actionLabel: 'Alert centre',
            onAction: () => onNavigateTab(3),
          ),
          const SizedBox(height: 10),
          if (alerts.isEmpty)
            const EmptyStateView(
              icon: Icons.notifications_none_rounded,
              title: 'No alerts for current view',
              message:
                  'Link an active scenario ID in Settings to monitor simulated disruption and snapshot updates.',
            )
          else
            ...alerts.take(3).map(
                  (a) => Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: SurfaceCard(
                      padding: const EdgeInsets.all(13),
                      onTap: () => onNavigateTab(3),
                      child: Row(
                        children: [
                          Icon(
                            a.severity == AlertSeverity.critical
                                ? Icons.error_outline_rounded
                                : a.severity == AlertSeverity.warning
                                    ? Icons.warning_amber_rounded
                                    : Icons.info_outline_rounded,
                            color: a.severity == AlertSeverity.critical
                                ? p.critical
                                : a.severity == AlertSeverity.warning
                                    ? p.warn
                                    : p.info,
                            size: 20,
                          ),
                          const SizedBox(width: 11),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  a.title,
                                  style: TextStyle(color: p.text, fontWeight: FontWeight.w700, fontSize: 13),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  '${a.category.label} · ${Formatters.formatRelativeAge(a.timestamp)}',
                                  style: TextStyle(color: p.muted, fontSize: 11),
                                ),
                              ],
                            ),
                          ),
                          StatusPill(
                            label: 'SIM',
                            color: p.warn,
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
        ],
      ),
    );
  }
}

class _HeroMetric extends StatelessWidget {
  const _HeroMetric({
    required this.label,
    required this.value,
    required this.color,
  });

  final String label;
  final String value;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          value,
          style: TextStyle(
            color: color,
            fontSize: 22,
            fontWeight: FontWeight.w800,
            letterSpacing: -0.6,
          ),
        ),
        Text(label, style: TextStyle(color: p.muted, fontSize: 11)),
      ],
    );
  }
}

class ServiceAccessChart extends StatelessWidget {
  const ServiceAccessChart({super.key, required this.metrics});

  final SnapshotMetrics metrics;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final entries = metrics.byService.entries.toList();
    if (entries.isEmpty) return const SizedBox.shrink();

    return SurfaceCard(
      padding: const EdgeInsets.fromLTRB(12, 18, 16, 12),
      child: SizedBox(
        height: 180,
        child: BarChart(
          BarChartData(
            maxY: 100,
            minY: 0,
            gridData: FlGridData(
              show: true,
              drawVerticalLine: false,
              horizontalInterval: 25,
              getDrawingHorizontalLine: (_) => FlLine(
                color: p.border,
                strokeWidth: 1,
                dashArray: [4, 4],
              ),
            ),
            borderData: FlBorderData(show: false),
            barTouchData: BarTouchData(
              touchTooltipData: BarTouchTooltipData(
                getTooltipColor: (_) => p.surfaceRaised,
                getTooltipItem: (group, _, rod, __) {
                  final e = entries[group.x.toInt()];
                  return BarTooltipItem(
                    '${Formatters.humanizeKind(e.key)}\n${rod.toY.toStringAsFixed(1)}% (${e.value.completeServed}/${e.value.eligible})',
                    TextStyle(color: p.text, fontSize: 11, fontWeight: FontWeight.w600),
                  );
                },
              ),
            ),
            titlesData: FlTitlesData(
              rightTitles: const AxisTitles(sideTitles: SideTitles(showTitles: false)),
              topTitles: const AxisTitles(sideTitles: SideTitles(showTitles: false)),
              leftTitles: AxisTitles(
                sideTitles: SideTitles(
                  showTitles: true,
                  interval: 25,
                  reservedSize: 34,
                  getTitlesWidget: (value, meta) => SideTitleWidget(
                    meta: meta,
                    child: Text(
                      '${value.toInt()}%',
                      style: TextStyle(color: p.muted, fontSize: 10),
                    ),
                  ),
                ),
              ),
              bottomTitles: AxisTitles(
                sideTitles: SideTitles(
                  showTitles: true,
                  reservedSize: 30,
                  getTitlesWidget: (value, meta) {
                    final idx = value.toInt();
                    if (idx < 0 || idx >= entries.length) {
                      return const SizedBox.shrink();
                    }
                    final raw = Formatters.humanizeKind(entries[idx].key);
                    final label = raw.length > 9 ? '${raw.substring(0, 8)}…' : raw;
                    return SideTitleWidget(
                      meta: meta,
                      child: Text(
                        label,
                        style: TextStyle(color: p.muted, fontSize: 10, fontWeight: FontWeight.w600),
                      ),
                    );
                  },
                ),
              ),
            ),
            barGroups: [
              for (var i = 0; i < entries.length; i++)
                BarChartGroupData(
                  x: i,
                  barRods: [
                    BarChartRodData(
                      toY: entries[i].value.completePct ?? 0,
                      width: 22,
                      color: (entries[i].value.completePct ?? 0) >= 80
                          ? p.ok
                          : (entries[i].value.completePct ?? 0) >= 50
                              ? p.warn
                              : p.critical,
                      borderRadius: const BorderRadius.vertical(top: Radius.circular(6)),
                      backDrawRodData: BackgroundBarChartRodData(
                        show: true,
                        toY: 100,
                        color: p.surfaceRaised,
                      ),
                    ),
                  ],
                ),
            ],
          ),
        ),
      ),
    );
  }
}
