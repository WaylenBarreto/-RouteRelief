import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/common_widgets.dart';
import '../../core/widgets/vehicle_3d_viewer.dart';
import '../../providers/app_providers.dart';
import '../home/home_screen.dart';
import '../live_map/live_map_screen.dart';
import '../sim_3d/sim_3d_screen.dart';

class SimulationDetailScreen extends ConsumerWidget {
  const SimulationDetailScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.palette;
    final bundle = ref.watch(liveSyncProvider.select((s) => s.bundle));
    final scn = bundle?.scenario;
    final snap = bundle?.snapshot;
    final resp = bundle?.responseSummary;
    final phase = snap?.phase ?? 'baseline';

    void open3D() {
      if (scn == null) return;
      Navigator.push(
        context,
        MaterialPageRoute(
          builder: (_) => Sim3DViewerScreen(
            scenarioId: scn.scenarioId,
            scenarioName: scn.name,
          ),
        ),
      );
    }

    return Scaffold(
      appBar: AppBar(
        title: Text(scn?.name ?? 'Scenario details'),
        actions: [
          IconButton(
            onPressed: () => ref.read(liveSyncProvider.notifier).refresh(),
            tooltip: 'Refresh',
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: bundle == null || scn == null
          ? const Center(
              child: Padding(
                padding: EdgeInsets.all(24),
                child: EmptyStateView(
                  icon: Icons.layers_clear_outlined,
                  title: 'No scenario loaded',
                  message: 'Return to Simulations and select a scenario.',
                ),
              ),
            )
          : ListView(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
              children: [
                // Editorial scenario header + visual Phase Stepper
                SurfaceCard(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          StatusPill(label: scn.profile.toUpperCase(), color: p.accent),
                          const Spacer(),
                          Text(
                            'REV ${scn.revision}',
                            style: AppTheme.mono(context, size: 10.5, color: p.muted),
                          ),
                        ],
                      ),
                      const SizedBox(height: 10),
                      Text(scn.name, style: AppTheme.display(context, size: 26)),
                      const SizedBox(height: 4),
                      Text(
                        '${scn.scenarioId}  ·  ${bundle.manifest.name}\n'
                        '${scn.serviceDate}  ·  ${Formatters.formatSecToClock(scn.departureSec)}–${Formatters.formatSecToClock(scn.returnDeadlineSec)}',
                        style: AppTheme.mono(context, size: 10.5),
                      ),
                      const SizedBox(height: 16),
                      _PhaseStepper(activePhase: phase),
                    ],
                  ),
                ),

                const SizedBox(height: 12),
                const SimulatedNoticeBanner(),

                const SizedBox(height: 22),
                const SectionHeader(
                  eyebrow: 'Infrastructure impact',
                  title: 'Closures & disruption',
                ),
                const SizedBox(height: 10),
                if (snap != null)
                  LayoutBuilder(
                    builder: (context, constraints) {
                      final cols = constraints.maxWidth >= 680 ? 4 : 2;
                      return GridView(
                        shrinkWrap: true,
                        physics: const NeverScrollableScrollPhysics(),
                        gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                          crossAxisCount: cols,
                          crossAxisSpacing: 10,
                          mainAxisSpacing: 10,
                          mainAxisExtent: 118,
                        ),
                        children: [
                          StatTile(
                            label: 'Closed roads',
                            value: '${snap.maskSummary.totalClosedRoadSegments}',
                            icon: Icons.block_rounded,
                            accent: p.critical,
                          ),
                          StatTile(
                            label: 'Closed bridges',
                            value: '${snap.maskSummary.closedBridgeIds.length}',
                            icon: Icons.alt_route_rounded,
                            accent: p.warn,
                          ),
                          StatTile(
                            label: 'Affected stops',
                            value: '${snap.maskSummary.totalAffectedStops}',
                            icon: Icons.directions_bus_outlined,
                            accent: p.warn,
                          ),
                          StatTile(
                            label: 'Suspended trips',
                            value: Formatters.formatInt(snap.suspendedTripCount),
                            icon: Icons.cancel_outlined,
                            accent: p.critical,
                          ),
                        ],
                      );
                    },
                  )
                else
                  const SurfaceCard(
                    child: Text('Snapshot metrics are not yet available for this scenario.'),
                  ),

                if (snap != null && snap.metrics.byService.isNotEmpty) ...[
                  const SizedBox(height: 22),
                  const SectionHeader(
                    eyebrow: 'Accessibility',
                    title: 'Essential service access',
                  ),
                  const SizedBox(height: 10),
                  RepaintBoundary(child: ServiceAccessChart(metrics: snap.metrics)),
                ],

                const SizedBox(height: 22),
                SectionHeader(
                  eyebrow: 'Cartography',
                  title: 'Scenario map',
                  actionLabel: 'Open 3D city',
                  onAction: open3D,
                ),
                const SizedBox(height: 10),
                ClipRRect(
                  borderRadius: BorderRadius.circular(14),
                  child: SizedBox(
                    height: 240,
                    child: RouteReliefMapView(
                      features: bundle.features,
                      centerLat: bundle.manifest.centerLat,
                      centerLon: bundle.manifest.centerLon,
                      interactive: true,
                      initialZoom: 13.0,
                    ),
                  ),
                ),

                const SizedBox(height: 22),
                SectionHeader(
                  eyebrow: 'Chronology',
                  title: 'Event timeline',
                  trailing: '${scn.events.length} EVENTS',
                ),
                const SizedBox(height: 10),
                if (scn.events.isEmpty)
                  const SurfaceCard(
                    child: Text('No disruption events recorded — network is at baseline.'),
                  )
                else
                  SurfaceCard(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                      children: [
                        for (var i = 0; i < scn.events.length; i++) ...[
                          _TimelineEventRow(
                            title: scn.events[scn.events.length - 1 - i].event.displayTitle,
                            meta:
                                '${Formatters.humanizeKind(scn.events[scn.events.length - 1 - i].event.kind)} · ${scn.events[scn.events.length - 1 - i].event.target ?? 'Network'}',
                            time: Formatters.formatIsoShort(
                              scn.events[scn.events.length - 1 - i].createdAt,
                            ),
                            isFirst: i == 0,
                            isLast: i == scn.events.length - 1,
                          ),
                        ],
                      ],
                    ),
                  ),

