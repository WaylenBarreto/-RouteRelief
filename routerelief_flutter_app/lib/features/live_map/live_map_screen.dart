import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:latlong2/latlong.dart';

import '../../core/config/app_config.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/common_widgets.dart';
import '../../data/models/geojson_model.dart';
import '../../providers/app_providers.dart';
import '../sim_3d/sim_3d_screen.dart';

class LiveMapScreen extends ConsumerStatefulWidget {
  const LiveMapScreen({super.key, required this.onOpenSettings});

  final VoidCallback onOpenSettings;

  @override
  ConsumerState<LiveMapScreen> createState() => _LiveMapScreenState();
}

class _LiveMapScreenState extends ConsumerState<LiveMapScreen> {
  bool _showRoads = true;
  bool _showClosures = true;
  bool _showStops = true;
  bool _showFacilities = true;
  bool _showRoutes = true;
  GeoJsonFeature? _selected;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final sync = ref.watch(liveSyncProvider);
    final bundle = sync.bundle;

    if (sync.isLoading && bundle == null) {
      return const Padding(
        padding: EdgeInsets.all(20),
        child: Column(
          children: [
            SkeletonCard(height: 44),
            SizedBox(height: 12),
            Expanded(child: SkeletonCard(height: 420)),
          ],
        ),
      );
    }

    if (bundle == null) {
      return ListView(
        padding: const EdgeInsets.all(20),
        children: [
          OfflineBanner(
            error: sync.error ?? 'Unable to load backend map data.',
            onRetry: () => ref.read(liveSyncProvider.notifier).refresh(initial: true),
            onSettings: widget.onOpenSettings,
          ),
        ],
      );
    }

    final closedCount = bundle.features.features
        .where((f) => f.geometryType == GeoGeometryType.lineString && f.isClosed)
        .length;
    final floodCount = bundle.features.features
        .where((f) => f.featureKind == 'flood')
        .length;
    final routeCount = bundle.features.features
        .where((f) => f.featureKind == 'shuttle' || f.featureKind == 'response_route')
        .length;

