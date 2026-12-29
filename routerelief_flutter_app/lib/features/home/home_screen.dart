import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/common_widgets.dart';
import '../../core/widgets/vehicle_3d_viewer.dart';
import '../../data/models/alert_model.dart';
import '../../data/models/snapshot_model.dart';
import '../../providers/app_providers.dart';
import '../live_map/live_map_screen.dart';
import '../sim_3d/sim_3d_screen.dart';

class HomeScreen extends ConsumerWidget {
  const HomeScreen({
    super.key,
    required this.onNavigateTab,
    required this.onOpenSettings,
  });

  final ValueChanged<int> onNavigateTab;
  final VoidCallback onOpenSettings;

  String _greeting() {
    final h = DateTime.now().hour;
    if (h < 12) return 'Good morning';
    if (h < 17) return 'Good afternoon';
    return 'Good evening';
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.palette;
    final sync = ref.watch(liveSyncProvider);
    final alerts = ref.watch(alertsProvider);
    final prefs = ref.watch(settingsProvider);
    final bundle = sync.bundle;

    if (sync.isLoading && bundle == null) {
      return ListView(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
        children: const [
          SkeletonCard(height: 310),
          SizedBox(height: 14),
          SkeletonCard(height: 120),
          SizedBox(height: 14),
          SkeletonCard(height: 220),
        ],
      );
    }

    if (bundle == null) {
      return ListView(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
        children: [
          HomeHero3DStage(
            greeting: 'Welcome to RouteRelief.',
            cityName: 'Panjim',
            syncLabel: 'OFFLINE',
            isWsLive: false,
            scenarioName: 'Waiting for backend server',
            scenarioPhase: 'offline',
            revision: null,
            onOpen3DCity: () {
              Navigator.push(
                context,
                MaterialPageRoute(builder: (_) => const Sim3DViewerScreen()),
              );
            },
            onOpenSimulations: () => onNavigateTab(1),
          ),
          const SizedBox(height: 14),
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
    final firstName = prefs.displayName.split(' ').first;
    final greetingText = prefs.profileCompleted && firstName != 'Community'
        ? '${_greeting()}, $firstName.'
        : 'City pulse, at a glance.';

    void open3DCity() {
      Navigator.push(
        context,
        MaterialPageRoute(
          builder: (_) => Sim3DViewerScreen(
            scenarioId: scn?.scenarioId,
            scenarioName: scn?.name,
          ),
        ),
      );
    }

    return RefreshIndicator(
      onRefresh: () => ref.read(liveSyncProvider.notifier).refresh(),
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 32),
        children: [
          if (sync.isStale) ...[
            OfflineBanner(
              error: sync.error ?? 'Connection interrupted.',
              isStale: true,
              onRetry: () => ref.read(liveSyncProvider.notifier).refresh(),
            ),
            const SizedBox(height: 12),
          ],

          // Top Hero 3D Rescue Helicopter Stage
          HomeHero3DStage(
            greeting: greetingText,
            cityName: bundle.manifest.name,
            syncLabel: sync.wsConnected
                ? 'WS LIVE'
                : 'SYNC ${Formatters.formatClock(sync.lastSyncedAt)}',
            isWsLive: sync.wsConnected,
            scenarioName: scn?.name,
            scenarioPhase: snap?.phase ?? 'baseline',
            revision: scn?.revision,
            onOpen3DCity: open3DCity,
            onOpenSimulations: () => onNavigateTab(1),
          ),

          const SizedBox(height: 22),

          // Asymmetric Editorial Bento Network Summary
          SectionHeader(
            eyebrow: 'Snapshot telemetry',
            title: 'Network summary',
            actionLabel: 'Simulations',
            onAction: () => onNavigateTab(1),
          ),
          const SizedBox(height: 10),
          _NetworkSummaryBento(
            completePct: metrics?.completePct,
            completeServed: metrics?.completeServed,
            eligiblePairs: metrics?.eligiblePairs,
            hasSnapshot: snap != null,
            activeEventsCount: scn?.events.length,
            primaryIncident: scn?.primaryIncidentSummary,
            isolatedZones: metrics?.isolatedZoneCount,
            closedRoads: mask?.totalClosedRoadSegments,
            floodPolygonCount: mask?.floodPolygonCount,
            closedBridges: mask?.closedBridgeIds.length,
            totalBridges: bundle.manifest.bridges.length,
            affectedStops: mask?.totalAffectedStops,
            totalStops: bundle.manifest.stops.length,
          ),

          const SizedBox(height: 22),

          // Full Interactive 3D Response & Traffic Fleet Showcase
          SectionHeader(
            eyebrow: '3D fleet viewer',
            title: 'Ground & air units',
            actionLabel: 'Live 3D City',
            onAction: open3DCity,
          ),
          const SizedBox(height: 10),
          Fleet3DShowcase(
            availableCount: resp?.availableVehicles,
            totalCount: resp?.totalVehicles,
            onOpen3DCity: open3DCity,
          ),

          if (metrics != null && metrics.byService.isNotEmpty) ...[
            const SizedBox(height: 22),
            const SectionHeader(
              eyebrow: 'Essential services',
              title: 'Access by service',
              trailing: 'COMPLETE %',
            ),
            const SizedBox(height: 10),
            RepaintBoundary(child: ServiceAccessChart(metrics: metrics)),
          ],

          const SizedBox(height: 22),
          SectionHeader(
            eyebrow: 'Network cartography',
            title: 'Live map preview',
            actionLabel: 'Full map',
            onAction: () => onNavigateTab(2),
          ),
          const SizedBox(height: 10),
          SurfaceCard(
            padding: EdgeInsets.zero,
            onTap: () => onNavigateTab(2),
            child: ClipRRect(
              borderRadius: BorderRadius.circular(14),
              child: SizedBox(
                height: 205,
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

          const SizedBox(height: 22),
          SectionHeader(
            eyebrow: 'Incident log',
            title: 'Recent updates',
            actionLabel: 'All alerts',
            onAction: () => onNavigateTab(3),
          ),
          const SizedBox(height: 10),
          if (alerts.isEmpty)
            const EmptyStateView(
              icon: Icons.notifications_none_rounded,
              title: 'All quiet on the network',
              message: 'No active scenario events reported right now.',
            )
          else
            SurfaceCard(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
              child: Column(
                children: [
                  for (var i = 0; i < alerts.take(4).length; i++) ...[
                    if (i > 0) Divider(height: 1, color: p.border),
                    _EditorialAlertRow(
                      alert: alerts[i],
                      onTap: () => onNavigateTab(3),
                    ),
                  ],
                ],
              ),
            ),

          const SizedBox(height: 16),
          const SimulatedNoticeBanner(),
        ],
      ),
    );
  }
}

class _NetworkSummaryBento extends StatelessWidget {
  const _NetworkSummaryBento({
    required this.completePct,
    required this.completeServed,
    required this.eligiblePairs,
    required this.hasSnapshot,
    required this.activeEventsCount,
    required this.primaryIncident,
    required this.isolatedZones,
    required this.closedRoads,
    required this.floodPolygonCount,
    required this.closedBridges,
    required this.totalBridges,
    required this.affectedStops,
    required this.totalStops,
  });

  final double? completePct;
  final int? completeServed;
  final int? eligiblePairs;
  final bool hasSnapshot;
  final int? activeEventsCount;
  final String? primaryIncident;
  final int? isolatedZones;
  final int? closedRoads;
  final int? floodPolygonCount;
  final int? closedBridges;
  final int totalBridges;
  final int? affectedStops;
  final int totalStops;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final pct = completePct;
    final accessColor = pct == null
        ? p.muted
        : pct >= 80
            ? p.ok
            : pct >= 50
                ? p.warn
                : p.critical;
    final accessTag = pct == null
        ? 'NO DATA'
        : pct >= 80
            ? 'HEALTHY'
            : pct >= 50
                ? 'DEGRADED'
                : 'CRITICAL';
    final eventsColor = (activeEventsCount ?? 0) > 0 ? p.warn : p.ok;
    final isolatedColor = (isolatedZones ?? 0) > 0 ? p.critical : p.ok;

    return Column(
      children: [
        // Tier 1: Featured Complete Access meter card
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: p.surface,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: p.border),
          ),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Text('COMPLETE ACCESS', style: AppTheme.eyebrow(context)),
                        const SizedBox(width: 8),
                        StatusPill(label: accessTag, color: accessColor),
                      ],
                    ),
                    const SizedBox(height: 6),
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.baseline,
                      textBaseline: TextBaseline.alphabetic,
                      children: [
                        Text(
                          Formatters.formatPercent(pct),
                          style: AppTheme.display(
                            context,
                            size: 38,
                            color: p.text,
                            height: 1.0,
                            letterSpacing: -0.9,
                          ),
                        ),
                        const SizedBox(width: 8),
                        Text(
                          hasSnapshot
                              ? '${completeServed ?? 0}/${eligiblePairs ?? 0} pairs'
                              : 'No snapshot',
                          style: AppTheme.mono(context, size: 11, color: p.muted),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(99),
                      child: LinearProgressIndicator(
                        value: ((pct ?? 0) / 100).clamp(0.0, 1.0),
                        minHeight: 7,
                        backgroundColor: accessColor.withValues(alpha: 0.14),
                        valueColor: AlwaysStoppedAnimation<Color>(accessColor),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 16),
              SizedBox(
                width: 60,
                height: 60,
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    CircularProgressIndicator(
                      value: ((pct ?? 0) / 100).clamp(0.0, 1.0),
                      strokeWidth: 6.5,
                      strokeCap: StrokeCap.round,
                      backgroundColor: accessColor.withValues(alpha: 0.14),
                      valueColor: AlwaysStoppedAnimation<Color>(accessColor),
                    ),
                    Center(
                      child: Icon(
                        (pct ?? 100) >= 80
                            ? Icons.check_rounded
                            : Icons.trending_down_rounded,
                        size: 22,
                        color: accessColor,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 10),

        // Tier 2: Softly tinted 2-column highlight cards (no identical borders)
        Row(
          children: [
            Expanded(
              child: Container(
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: eventsColor.withValues(alpha: context.isDark ? 0.14 : 0.10),
                  borderRadius: BorderRadius.circular(14),
                ),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Active events',
                            style: TextStyle(
                              color: p.muted,
                              fontSize: 11.5,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            activeEventsCount != null ? '$activeEventsCount' : '—',
                            style: AppTheme.display(
                              context,
                              size: 32,
                              color: p.text,
                              height: 1.0,
                            ),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            primaryIncident ?? 'No scenario',
                            style: TextStyle(
                              color: eventsColor,
                              fontSize: 11,
                              fontWeight: FontWeight.w800,
                            ),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ],
                      ),
                    ),
                    Icon(Icons.warning_amber_rounded, size: 20, color: eventsColor),
                  ],
                ),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Container(
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: isolatedColor.withValues(alpha: context.isDark ? 0.14 : 0.09),
                  borderRadius: BorderRadius.circular(14),
                ),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Isolated zones',
                            style: TextStyle(
                              color: p.muted,
                              fontSize: 11.5,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            Formatters.formatInt(isolatedZones),
                            style: AppTheme.display(
                              context,
                              size: 32,
                              color: p.text,
                              height: 1.0,
                            ),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            (isolatedZones ?? 0) > 0
                                ? 'Needs attention'
                                : 'All connected',
                            style: TextStyle(
                              color: isolatedColor,
                              fontSize: 11,
                              fontWeight: FontWeight.w800,
                            ),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ],
                      ),
                    ),
                    Icon(Icons.location_off_outlined, size: 20, color: isolatedColor),
                  ],
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 10),

        // Tier 3: Unified hairline-divided infrastructure strip
        Container(
          padding: const EdgeInsets.symmetric(vertical: 14, horizontal: 6),
          decoration: BoxDecoration(
            color: p.surface,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: p.border),
          ),
          child: IntrinsicHeight(
            child: Row(
              children: [
                Expanded(
                  child: _InfraRailCell(
                    label: 'ROADS',
                    value: closedRoads != null ? '$closedRoads' : '—',
                    sub: floodPolygonCount != null
                        ? '$floodPolygonCount flood zone'
                        : 'Unavailable',
                    dotColor: (closedRoads ?? 0) > 0 ? p.critical : p.ok,
                  ),
                ),
                VerticalDivider(width: 1, color: p.border),
                Expanded(
                  child: _InfraRailCell(
                    label: 'BRIDGES',
                    value: closedBridges != null ? '$closedBridges' : '—',
                    sub: 'of $totalBridges closed',
                    dotColor: (closedBridges ?? 0) > 0 ? p.critical : p.ok,
                  ),
                ),
                VerticalDivider(width: 1, color: p.border),
                Expanded(
                  child: _InfraRailCell(
                    label: 'STOPS',
                    value: affectedStops != null ? '$affectedStops' : '—',
                    sub: 'of $totalStops affected',
                    dotColor: (affectedStops ?? 0) > 0 ? p.warn : p.ok,
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

class _InfraRailCell extends StatelessWidget {
  const _InfraRailCell({
    required this.label,
    required this.value,
    required this.sub,
    required this.dotColor,
  });

  final String label;
  final String value;
  final String sub;
  final Color dotColor;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 6),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 6,
                height: 6,
                decoration: BoxDecoration(color: dotColor, shape: BoxShape.circle),
              ),
              const SizedBox(width: 4),
              Text(
                label,
                style: AppTheme.eyebrow(context).copyWith(fontSize: 9),
              ),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            value,
            style: AppTheme.display(context, size: 26, color: p.text, height: 1.05),
          ),
          const SizedBox(height: 2),
          Text(
            sub,
            textAlign: TextAlign.center,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(color: p.muted, fontSize: 10, fontWeight: FontWeight.w600),
          ),
        ],
      ),
    );
  }
}