                const SizedBox(height: 22),
                const SectionHeader(
                  eyebrow: '3D fleet models',
                  title: 'Response & recovery fleet',
                ),
                const SizedBox(height: 10),
                Fleet3DShowcase(
                  availableCount: resp?.availableVehicles,
                  totalCount: resp?.totalVehicles,
                  onOpen3DCity: open3D,
                ),
                const SizedBox(height: 12),
                SurfaceCard(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                  child: Column(
                    children: [
                      _InfoRow(
                        label: 'Response fleet',
                        value: resp != null && resp.totalVehicles > 0
                            ? '${resp.availableVehicles} / ${resp.totalVehicles} ready'
                            : 'Unavailable',
                      ),
                      Divider(height: 1, color: p.border),
                      _InfoRow(
                        label: 'Active missions',
                        value: resp != null ? '${resp.activeMissionsCount}' : '—',
                      ),
                      Divider(height: 1, color: p.border),
                      _InfoRow(
                        label: 'Recovery shuttles',
                        value: snap != null ? '${snap.activeShuttles.length}' : '—',
                      ),
                      Divider(height: 1, color: p.border),
                      _InfoRow(
                        label: 'Loss restored',
                        value: Formatters.formatPercent(snap?.metrics.lossRestoredPct),
                      ),
                    ],
                  ),
                ),