    return Column(
      children: [
        if (sync.isStale)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
            child: OfflineBanner(
              error: sync.error ?? 'Connection lost.',
              isStale: true,
              onRetry: () => ref.read(liveSyncProvider.notifier).refresh(),
            ),
          ),
        // Layer filter strip
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
          child: Row(
            children: [
              _LayerChip(
                label: 'Roads',
                active: _showRoads,
                color: p.accent,
                onTap: () => setState(() => _showRoads = !_showRoads),
              ),
              const SizedBox(width: 8),
              _LayerChip(
                label: 'Closures ($closedCount)',
                active: _showClosures,
                color: p.critical,
                onTap: () => setState(() => _showClosures = !_showClosures),
              ),
              const SizedBox(width: 8),
              _LayerChip(
                label: 'Routes ($routeCount)',
                active: _showRoutes,
                color: p.ok,
                onTap: () => setState(() => _showRoutes = !_showRoutes),
              ),
              const SizedBox(width: 8),
              _LayerChip(
                label: 'Facilities',
                active: _showFacilities,
                color: p.info,
                onTap: () => setState(() => _showFacilities = !_showFacilities),
              ),
              const SizedBox(width: 8),
              _LayerChip(
                label: 'Stops',
                active: _showStops,
                color: p.warn,
                onTap: () => setState(() => _showStops = !_showStops),
              ),
              const SizedBox(width: 8),
              ActionChip(
                avatar: Icon(Icons.view_in_ar_rounded, size: 15, color: p.accent),
                label: const Text('3D View'),
                onPressed: () {
                  HapticFeedback.selectionClick();
                  Navigator.push(
                    context,
                    softSlideRoute<void>(
                      Sim3DViewerScreen(
                        scenarioId: bundle.scenario?.scenarioId,
                        scenarioName: bundle.scenario?.name,
                      ),
                    ),
                  );
                },
              ),
            ],
          ),
        ),
        // Interactive Map
        Expanded(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
            child: ClipRRect(
              borderRadius: BorderRadius.circular(18),
              child: Stack(
                children: [
                  RouteReliefMapView(
                    features: bundle.features,
                    centerLat: bundle.manifest.centerLat,
                    centerLon: bundle.manifest.centerLon,
                    interactive: true,
                    initialZoom: 13.5,
                    showRoads: _showRoads,
                    showClosures: _showClosures,
                    showStops: _showStops,
                    showFacilities: _showFacilities,
                    showRoutes: _showRoutes,
                    selectedFeatureId: _selected?.id,
                    onSelectFeature: (feat) {
                      HapticFeedback.selectionClick();
                      setState(() => _selected = feat);
                    },
                  ),
                  // Top-left status badge (solid opaque surface — clean map legibility)
                  Positioned(
                    top: 12,
                    left: 12,
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                      decoration: BoxDecoration(
                        color: p.surface,
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(color: p.border),
                        boxShadow: [
                          BoxShadow(
                            color: Colors.black.withValues(alpha: 0.08),
                            blurRadius: 10,
                            offset: const Offset(0, 3),
                          ),
                        ],
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(Icons.layers_rounded, size: 13, color: p.accent),
                          const SizedBox(width: 6),
                          Text(
                            bundle.features.isFromSnapshot
                                ? '${bundle.manifest.name.toUpperCase()} · REV ${bundle.features.revision ?? 0} (${(bundle.features.phase ?? 'snapshot').toUpperCase()})'
                                : '${bundle.manifest.name.toUpperCase()} · BASE GEOJSON',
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
                  // Legend badge
                  Positioned(
                    top: 12,
                    right: 12,
                    child: _LegendCard(floodCount: floodCount),
                  ),
                  // Selected feature bottom panel
                  if (_selected != null)
                    Positioned(
                      left: 12,
                      right: 12,
                      bottom: 12,
                      child: _FeatureInspectorSheet(
                        feature: _selected!,
                        scenarioName: bundle.scenario?.name,
                        onClose: () => setState(() => _selected = null),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
          child: Row(
            children: [
              Icon(Icons.touch_app_outlined, size: 14, color: p.muted),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  'Tap markers or road segments to inspect status · Simulated snapshot GeoJSON',
                  style: TextStyle(color: p.muted, fontSize: 11),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _LayerChip extends StatelessWidget {
  const _LayerChip({
    required this.label,
    required this.active,
    required this.color,
    required this.onTap,
  });

  final String label;
  final bool active;
  final Color color;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return InkWell(
      onTap: () {
        HapticFeedback.selectionClick();
        onTap();
      },
      borderRadius: BorderRadius.circular(24),
      child: Container(
        constraints: const BoxConstraints(minHeight: 40),
        padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 9),
        decoration: BoxDecoration(
          color: active ? color.withValues(alpha: 0.16) : p.surface,
          borderRadius: BorderRadius.circular(24),
          border: Border.all(color: active ? color.withValues(alpha: 0.55) : p.border),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 7,
              height: 7,
              decoration: BoxDecoration(
                color: active ? color : p.muted.withValues(alpha: 0.4),
                shape: BoxShape.circle,
              ),
            ),
            const SizedBox(width: 6),
            Text(
              label,
              style: TextStyle(
                color: active ? p.text : p.muted,
                fontSize: 11.5,
                fontWeight: FontWeight.w600,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _LegendCard extends StatelessWidget {
  const _LegendCard({required this.floodCount});

  final int floodCount;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Container(
      padding: const EdgeInsets.all(9),
      decoration: BoxDecoration(
        color: p.surface.withValues(alpha: 0.92),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: p.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          _LegendItem(color: p.accent, label: 'Open road'),
          _LegendItem(color: p.critical, label: 'Closed'),
          _LegendItem(color: p.ok, label: 'Shuttle'),
          _LegendItem(color: p.info, label: 'Facility / Resp.'),
          _LegendItem(color: p.warn, label: 'Stop'),
          if (floodCount > 0)
            _LegendItem(color: Colors.lightBlueAccent, label: 'Flood ($floodCount)'),
        ],
      ),
    );
  }
}

class _LegendItem extends StatelessWidget {
  const _LegendItem({required this.color, required this.label});

  final Color color;
  final String label;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 1.5),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 8,
            height: 8,
            decoration: BoxDecoration(color: color, shape: BoxShape.circle),
          ),
          const SizedBox(width: 5),
          Text(label, style: TextStyle(color: p.text, fontSize: 9.5, fontWeight: FontWeight.w600)),
        ],
      ),
    );
  }
}

class _FeatureInspectorSheet extends StatelessWidget {
  const _FeatureInspectorSheet({
    required this.feature,
    required this.onClose,
    this.scenarioName,
  });

  final GeoJsonFeature feature;
  final String? scenarioName;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final statusColor = feature.isClosed
        ? p.critical
        : feature.status == 'open_underpass'
            ? p.warn
            : feature.featureKind == 'flood'
                ? Colors.lightBlueAccent
                : feature.featureKind == 'response_route' || feature.featureKind == 'shuttle'
                    ? p.ok
                    : p.accent;

    final props = feature.properties;
    final lengthM = props['length_m'];
    final serviceType = props['service_type'];
    final etaSim = props['eta_sim_s'];
    final busAllowed = props['bus_allowed'];
    final walkAllowed = props['walk_allowed'];

    return SurfaceCard(
      padding: const EdgeInsets.all(14),
      backgroundColor: p.surface.withValues(alpha: 0.96),
      borderColor: statusColor.withValues(alpha: 0.5),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Row(
            children: [
              StatusPill(
                label: feature.featureKind.toUpperCase().replaceAll('_', ' '),
                color: statusColor,
              ),
              const SizedBox(width: 8),
              StatusPill(
                label: feature.status.toUpperCase().replaceAll('_', ' '),
                color: statusColor,
              ),
              const Spacer(),
              IconButton(
                onPressed: onClose,
                icon: const Icon(Icons.close_rounded, size: 18),
                visualDensity: VisualDensity.compact,
                padding: EdgeInsets.zero,
                constraints: const BoxConstraints(),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Text(
            feature.displayName,
            style: TextStyle(color: p.text, fontWeight: FontWeight.w700, fontSize: 15),
          ),
          const SizedBox(height: 3),
          Text(
            'ID: ${feature.id}${scenarioName != null ? ' · $scenarioName' : ''}',
            style: TextStyle(color: p.muted, fontSize: 11),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 12,
            runSpacing: 4,
            children: [
              if (lengthM != null)
                _MetaTag(icon: Icons.straighten, text: '${lengthM}m'),
              if (serviceType != null)
                _MetaTag(icon: Icons.local_hospital_outlined, text: serviceType.toString()),
              if (etaSim != null)
                _MetaTag(icon: Icons.timer_outlined, text: 'ETA ${etaSim}s (sim)'),
              if (walkAllowed == true)
                const _MetaTag(icon: Icons.directions_walk, text: 'Walkable'),
              if (busAllowed == true)
                const _MetaTag(icon: Icons.directions_bus, text: 'Bus route'),
            ],
          ),
        ],
      ),
    );
  }
}

class _MetaTag extends StatelessWidget {
  const _MetaTag({required this.icon, required this.text});

  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(icon, size: 13, color: p.accent),
        const SizedBox(width: 4),
        Text(text, style: TextStyle(color: p.text, fontSize: 11.5, fontWeight: FontWeight.w500)),
      ],
    );
  }
}

/// Reusable interactive map backed directly by backend GeoJSON.
class RouteReliefMapView extends StatefulWidget {
  const RouteReliefMapView({
    super.key,
    required this.features,
    required this.centerLat,
    required this.centerLon,
    this.interactive = true,
    this.initialZoom = 13.0,
    this.showRoads = true,
    this.showClosures = true,
    this.showStops = true,
    this.showFacilities = true,
    this.showRoutes = true,
    this.selectedFeatureId,
    this.onSelectFeature,
  });

  final GeoJsonCollection features;
  final double centerLat;
  final double centerLon;
  final bool interactive;
  final double initialZoom;
  final bool showRoads;
  final bool showClosures;
  final bool showStops;
  final bool showFacilities;
  final bool showRoutes;
  final String? selectedFeatureId;
  final ValueChanged<GeoJsonFeature>? onSelectFeature;

  @override
  State<RouteReliefMapView> createState() => _RouteReliefMapViewState();
}

class _RouteReliefMapViewState extends State<RouteReliefMapView> {
  final MapController _mapController = MapController();
  final List<({GeoJsonFeature feature, List<LatLng> points})> _hitLines = [];

  void _handleMapTap(TapPosition _, LatLng tapLatLng) {
    if (widget.onSelectFeature == null || _hitLines.isEmpty) return;
    // Find nearest line segment vertex within ~80m for polyline tapping.
    const dist = Distance();
    GeoJsonFeature? closest;
    double bestM = 120.0;
    for (final item in _hitLines) {
      for (final pt in item.points) {
        final d = dist.as(LengthUnit.Meter, tapLatLng, pt);
        if (d < bestM) {
          bestM = d;
          closest = item.feature;
        }
      }
    }
    if (closest != null) {
      widget.onSelectFeature!(closest);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final isDark = context.isDark;
    final polylines = <Polyline>[];
    final polygons = <Polygon>[];
    final markers = <Marker>[];
    _hitLines.clear();

    for (final f in widget.features.features) {
      final kind = f.featureKind;
      final isSelected = widget.selectedFeatureId == f.id;

      if (f.geometryType == GeoGeometryType.polygon && f.polygonRings.isNotEmpty) {
        if (kind == 'flood' && !widget.showClosures) continue;
        polygons.add(
          Polygon(
            points: f.polygonRings.first,
            color: Colors.lightBlueAccent.withValues(alpha: 0.25),
            borderColor: Colors.lightBlueAccent,
            borderStrokeWidth: 2,
          ),
        );
        continue;
      }

      if (f.geometryType == GeoGeometryType.lineString && f.linePoints.length >= 2) {
        final pts = f.linePoints.length > 180
            ? f.linePoints.take(180).toList()
            : f.linePoints;

        if (kind == 'shuttle' || kind == 'response_route') {
          if (!widget.showRoutes) continue;
          final c = kind == 'shuttle' ? p.ok : p.info;
          polylines.add(
            Polyline(
              points: pts,
              color: isSelected ? Colors.white : c,
              strokeWidth: isSelected ? 5.5 : 4.0,
            ),
          );
          _hitLines.add((feature: f, points: pts));
          continue;
        }

        if (f.isClosed) {
          if (!widget.showClosures) continue;
          polylines.add(
            Polyline(
              points: pts,
              color: isSelected ? Colors.white : p.critical,
              strokeWidth: isSelected ? 5.5 : 4.0,
            ),
          );
          _hitLines.add((feature: f, points: pts));
          continue;
        }

        if (!widget.showRoads) continue;
        final isBridge = kind == 'bridge';
        polylines.add(
          Polyline(
            points: pts,
            color: isSelected
                ? Colors.white
                : isBridge
                    ? p.warn.withValues(alpha: 0.85)
                    : p.accent.withValues(alpha: 0.55),
            strokeWidth: isSelected ? 4.5 : (isBridge ? 3.2 : 1.9),
          ),
        );
        if (widget.interactive) {
          _hitLines.add((feature: f, points: pts));
        }
        continue;
      }

      if (f.geometryType == GeoGeometryType.point && f.point != null) {
        if (kind == 'stop' && !widget.showStops) continue;
        if ((kind == 'facility' || kind == 'origin') && !widget.showFacilities) {
          continue;
        }

        Color markerColor = p.accent;
        IconData iconData = Icons.place;
        double size = isSelected ? 34 : 24;

        if (kind == 'facility') {
          markerColor = p.info;
          final st = (f.properties['service_type'] ?? '').toString().toLowerCase();
          iconData = st.contains('health') || st.contains('hospital')
              ? Icons.local_hospital_rounded
              : st.contains('food') || st.contains('market')
                  ? Icons.storefront_rounded
                  : Icons.apartment_rounded;
        } else if (kind == 'stop') {
          markerColor = p.warn;
          iconData = Icons.directions_bus_rounded;
          size = isSelected ? 30 : 20;
        } else if (kind == 'origin') {
          markerColor = p.ok;
          iconData = Icons.home_work_rounded;
        }

        markers.add(
          Marker(
            point: f.point!,
            width: size,
            height: size,
            child: GestureDetector(
              onTap: widget.onSelectFeature != null
                  ? () => widget.onSelectFeature!(f)
                  : null,
              child: Container(
                decoration: BoxDecoration(
                  color: markerColor.withValues(alpha: isSelected ? 1.0 : 0.9),
                  shape: BoxShape.circle,
                  border: Border.all(
                    color: isSelected ? Colors.white : p.bg,
                    width: isSelected ? 2.5 : 1.5,
                  ),
                ),
                child: Icon(
                  iconData,
                  size: size * 0.56,
                  color: Colors.white,
                ),
              ),
            ),
          ),
        );
      }
    }

    final center = LatLng(
      widget.centerLat.isFinite ? widget.centerLat : AppConfig.defaultCenterLat,
      widget.centerLon.isFinite ? widget.centerLon : AppConfig.defaultCenterLon,
    );

    final tileLayer = TileLayer(
      urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      userAgentPackageName: 'com.routerelief.routerelief_flutter_app',
      tileBuilder: (context, tileWidget, tile) => ColorFiltered(
        colorFilter: isDark
            // Warm archival night-map tint (matches dark olive canvas)
            ? const ColorFilter.matrix(<double>[
                -0.76, 0, 0, 0, 212,
                0, -0.74, 0, 0, 210,
                0, 0, -0.72, 0, 198,
                0, 0, 0, 1, 0,
              ])
            // Warm parchment cartographic filter (matches dashboard map)
            : const ColorFilter.matrix(<double>[
                0.88, 0.08, 0.04, 0, 12,
                0.04, 0.90, 0.03, 0, 10,
                0.03, 0.05, 0.78, 0, 6,
                0, 0, 0, 1, 0,
              ]),
        child: tileWidget,
      ),
    );

    return Stack(
      children: [
        FlutterMap(
          mapController: _mapController,
          options: MapOptions(
            initialCenter: center,
            initialZoom: widget.initialZoom,
            interactionOptions: InteractionOptions(
              flags: widget.interactive
                  ? InteractiveFlag.all
                  : InteractiveFlag.none,
            ),
            onTap: widget.interactive ? _handleMapTap : null,
          ),
          children: [
            tileLayer,
            if (polygons.isNotEmpty) PolygonLayer(polygons: polygons),
            if (polylines.isNotEmpty) PolylineLayer(polylines: polylines),
            if (markers.isNotEmpty) MarkerLayer(markers: markers),
            RichAttributionWidget(
              attributions: [
                TextSourceAttribution(
                  'OpenStreetMap contributors',
                ),
              ],
            ),
          ],
        ),
        if (widget.interactive)
          Positioned(
            right: 12,
            bottom: _selectedGap(widget.selectedFeatureId != null),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                _MapControlBtn(
                  icon: Icons.add,
                  onTap: () => _mapController.move(
                    _mapController.camera.center,
                    _mapController.camera.zoom + 0.8,
                  ),
                ),
                const SizedBox(height: 6),
                _MapControlBtn(
                  icon: Icons.remove,
                  onTap: () => _mapController.move(
                    _mapController.camera.center,
                    _mapController.camera.zoom - 0.8,
                  ),
                ),
                const SizedBox(height: 6),
                _MapControlBtn(
                  icon: Icons.my_location_rounded,
                  onTap: () => _mapController.move(center, widget.initialZoom),
                ),
              ],
            ),
          ),
      ],
    );
  }

  double _selectedGap(bool hasSelected) => hasSelected ? 148 : 34;
}

class _MapControlBtn extends StatelessWidget {
  const _MapControlBtn({required this.icon, required this.onTap});

  final IconData icon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Material(
      color: p.surface.withValues(alpha: 0.92),
      borderRadius: BorderRadius.circular(10),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(10),
        child: Container(
          width: 34,
          height: 34,
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: p.border),
          ),
          child: Icon(icon, size: 17, color: p.text),
        ),
      ),
    );
  }
}
