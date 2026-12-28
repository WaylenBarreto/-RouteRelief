import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/common_widgets.dart';
import '../../providers/app_providers.dart';
import 'simulation_detail_screen.dart';

class SimulationsScreen extends ConsumerStatefulWidget {
  const SimulationsScreen({super.key, required this.onOpenSettings});

  final VoidCallback onOpenSettings;

  @override
  ConsumerState<SimulationsScreen> createState() => _SimulationsScreenState();
}

class _SimulationsScreenState extends ConsumerState<SimulationsScreen> {
  final TextEditingController _searchController = TextEditingController();
  String _query = '';
  String _phaseFilter = 'all';

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final sync = ref.watch(liveSyncProvider);
    final settings = ref.watch(settingsProvider);
    final bundle = sync.bundle;

    if (sync.isLoading && bundle == null) {
      return ListView(
        padding: const EdgeInsets.all(16),
        children: const [
          SkeletonCard(height: 52),
          SizedBox(height: 12),
          SkeletonCard(height: 160),
          SizedBox(height: 12),
          SkeletonCard(height: 120),
        ],
      );
    }

    if (bundle == null) {
      return ListView(
        padding: const EdgeInsets.all(16),
        children: [
          OfflineBanner(
            error: sync.error ?? 'Backend unavailable.',
            onRetry: () => ref.read(liveSyncProvider.notifier).refresh(initial: true),
            onSettings: widget.onOpenSettings,
          ),
        ],
      );
    }

    final scn = bundle.scenario;
    final snap = bundle.snapshot;
    final q = _query.trim().toLowerCase();
    final isFollowingActive = settings.scenarioId.trim().isEmpty;

    final matchesActive = scn != null &&
        (q.isEmpty ||
            scn.name.toLowerCase().contains(q) ||
            scn.scenarioId.toLowerCase().contains(q) ||
            scn.datasetId.toLowerCase().contains(q) ||
            scn.primaryIncidentSummary.toLowerCase().contains(q)) &&
        (_phaseFilter == 'all' || (snap?.phase ?? 'baseline') == _phaseFilter);

    final discovered = bundle.availableScenarios.where((item) {
      final matchesQ = q.isEmpty ||
          item.name.toLowerCase().contains(q) ||
          item.scenarioId.toLowerCase().contains(q) ||
          item.datasetId.toLowerCase().contains(q);
      final matchesPhase = _phaseFilter == 'all' || item.phase == _phaseFilter;
      return matchesQ && matchesPhase;
    }).toList();

    final datasets = bundle.datasets
        .where((d) =>
            q.isEmpty ||
            d.name.toLowerCase().contains(q) ||
            d.datasetId.toLowerCase().contains(q))
        .toList();