                if (scn.snapshots.isNotEmpty) ...[
                  const SizedBox(height: 22),
                  SectionHeader(
                    eyebrow: 'Audit log',
                    title: 'Snapshot history',
                    trailing: '${scn.snapshots.length}',
                  ),
                  const SizedBox(height: 10),
                  SurfaceCard(
                    padding: EdgeInsets.zero,
                    child: Column(
                      children: [
                        for (var i = 0; i < scn.snapshots.take(8).length; i++) ...[
                          if (i > 0) Divider(height: 1, color: p.border),
                          Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                            child: Row(
                              children: [
                                StatusPill(
                                  label: 'REV ${scn.snapshots[i].revision}',
                                  color: scn.snapshots[i].phase == 'disrupted'
                                      ? p.critical
                                      : scn.snapshots[i].phase == 'recovered'
                                          ? p.ok
                                          : p.info,
                                ),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        '${Formatters.humanizeKind(scn.snapshots[i].phase)} snapshot',
                                        style: TextStyle(
                                          color: p.text,
                                          fontWeight: FontWeight.w700,
                                          fontSize: 13,
                                        ),
                                      ),
                                      Text(
                                        '${scn.snapshots[i].snapshotId} · ${Formatters.formatIsoShort(scn.snapshots[i].createdAt)}',
                                        style: AppTheme.mono(context, size: 9.5),
                                      ),
                                    ],
                                  ),
                                ),
                                Text(
                                  Formatters.formatPercent(scn.snapshots[i].completePct),
                                  style: AppTheme.display(context, size: 18, color: p.accent),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                ],
              ],
            ),
    );
  }
}

class _PhaseStepper extends StatelessWidget {
  const _PhaseStepper({required this.activePhase});

  final String activePhase;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final steps = [
      (key: 'baseline', label: 'Baseline', color: p.info),
      (key: 'disrupted', label: 'Disrupted', color: p.critical),
      (key: 'recovered', label: 'Recovered', color: p.ok),
    ];
    final activeIdx = steps.indexWhere((s) => s.key == activePhase).clamp(0, 2);

    return Row(
      children: [
        for (var i = 0; i < steps.length; i++) ...[
          if (i > 0)
            Expanded(
              child: Container(
                height: 2,
                color: i <= activeIdx ? steps[i].color : p.border,
              ),
            ),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
            decoration: BoxDecoration(
              color: i == activeIdx ? steps[i].color : p.surfaceRaised,
              borderRadius: BorderRadius.circular(20),
              border: Border.all(
                color: i == activeIdx ? steps[i].color : p.border,
              ),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(
                  i < activeIdx
                      ? Icons.check_circle_rounded
                      : i == activeIdx
                          ? Icons.radio_button_checked_rounded
                          : Icons.circle_outlined,
                  size: 13,
                  color: i == activeIdx ? Colors.white : p.muted,
                ),
                const SizedBox(width: 5),
                Text(
                  steps[i].label,
                  style: TextStyle(
                    color: i == activeIdx ? Colors.white : p.muted,
                    fontSize: 11,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ],
            ),
          ),
        ],
      ],
    );
  }
}

class _TimelineEventRow extends StatelessWidget {
  const _TimelineEventRow({
    required this.title,
    required this.meta,
    required this.time,
    required this.isFirst,
    required this.isLast,
  });

  final String title;
  final String meta;
  final String time;
  final bool isFirst;
  final bool isLast;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SizedBox(
            width: 20,
            child: Column(
              children: [
                Expanded(
                  child: Container(
                    width: 2,
                    color: isFirst ? Colors.transparent : p.border,
                  ),
                ),
                Container(
                  width: 10,
                  height: 10,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: isFirst ? p.critical : p.accent,
                    border: Border.all(color: p.surface, width: 1.5),
                  ),
                ),
                Expanded(
                  child: Container(
                    width: 2,
                    color: isLast ? Colors.transparent : p.border,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Padding(
              padding: EdgeInsets.only(top: isFirst ? 0 : 8, bottom: isLast ? 0 : 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: TextStyle(
                      color: p.text,
                      fontWeight: FontWeight.w800,
                      fontSize: 13.5,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    meta,
                    style: TextStyle(color: p.muted, fontSize: 11.5),
                  ),
                  Text(time, style: AppTheme.mono(context, size: 9.5)),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _InfoRow extends StatelessWidget {
  const _InfoRow({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 10),
      child: Row(
        children: [
          Expanded(
            child: Text(
              label,
              style: TextStyle(color: p.muted, fontSize: 13, fontWeight: FontWeight.w600),
            ),
          ),
          Text(
            value,
            style: AppTheme.mono(context, size: 12.5, weight: FontWeight.w700, color: p.text),
          ),
        ],
      ),
    );
  }
}
