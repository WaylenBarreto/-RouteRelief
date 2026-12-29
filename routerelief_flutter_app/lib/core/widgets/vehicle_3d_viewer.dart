import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:model_viewer_plus/model_viewer_plus.dart';

import '../theme/app_theme.dart';

class FleetModelSpec {
  const FleetModelSpec({
    required this.key,
    required this.label,
    required this.assetPath,
    required this.role,
    required this.baseStation,
    required this.accent,
    required this.icon,
    this.cameraOrbit = '-36deg 72deg 138%',
    this.fieldOfView = '30deg',
    this.rotationPerSecond = '24deg',
    this.exposure = 1.08,
    this.tag = 'GROUND UNIT',
  });

  final String key;
  final String label;
  final String assetPath;
  final String role;
  final String baseStation;
  final Color accent;
  final IconData icon;
  final String cameraOrbit;
  final String fieldOfView;
  final String rotationPerSecond;
  final double exposure;
  final String tag;
}

/// High-detail aerial response helicopter GLB (featured hero model on Home).
const FleetModelSpec kHeroHelicopterSpec = FleetModelSpec(
  key: 'helicopter',
  label: 'Rescue Chopper',
  assetPath: 'assets/models/helicopter.glb',
  role: 'Aerial survey & rapid medical evacuation',
  baseStation: 'Panjim Command Helipad',
  accent: Color(0xFF4E7A3A),
  icon: Icons.airplanemode_active_rounded,
  cameraOrbit: '-42deg 68deg 128%',
  fieldOfView: '32deg',
  rotationPerSecond: '18deg',
  exposure: 1.12,
  tag: 'AIR UNIT · 3D',
);

const List<FleetModelSpec> kRouteReliefFleetModels = [
  kHeroHelicopterSpec,
  FleetModelSpec(
    key: 'ambulance',
    label: 'Ambulance',
    assetPath: 'assets/models/ambulance.glb',
    role: 'Medical & hospital dispatch',
    baseStation: 'CMM & Rajadhyaksha Hospitals',
    accent: Color(0xFF4F7CA8),
    icon: Icons.medical_services_outlined,
    tag: 'MEDICAL',
  ),
  FleetModelSpec(
    key: 'firetruck',
    label: 'Fire Engine',
    assetPath: 'assets/models/firetruck.glb',
    role: 'Fire, flood & debris rescue',
    baseStation: 'Panaji Fire Station',
    accent: Color(0xFFC65A3B),
    icon: Icons.local_fire_department_outlined,
    tag: 'RESCUE',
  ),
  FleetModelSpec(
    key: 'police',
    label: 'Police Unit',
    assetPath: 'assets/models/police.glb',
    role: 'Corridor control & escort',
    baseStation: 'Patto & Campal Sectors',
    accent: Color(0xFF3E5C76),
    icon: Icons.local_police_outlined,
    tag: 'ESCORT',
  ),
  FleetModelSpec(
    key: 'van',
    label: 'Relief Shuttle',
    assetPath: 'assets/models/van.glb',
    role: 'Recovery transit bridge loop',
    baseStation: 'KTC Hub Interchange',
    accent: Color(0xFF4E7A3A),
    icon: Icons.airport_shuttle_outlined,
    tag: 'SHUTTLE',
  ),
  FleetModelSpec(
    key: 'suv',
    label: 'Survey SUV',
    assetPath: 'assets/models/suv.glb',
    role: 'Field road inspection team',
    baseStation: 'Altinho Ops Depot',
    accent: Color(0xFF6B705C),
    icon: Icons.directions_car_outlined,
    tag: 'SURVEY',
  ),
  FleetModelSpec(
    key: 'taxi',
    label: 'Civic Taxi',
    assetPath: 'assets/models/taxi.glb',
    role: 'Tracked civilian diversion flow',
    baseStation: 'Panaji Market Stand',
    accent: Color(0xFFC48A18),
    icon: Icons.local_taxi_outlined,
    tag: 'TRAFFIC',
  ),
  FleetModelSpec(
    key: 'sedan',
    label: 'City Sedan',
    assetPath: 'assets/models/sedan.glb',
    role: 'Baseline urban corridor load',
    baseStation: 'St. Inez – Campal',
    accent: Color(0xFF5A6570),
    icon: Icons.directions_car_filled_outlined,
    tag: 'TRAFFIC',
  ),
];

/// Looks up a fleet model by its stable key (avoids index-drift bugs).
FleetModelSpec fleetModelByKey(String key) {
  return kRouteReliefFleetModels.firstWhere(
    (m) => m.key == key,
    orElse: () => kRouteReliefFleetModels.first,
  );
}

bool get _supportsLiveModelViewer {
  if (kIsWeb) return true;
  if (defaultTargetPlatform != TargetPlatform.android &&
      defaultTargetPlatform != TargetPlatform.iOS) {
    return false;
  }
  final bindingName = WidgetsBinding.instance.runtimeType.toString();
  return !bindingName.contains('TestWidgetsFlutterBinding');
}

