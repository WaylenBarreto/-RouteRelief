import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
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

  Color _phaseColor(AppPalette p, String phase) {
    switch (phase) {
      case 'disrupted':
        return p.critical;
      case 'recovered':
        return p.ok;
      default:
        return p.info;
    }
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
          SkeletonCard(height: 170),
          SizedBox(height: 12),
          SkeletonCard(height: 110),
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
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 32),
        children: [
          // Editorial search + auto-follow row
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
                OutlinedButton.icon(
                  onPressed: () =>
                      ref.read(settingsProvider.notifier).followActiveScenario(),
                  icon: const Icon(Icons.bolt_rounded, size: 16),
                  label: const Text('Follow'),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: p.accent,
                    minimumSize: const Size(0, 48),
                  ),
                ),
              ],
            ],
          ),
          const SizedBox(height: 12),

          // Sharp Swiss phase filter strip
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: [
                for (final phase in ['all', 'baseline', 'disrupted', 'recovered'])
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: _PhaseTab(
                      label: Formatters.humanizeKind(phase),
                      selected: _phaseFilter == phase,
                      dotColor: phase == 'all' ? p.accent : _phaseColor(p, phase),
                      onTap: () => setState(() => _phaseFilter = phase),
                    ),
                  ),
              ],
            ),
          ),

          const SizedBox(height: 20),

          SectionHeader(
            eyebrow: isFollowingActive ? 'Auto-following server' : 'Pinned selection',
            title: 'Active scenario',
            trailing: sync.wsConnected ? 'WS LIVE' : 'POLLING',
          ),
          const SizedBox(height: 10),

          if (scn == null)
            const EmptyStateView(
              icon: Icons.layers_outlined,
              title: 'No scenarios on server yet',
              message:
                  'Create a simulation from the web operations dashboard. It will appear here automatically.',
            )
          else if (!matchesActive)
            SurfaceCard(
              child: Text(
                'Current scenario "${scn.name}" does not match your current search/filter.',
                style: TextStyle(color: p.muted, fontSize: 12.5),
              ),
            )
          else
            _FeaturedScenarioCard(
              name: scn.name,
              scenarioId: scn.scenarioId,
              datasetId: scn.datasetId,
              phase: snap?.phase ?? 'baseline',
              revision: scn.revision,
              eventCount: scn.events.length,
              incidentSummary: scn.primaryIncidentSummary,
              updatedAt: Formatters.formatIsoShort(scn.latestEventCreatedAt),
              completePct: snap?.metrics.completePct,
              isServerActive: bundle.activeScenarioId == scn.scenarioId,
              phaseColor: _phaseColor(p, snap?.phase ?? 'baseline'),
              onTap: () {
                HapticFeedback.selectionClick();
                Navigator.push(
                  context,
                  softSlideRoute<void>(const SimulationDetailScreen()),
                );
              },
            ),

          if (discovered.isNotEmpty) ...[
            const SizedBox(height: 24),
            SectionHeader(
              eyebrow: 'Scenario directory',
              title: 'All discovered scenarios',
              trailing: '${discovered.length} TOTAL',
            ),
            const SizedBox(height: 10),
            SurfaceCard(
              padding: EdgeInsets.zero,
              child: Column(
                children: [
                  for (var i = 0; i < discovered.length; i++) ...[
                    if (i > 0) Divider(height: 1, color: p.border),
                    _ScenarioListRow(
                      name: discovered[i].name,
                      scenarioId: discovered[i].scenarioId,
                      datasetId: discovered[i].datasetId,
                      phase: discovered[i].phase,
                      revision: discovered[i].revision,
                      eventCount: discovered[i].eventCount,
                      completePct: discovered[i].completePct,
                      isActive: discovered[i].isActive,
                      isSelected: scn?.scenarioId == discovered[i].scenarioId,
                      phaseColor: _phaseColor(p, discovered[i].phase),
                      onTap: () async {
                        HapticFeedback.selectionClick();
                        final item = discovered[i];
                        final isCurrent = scn?.scenarioId == item.scenarioId;
                        if (item.isActive) {
                          await ref.read(settingsProvider.notifier).followActiveScenario();
                        } else {
                          await ref
                              .read(settingsProvider.notifier)
                              .update(scenarioId: item.scenarioId);
                        }
                        if (!context.mounted) return;
                        if (isCurrent) {
                          Navigator.push(
                            context,
                            softSlideRoute<void>(const SimulationDetailScreen()),
                          );
                        }
                      },
                    ),
                  ],
                ],
              ),
            ),
          ],

          const SizedBox(height: 24),
          SectionHeader(
            eyebrow: 'Source data',
            title: 'Available datasets',
            trailing: '${datasets.length} LOADED',
          ),
          const SizedBox(height: 10),
          if (datasets.isEmpty)
            SurfaceCard(
              child: Text('No datasets match your search.', style: TextStyle(color: p.muted)),
            )
          else
            SurfaceCard(
              padding: EdgeInsets.zero,
              child: Column(
                children: [
                  for (var i = 0; i < datasets.length; i++) ...[
                    if (i > 0) Divider(height: 1, color: p.border),
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
                      child: Row(
                        children: [
                          Container(
                            width: 34,
                            height: 34,
                            decoration: BoxDecoration(
                              color: p.sage,
                              borderRadius: BorderRadius.circular(8),
                              border: Border.all(color: p.border),
                            ),
                            child: Icon(Icons.public_rounded, color: p.accent, size: 17),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  datasets[i].name,
                                  style: TextStyle(
                                    color: p.text,
                                    fontWeight: FontWeight.w800,
                                    fontSize: 13.5,
                                  ),
                                ),
                                Text(
                                  datasets[i].datasetId,
                                  style: AppTheme.mono(context, size: 10.5),
                                ),
                              ],
                            ),
                          ),
                          StatusPill(
                            label: datasets[i].isSynthetic ? 'SYNTHETIC' : 'MAPPED',
                            color: datasets[i].isSynthetic ? p.warn : p.ok,
                          ),
                        ],
                      ),
                    ),
                  ],
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class _PhaseTab extends StatelessWidget {
  const _PhaseTab({
    required this.label,
    required this.selected,
    required this.dotColor,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final Color dotColor;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final selectedFg = context.isDark ? AppColors.nightCanvas : AppColors.paper;
    return Material(
      color: selected ? p.accent : p.surface,
      borderRadius: BorderRadius.circular(10),
      child: InkWell(
        onTap: () {
          HapticFeedback.selectionClick();
          onTap();
        },
        borderRadius: BorderRadius.circular(10),
        child: Container(
          constraints: const BoxConstraints(minHeight: 40),
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: selected ? p.accent : p.border),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 6.5,
                height: 6.5,
                decoration: BoxDecoration(
                  color: selected ? selectedFg : dotColor,
                  shape: BoxShape.circle,
                ),
              ),
              const SizedBox(width: 6),
              Text(
                label,
                style: TextStyle(
                  color: selected ? selectedFg : p.text,
                  fontSize: 12,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _FeaturedScenarioCard extends StatelessWidget {
  const _FeaturedScenarioCard({
    required this.name,
    required this.scenarioId,
    required this.datasetId,
    required this.phase,
    required this.revision,
    required this.eventCount,
    required this.incidentSummary,
    required this.updatedAt,
    required this.completePct,
    required this.isServerActive,
    required this.phaseColor,
    required this.onTap,
  });

  final String name;
  final String scenarioId;
  final String datasetId;
  final String phase;
  final int revision;
  final int eventCount;
  final String incidentSummary;
  final String updatedAt;
  final double? completePct;
  final bool isServerActive;
  final Color phaseColor;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Material(
      color: p.surface,
      borderRadius: BorderRadius.circular(14),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Container(
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: p.border),
          ),
          child: IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Container(width: 5, color: phaseColor),
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            StatusPill(label: phase.toUpperCase(), color: phaseColor),
                            const SizedBox(width: 6),
                            if (isServerActive) StatusPill(label: 'ACTIVE', color: p.ok),
                            const Spacer(),
                            Text(
                              'REV $revision',
                              style: AppTheme.mono(context, size: 10, color: p.muted),
                            ),
                          ],
                        ),
                        const SizedBox(height: 12),
                        Text(name, style: AppTheme.display(context, size: 23)),
                        const SizedBox(height: 3),
                        Text(
                          '$scenarioId  ·  $datasetId',
                          style: AppTheme.mono(context, size: 10.5),
                        ),
                        const SizedBox(height: 14),
                        Row(
                          children: [
                            _StatChip(label: 'SERVED', value: Formatters.formatPercent(completePct)),
                            const SizedBox(width: 14),
                            _StatChip(label: 'EVENTS', value: '$eventCount'),
                            const SizedBox(width: 14),
                            Expanded(
                              child: _StatChip(label: 'TYPE', value: incidentSummary),
                            ),
                          ],
                        ),
                        const SizedBox(height: 12),
                        Container(
                          padding: const EdgeInsets.only(top: 10),
                          decoration: BoxDecoration(
                            border: Border(top: BorderSide(color: p.border)),
                          ),
                          child: Row(
                            children: [
                              Text(
                                'UPDATED $updatedAt',
                                style: AppTheme.mono(context, size: 9.5),
                              ),
                              const Spacer(),
                              Text(
                                'Inspect details',
                                style: TextStyle(
                                  color: p.accent,
                                  fontSize: 12,
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                              const SizedBox(width: 4),
                              Icon(Icons.arrow_forward_rounded, size: 14, color: p.accent),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _StatChip extends StatelessWidget {
  const _StatChip({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: AppTheme.eyebrow(context).copyWith(fontSize: 8.5)),
        const SizedBox(height: 1),
        Text(
          value,
          style: TextStyle(color: p.text, fontSize: 13.5, fontWeight: FontWeight.w800),
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
      ],
    );
  }
}

class _ScenarioListRow extends StatelessWidget {
  const _ScenarioListRow({
    required this.name,
    required this.scenarioId,
    required this.datasetId,
    required this.phase,
    required this.revision,
    required this.eventCount,
    required this.completePct,
    required this.isActive,
    required this.isSelected,
    required this.phaseColor,
    required this.onTap,
  });

  final String name;
  final String scenarioId;
  final String datasetId;
  final String phase;
  final int revision;
  final int eventCount;
  final double? completePct;
  final bool isActive;
  final bool isSelected;
  final Color phaseColor;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return InkWell(
      onTap: onTap,
      child: Container(
        color: isSelected ? p.sage.withValues(alpha: 0.7) : Colors.transparent,
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
        child: Row(
          children: [
            Container(
              width: 4,
              height: 40,
              decoration: BoxDecoration(
                color: phaseColor,
                borderRadius: BorderRadius.circular(3),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Flexible(
                        child: Text(
                          name,
                          style: TextStyle(
                            color: p.text,
                            fontSize: 13.5,
                            fontWeight: FontWeight.w800,
                          ),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      if (isActive) ...[
                        const SizedBox(width: 6),
                        StatusPill(label: 'LIVE', color: p.ok),
                      ],
                    ],
                  ),
                  const SizedBox(height: 3),
                  Text(
                    '$scenarioId · REV $revision · $eventCount EVT',
                    style: AppTheme.mono(context, size: 10),
                  ),
                ],
              ),
            ),
            Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Text(
                  Formatters.formatPercent(completePct),
                  style: AppTheme.display(context, size: 18, color: p.text),
                ),
                Text(
                  isSelected ? 'OPEN' : 'VIEW',
                  style: TextStyle(
                    color: p.accent,
                    fontSize: 9.5,
                    fontWeight: FontWeight.w800,
                    letterSpacing: 0.6,
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