class _EditorialAlertRow extends StatelessWidget {
  const _EditorialAlertRow({required this.alert, required this.onTap});

  final AlertItem alert;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final c = alert.severity == AlertSeverity.critical
        ? p.critical
        : alert.severity == AlertSeverity.warning
            ? p.warn
            : p.info;

    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 12),
        child: Row(
          children: [
            Container(
              width: 4,
              height: 36,
              decoration: BoxDecoration(
                color: c,
                borderRadius: BorderRadius.circular(4),
              ),
            ),
            const SizedBox(width: 11),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    alert.title,
                    style: TextStyle(
                      color: p.text,
                      fontWeight: FontWeight.w800,
                      fontSize: 13,
                    ),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  const SizedBox(height: 2),
                  Text(
                    '${alert.category.label.toUpperCase()} · ${Formatters.formatRelativeAge(alert.timestamp)}',
                    style: AppTheme.mono(context, size: 10, color: p.muted),
                  ),
                ],
              ),
            ),
            StatusPill(label: alert.severity.label, color: c),
          ],
        ),
      ),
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
        height: 184,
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
                getTooltipColor: (_) => AppColors.asphalt,
                getTooltipItem: (group, _, rod, __) {
                  final e = entries[group.x.toInt()];
                  return BarTooltipItem(
                    '${Formatters.humanizeKind(e.key)}\n${rod.toY.toStringAsFixed(1)}% (${e.value.completeServed}/${e.value.eligible})',
                    const TextStyle(
                      color: AppColors.paper,
                      fontSize: 11,
                      fontWeight: FontWeight.w700,
                    ),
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
                  reservedSize: 38,
                  getTitlesWidget: (value, meta) => SideTitleWidget(
                    meta: meta,
                    child: Text(
                      '${value.toInt()}%',
                      style: AppTheme.mono(context, size: 9.5, color: p.muted),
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
                    final label = raw.length > 10 ? '${raw.substring(0, 9)}…' : raw;
                    return SideTitleWidget(
                      meta: meta,
                      child: Text(
                        label,
                        style: TextStyle(
                          color: p.text,
                          fontSize: 10.5,
                          fontWeight: FontWeight.w700,
                        ),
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
                      width: 24,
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