/// Interactive GLB 3D viewer wrapped in RepaintBoundary per Flutter perf guidelines.
class VehicleModel3D extends StatelessWidget {
  const VehicleModel3D({
    super.key,
    required this.spec,
    this.height = 175,
    this.autoRotate = true,
    this.backgroundColor,
    this.interactive = true,
    this.borderRadius = 14,
  });

  final FleetModelSpec spec;
  final double height;
  final bool autoRotate;
  final Color? backgroundColor;
  final bool interactive;
  final double borderRadius;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final isDark = context.isDark;
    final stageDecoration = backgroundColor != null
        ? BoxDecoration(
            color: backgroundColor,
            borderRadius: BorderRadius.circular(borderRadius),
          )
        : BoxDecoration(
            borderRadius: BorderRadius.circular(borderRadius),
            gradient: LinearGradient(
              begin: Alignment.topCenter,
              end: Alignment.bottomCenter,
              colors: isDark
                  ? const [Color(0xFF283024), Color(0xFF1F261C)]
                  : const [Color(0xFFF3F6EE), Color(0xFFE1E8D8)],
            ),
          );

    if (!_supportsLiveModelViewer) {
      return Container(
        height: height,
        width: double.infinity,
        decoration: stageDecoration,
        child: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(spec.icon, size: 42, color: spec.accent),
              const SizedBox(height: 6),
              Text(
                '${spec.label} · 3D GLB',
                style: AppTheme.mono(context, size: 11, color: p.muted),
              ),
            ],
          ),
        ),
      );
    }

    return RepaintBoundary(
      child: Container(
        height: height,
        width: double.infinity,
        decoration: stageDecoration,
        clipBehavior: Clip.antiAlias,
        child: ModelViewer(
          key: ValueKey('${spec.assetPath}-${spec.cameraOrbit}'),
          src: spec.assetPath,
          alt: '${spec.label} 3D model',
          // Transparent canvas lets the live Flutter gradient show through
          // and stay synced immediately on Light/Dark theme switches.
          backgroundColor: Colors.transparent,
          autoRotate: autoRotate,
          autoRotateDelay: 0,
          rotationPerSecond: spec.rotationPerSecond,
          cameraControls: interactive,
          disableZoom: !interactive,
          shadowIntensity: 0.55,
          shadowSoftness: 0.9,
          exposure: spec.exposure,
          cameraOrbit: spec.cameraOrbit,
          fieldOfView: spec.fieldOfView,
        ),
      ),
    );
  }
}

/// Dramatic top-of-Home editorial hero showcasing the detailed rescue helicopter GLB.
class HomeHero3DStage extends StatelessWidget {
  const HomeHero3DStage({
    super.key,
    required this.greeting,
    required this.cityName,
    required this.syncLabel,
    required this.isWsLive,
    required this.scenarioName,
    required this.scenarioPhase,
    required this.revision,
    required this.onOpen3DCity,
    required this.onOpenSimulations,
  });

  final String greeting;
  final String cityName;
  final String syncLabel;
  final bool isWsLive;
  final String? scenarioName;
  final String scenarioPhase;
  final int? revision;
  final VoidCallback onOpen3DCity;
  final VoidCallback onOpenSimulations;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final isDisrupted = scenarioPhase == 'disrupted';

    return Container(
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: p.border),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Top interactive 3D helicopter stage
          Stack(
            children: [
              const VehicleModel3D(
                spec: kHeroHelicopterSpec,
                height: 235,
                borderRadius: 0,
              ),
              // Subtle top-left live status badge (solid opaque surface — no glass blur)
              Positioned(
                top: 12,
                left: 12,
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                  decoration: BoxDecoration(
                    color: p.surface,
                    borderRadius: BorderRadius.circular(6),
                    border: Border.all(color: p.border),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Container(
                        width: 7,
                        height: 7,
                        decoration: BoxDecoration(
                          color: isWsLive ? p.ok : p.warn,
                          shape: BoxShape.circle,
                        ),
                      ),
                      const SizedBox(width: 6),
                      Text(
                        '${cityName.toUpperCase()} · $syncLabel',
                        style: AppTheme.mono(
                          context,
                          size: 9.5,
                          weight: FontWeight.w700,
                          color: p.text,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              // Subtle bottom-left orbit hint
              Positioned(
                bottom: 10,
                left: 12,
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                  decoration: BoxDecoration(
                    color: p.surface.withValues(alpha: 0.94),
                    borderRadius: BorderRadius.circular(5),
                    border: Border.all(color: p.border),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(Icons.threesixty_rounded, size: 13, color: p.accent),
                      const SizedBox(width: 4),
                      Text(
                        'AERIAL UNIT · DRAG TO ORBIT',
                        style: AppTheme.eyebrow(context, color: p.text).copyWith(fontSize: 8.5),
                      ),
                    ],
                  ),
                ),
              ),
              // Bottom-right quick 3D City CTA
              Positioned(
                bottom: 10,
                right: 12,
                child: FilledButton.icon(
                  onPressed: onOpen3DCity,
                  icon: const Icon(Icons.view_in_ar_rounded, size: 16),
                  label: const Text('3D City'),
                  style: FilledButton.styleFrom(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                    minimumSize: const Size(0, 36),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(8),
                    ),
                    textStyle: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800),
                  ),
                ),
              ),
            ],
          ),
          // Editorial typography band below stage
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 14, 16, 16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(greeting, style: AppTheme.display(context, size: 28, letterSpacing: -0.5)),
                const SizedBox(height: 6),
                InkWell(
                  onTap: onOpenSimulations,
                  borderRadius: BorderRadius.circular(8),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 9),
                    decoration: BoxDecoration(
                      color: p.sage,
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(color: p.border),
                    ),
                    child: Row(
                      children: [
                        Icon(
                          isDisrupted ? Icons.warning_amber_rounded : Icons.verified_outlined,
                          size: 16,
                          color: isDisrupted ? p.critical : p.ok,
                        ),
                        const SizedBox(width: 9),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                scenarioName ?? 'No scenario linked',
                                style: TextStyle(
                                  color: p.text,
                                  fontSize: 12.5,
                                  fontWeight: FontWeight.w800,
                                ),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                              ),
                              if (revision != null)
                                Text(
                                  '${scenarioPhase.toUpperCase()} · REV $revision',
                                  style: AppTheme.mono(context, size: 9.5, color: p.muted),
                                ),
                            ],
                          ),
                        ),
                        Icon(Icons.arrow_forward_rounded, size: 16, color: p.accent),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Editorial interactive 3D Response Fleet showcase card.
