import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/common_widgets.dart';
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

    return Scaffold(
      appBar: AppBar(
        title: Text(scn?.name ?? 'Scenario details'),
        actions: [
          IconButton(
            onPressed: () => ref.read(liveSyncProvider.notifier).refresh(),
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
                  message: 'Return to Simulations and link an active scenario ID.',
                ),
              ),
            )
          : ListView(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 28),
              children: [
                SurfaceCard(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Wrap(
                        spacing: 8,
                        runSpacing: 6,
                        children: [
                          StatusPill(
                            label: (snap?.phase ?? 'baseline').toUpperCase(),
                            color: snap?.phase == 'disrupted'
                                ? p.warn
                                : snap?.phase == 'recovered'
                                    ? p.ok
                                    : p.accent,
                          ),
                          StatusPill(label: 'REV ${scn.revision}', color: p.info),
                          StatusPill(label: scn.profile.toUpperCase(), color: p.accent),
                        ],
                      ),
                      const SizedBox(height: 12),
                      Text(scn.name, style: Theme.of(context).textTheme.headlineSmall),
                      const SizedBox(height: 6),
                      Text(
                        'ID: ${scn.scenarioId}\nDataset: ${bundle.manifest.name} (${scn.datasetId})\nService date: ${scn.serviceDate} · Window: ${Formatters.formatSecToClock(scn.departureSec)} – ${Formatters.formatSecToClock(scn.returnDeadlineSec)}',
                        style: TextStyle(color: p.muted, fontSize: 12, height: 1.5),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 12),
                const SimulatedNoticeBanner(),

                const SizedBox(height: 18),
                const SectionHeader(title: 'Infrastructure status'),
                const SizedBox(height: 8),
                if (snap != null)
                  LayoutBuilder(
                    builder: (context, constraints) {
                      final cols = constraints.maxWidth >= 680 ? 4 : 2;
                      return GridView(
                        shrinkWrap: true,
                        physics: const NeverScrollableScrollPhysics(),
                        gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                          crossAxisCount: cols,
                          crossAxisSpacing: 12,
                          mainAxisSpacing: 12,
                          mainAxisExtent: 122,
                        ),
                        children: [
                          StatTile(
                            label: 'Closed road segments',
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
                  const SizedBox(height: 18),
                  const SectionHeader(title: 'Essential service access'),
                  const SizedBox(height: 8),
                  ServiceAccessChart(metrics: snap.metrics),
                ],

                const SizedBox(height: 18),
                SectionHeader(
                  title: 'Scenario map snapshot',
                  actionLabel: 'Open 3D view',
                  onAction: () {
                    Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (_) => Sim3DViewerScreen(
                          scenarioId: scn.scenarioId,
                          scenarioName: scn.name,
                        ),
                      ),
                    );
                  },
                ),
                const SizedBox(height: 8),
                ClipRRect(
                  borderRadius: BorderRadius.circular(16),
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

                const SizedBox(height: 18),
                SectionHeader(
                  title: 'Recorded events',
                  trailing: '${scn.events.length}',
                ),
                const SizedBox(height: 8),
                if (scn.events.isEmpty)
                  const SurfaceCard(
                    child: Text('No disruption events recorded — network is at baseline.'),
                  )
                else
                  ...scn.events.reversed.map(
                    (entry) => Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: SurfaceCard(
                        padding: const EdgeInsets.all(13),
                        child: Row(
                          children: [
                            Icon(Icons.warning_amber_rounded, color: p.warn, size: 20),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    entry.event.displayTitle,
                                    style: TextStyle(color: p.text, fontWeight: FontWeight.w700, fontSize: 13),
                                  ),
                                  Text(
                                    '${Formatters.humanizeKind(entry.event.kind)} · ${entry.event.target ?? 'Network'} · ${Formatters.formatIsoShort(entry.createdAt)}',
                                    style: TextStyle(color: p.muted, fontSize: 11),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),

                const SizedBox(height: 18),
                const SectionHeader(title: 'Response & recovery info'),
                const SizedBox(height: 8),
                SurfaceCard(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      _InfoRow(
                        label: 'Response fleet (sim)',
                        value: resp != null && resp.totalVehicles > 0
                            ? '${resp.availableVehicles} available / ${resp.totalVehicles} total'
                            : 'Unavailable',
                      ),
                      _InfoRow(
                        label: 'Active missions',
                        value: resp != null ? '${resp.activeMissionsCount}' : '—',
                      ),
                      _InfoRow(
                        label: 'Active recovery shuttles',
                        value: snap != null ? '${snap.activeShuttles.length}' : '—',
                      ),
                      _InfoRow(
                        label: 'Loss restored',
                        value: Formatters.formatPercent(snap?.metrics.lossRestoredPct),
                      ),
                    ],
                  ),
                ),

                if (scn.snapshots.isNotEmpty) ...[
                  const SizedBox(height: 18),
                  SectionHeader(
                    title: 'Snapshot history',
                    trailing: '${scn.snapshots.length}',
                  ),
                  const SizedBox(height: 8),
                  ...scn.snapshots.take(8).map(
                    (s) => Padding(
                      padding: const EdgeInsets.only(bottom: 6),
                      child: SurfaceCard(
                        padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 10),
                        child: Row(
                          children: [
                            StatusPill(
                              label: 'REV ${s.revision}',
                              color: s.phase == 'disrupted'
                                  ? p.warn
                                  : s.phase == 'recovered'
                                      ? p.ok
                                      : p.info,
                            ),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    '${Formatters.humanizeKind(s.phase)} snapshot',
                                    style: TextStyle(color: p.text, fontWeight: FontWeight.w600, fontSize: 12.5),
                                  ),
                                  Text(
                                    '${s.snapshotId} · ${Formatters.formatIsoShort(s.createdAt)}',
                                    style: TextStyle(color: p.muted, fontSize: 10.5),
                                  ),
                                ],
                              ),
                            ),
                            Text(
                              Formatters.formatPercent(s.completePct),
                              style: TextStyle(color: p.accent, fontWeight: FontWeight.w700, fontSize: 13),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ],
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
      padding: const EdgeInsets.symmetric(vertical: 5),
      child: Row(
        children: [
          Expanded(child: Text(label, style: TextStyle(color: p.muted, fontSize: 12.5))),
          Text(value, style: TextStyle(color: p.text, fontWeight: FontWeight.w700, fontSize: 12.5)),
        ],
      ),
    );
  }
}