    return RefreshIndicator(
      onRefresh: () => ref.read(liveSyncProvider.notifier).refresh(),
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 28),
        children: [
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _searchController,
                  onChanged: (v) => setState(() => _query = v),
                  decoration: InputDecoration(
                    hintText: 'Search scenarios, IDs, datasets…',
                    prefixIcon: const Icon(Icons.search_rounded, size: 19),
                    suffixIcon: _query.isNotEmpty
                        ? IconButton(
                            icon: const Icon(Icons.clear_rounded, size: 18),
                            onPressed: () {
                              _searchController.clear();
                              setState(() => _query = '');
                            },
                          )
                        : null,
                  ),
                ),
              ),
              if (!isFollowingActive) ...[
                const SizedBox(width: 8),
                IconButton.filledTonal(
                  onPressed: () => ref.read(settingsProvider.notifier).followActiveScenario(),
                  tooltip: 'Auto-follow active scenario',
                  icon: const Icon(Icons.bolt_rounded),
                ),
              ],
            ],
          ),
          const SizedBox(height: 10),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: [
                for (final phase in ['all', 'baseline', 'disrupted', 'recovered'])
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: ChoiceChip(
                      label: Text(Formatters.humanizeKind(phase)),
                      selected: _phaseFilter == phase,
                      onSelected: (_) => setState(() => _phaseFilter = phase),
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 14),

          SectionHeader(
            title: isFollowingActive ? 'Live active scenario' : 'Selected scenario',
            trailing: sync.wsConnected ? 'WS LIVE' : 'POLLING',
          ),
          const SizedBox(height: 8),
          if (scn == null)
            const EmptyStateView(
              icon: Icons.layers_outlined,
              title: 'No scenarios on server yet',
              message:
                  'Create a simulation from the web admin dashboard. It will appear here automatically via WebSockets.',
            )
          else if (!matchesActive)
            SurfaceCard(
              child: Text(
                'Current scenario "${scn.name}" does not match your search/filter.',
                style: TextStyle(color: p.muted, fontSize: 12.5),
              ),
            )
          else
            SurfaceCard(
              onTap: () {
                Navigator.push(
                  context,
                  MaterialPageRoute(builder: (_) => const SimulationDetailScreen()),
                );
              },
              borderColor: p.accent.withValues(alpha: 0.45),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      StatusPill(
                        label: (snap?.phase ?? 'baseline').toUpperCase(),
                        color: snap?.phase == 'disrupted'
                            ? p.warn
                            : snap?.phase == 'recovered'
                                ? p.ok
                                : p.accent,
                      ),
                      const SizedBox(width: 6),
                      StatusPill(label: 'REV ${scn.revision}', color: p.info),
                      if (bundle.activeScenarioId == scn.scenarioId) ...[
                        const SizedBox(width: 6),
                        StatusPill(label: 'ACTIVE', color: p.ok),
                      ],
                      const Spacer(),
                      Icon(Icons.chevron_right_rounded, color: p.muted),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Text(scn.name, style: Theme.of(context).textTheme.titleMedium),
                  const SizedBox(height: 4),
                  Text(
                    '${scn.scenarioId} · ${scn.datasetId}',
                    style: TextStyle(color: p.muted, fontSize: 11.5),
                  ),
                  const SizedBox(height: 12),
                  Wrap(
                    spacing: 14,
                    runSpacing: 6,
                    children: [
                      _MiniSpec(
                        icon: Icons.warning_amber_rounded,
                        label: '${scn.events.length} events',
                      ),
                      _MiniSpec(
                        icon: Icons.category_outlined,
                        label: scn.primaryIncidentSummary,
                      ),
                      _MiniSpec(
                        icon: Icons.schedule_rounded,
                        label: 'Updated ${Formatters.formatIsoShort(scn.latestEventCreatedAt)}',
                      ),
                      if (snap?.metrics.completePct != null)
                        _MiniSpec(
                          icon: Icons.check_circle_outline,
                          label: '${Formatters.formatPercent(snap!.metrics.completePct)} served',
                        ),
                    ],
                  ),
                ],
              ),
            ),

          if (discovered.isNotEmpty) ...[
            const SizedBox(height: 20),
            SectionHeader(
              title: 'All discovered scenarios',
              trailing: '${discovered.length} found',
            ),
            const SizedBox(height: 8),
            ...discovered.map((item) {
              final isCurrent = scn?.scenarioId == item.scenarioId;
              return Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: SurfaceCard(
                  borderColor: isCurrent ? p.accent.withValues(alpha: 0.5) : p.border,
                  onTap: () async {
                    if (item.isActive) {
                      await ref.read(settingsProvider.notifier).followActiveScenario();
                    } else {
                      await ref.read(settingsProvider.notifier).update(scenarioId: item.scenarioId);
                    }
                    if (!context.mounted) return;
                    if (isCurrent) {
                      Navigator.push(
                        context,
                        MaterialPageRoute(builder: (_) => const SimulationDetailScreen()),
                      );
                    }
                  },
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          StatusPill(
                            label: item.phase.toUpperCase(),
                            color: item.phase == 'disrupted'
                                ? p.warn
                                : item.phase == 'recovered'
                                    ? p.ok
                                    : p.accent,
                          ),
                          const SizedBox(width: 6),
                          StatusPill(label: 'REV ${item.revision}', color: p.info),
                          if (item.isActive) ...[
                            const SizedBox(width: 6),
                            StatusPill(label: 'ACTIVE', color: p.ok),
                          ],
                          const Spacer(),
                          Text(
                            isCurrent ? 'Open' : 'View',
                            style: TextStyle(color: p.accent, fontSize: 12, fontWeight: FontWeight.w700),
                          ),
                        ],
                      ),
                      const SizedBox(height: 9),
                      Text(item.name, style: TextStyle(color: p.text, fontWeight: FontWeight.w700, fontSize: 14)),
                      const SizedBox(height: 3),
                      Text(
                        '${item.scenarioId} · ${item.datasetId} · ${item.eventCount} event(s)'
                        '${item.completePct != null ? ' · ${Formatters.formatPercent(item.completePct)} served' : ''}',
                        style: TextStyle(color: p.muted, fontSize: 11.5),
                      ),
                    ],
                  ),
                ),
              );
            }),
          ],

          const SizedBox(height: 20),
          SectionHeader(
            title: 'Available backend datasets',
            trailing: '${datasets.length} found',
          ),
          const SizedBox(height: 8),
          if (datasets.isEmpty)
            SurfaceCard(
              child: Text('No datasets match your search.', style: TextStyle(color: p.muted)),
            )
          else
            ...datasets.map(
              (d) => Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: SurfaceCard(
                  padding: const EdgeInsets.all(14),
                  child: Row(
                    children: [
                      Container(
                        width: 36,
                        height: 36,
                        decoration: BoxDecoration(
                          color: p.info.withValues(alpha: 0.12),
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: Icon(Icons.public_rounded, color: p.info, size: 19),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(d.name, style: TextStyle(color: p.text, fontWeight: FontWeight.w700, fontSize: 13.5)),
                            Text(d.datasetId, style: TextStyle(color: p.muted, fontSize: 11)),
                          ],
                        ),
                      ),
                      StatusPill(
                        label: d.isSynthetic ? 'SYNTHETIC' : 'MAPPED',
                        color: d.isSynthetic ? p.warn : p.ok,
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

class _MiniSpec extends StatelessWidget {
  const _MiniSpec({required this.icon, required this.label});

  final IconData icon;
  final String label;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(icon, size: 13, color: p.accent),
        const SizedBox(width: 4),
        Text(label, style: TextStyle(color: p.text, fontSize: 11.5, fontWeight: FontWeight.w500)),
      ],
    );
  }
}