class Fleet3DShowcase extends StatefulWidget {
  const Fleet3DShowcase({
    super.key,
    this.availableCount,
    this.totalCount,
    this.onOpen3DCity,
  });

  final int? availableCount;
  final int? totalCount;
  final VoidCallback? onOpen3DCity;

  @override
  State<Fleet3DShowcase> createState() => _Fleet3DShowcaseState();
}

class _Fleet3DShowcaseState extends State<Fleet3DShowcase> {
  // Start on Ambulance so it complements the Helicopter hero on Home.
  int _selected = 1;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final spec = kRouteReliefFleetModels[_selected];

    return Container(
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: p.border),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Stack(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(12, 12, 12, 0),
                child: VehicleModel3D(
                  spec: spec,
                  height: 195,
                ),
              ),
              Positioned(
                top: 22,
                left: 22,
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3.5),
                  decoration: BoxDecoration(
                    color: p.surface,
                    borderRadius: BorderRadius.circular(5),
                    border: Border.all(color: p.border),
                  ),
                  child: Text(
                    spec.tag,
                    style: AppTheme.mono(context, size: 9, weight: FontWeight.w700, color: spec.accent),
                  ),
                ),
              ),
              if (widget.totalCount != null && widget.totalCount! > 0)
                Positioned(
                  top: 22,
                  right: 22,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3.5),
                    decoration: BoxDecoration(
                      color: p.accent,
                      borderRadius: BorderRadius.circular(5),
                    ),
                    child: Text(
                      '${widget.availableCount ?? 0}/${widget.totalCount} READY',
                      style: AppTheme.mono(
                        context,
                        size: 9.5,
                        weight: FontWeight.w700,
                        color: context.isDark ? AppColors.nightCanvas : AppColors.paper,
                      ),
                    ),
                  ),
                ),
            ],
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 12, 14, 14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    Expanded(
                      child: Text(
                        spec.label,
                        style: AppTheme.display(context, size: 22),
                      ),
                    ),
                    if (widget.onOpen3DCity != null)
                      OutlinedButton.icon(
                        onPressed: widget.onOpen3DCity,
                        icon: const Icon(Icons.open_in_new_rounded, size: 14),
                        label: const Text('3D City'),
                        style: OutlinedButton.styleFrom(
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                          minimumSize: const Size(0, 40),
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 3),
                Text(
                  '${spec.role} · ${spec.baseStation}',
                  style: TextStyle(color: p.muted, fontSize: 12, height: 1.35),
                ),
                const SizedBox(height: 12),
                SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: Row(
                    children: [
                      for (var i = 0; i < kRouteReliefFleetModels.length; i++)
                        Padding(
                          padding: const EdgeInsets.only(right: 7),
                          child: _FleetChip(
                            spec: kRouteReliefFleetModels[i],
                            selected: i == _selected,
                            onTap: () => setState(() => _selected = i),
                          ),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _FleetChip extends StatelessWidget {
  const _FleetChip({
    required this.spec,
    required this.selected,
    required this.onTap,
  });

  final FleetModelSpec spec;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final selectedFg = context.isDark ? AppColors.nightCanvas : AppColors.paper;
    return Material(
      color: selected ? p.accent : p.surfaceRaised,
      borderRadius: BorderRadius.circular(10),
      child: InkWell(
        onTap: () {
          HapticFeedback.selectionClick();
          onTap();
        },
        borderRadius: BorderRadius.circular(10),
        child: Container(
          constraints: const BoxConstraints(minHeight: 40),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(spec.icon, size: 15, color: selected ? selectedFg : p.text),
              const SizedBox(width: 6),
              Text(
                spec.label,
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
