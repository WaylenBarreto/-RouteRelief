import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../providers/app_providers.dart';
import 'sim_3d_embed_stub.dart'
    if (dart.library.js_interop) 'sim_3d_embed_web.dart'
    if (dart.library.io) 'sim_3d_embed_io.dart';

/// Embedded viewer for the existing Three.js 3D simulation app
/// served by the FastAPI backend at `http://<host>:8000/?scenario_id=...&readonly=1`.
class Sim3DViewerScreen extends ConsumerWidget {
  const Sim3DViewerScreen({super.key, this.scenarioId, this.scenarioName});

  final String? scenarioId;
  final String? scenarioName;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.palette;
    final baseUrl = ref.watch(settingsProvider.select((s) => s.apiBaseUrl));
    final activeId = scenarioId ??
        ref.watch(liveSyncProvider.select((s) => s.bundle?.scenario?.scenarioId));

    final baseUri = Uri.tryParse(baseUrl) ?? Uri.parse('http://127.0.0.1:8000');
    final targetUri = baseUri.replace(
      path: '/',
      queryParameters: {
        if (activeId != null && activeId.isNotEmpty) 'scenario_id': activeId,
        'readonly': '1',
      },
    );

    final portSuffix =
        (targetUri.hasPort && targetUri.port != 80 && targetUri.port != 443)
            ? ':${targetUri.port}'
            : '';

    return Scaffold(
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              scenarioName != null ? '3D · $scenarioName' : '3D City Simulation',
              style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
            Text(
              'Live city view · ${targetUri.host}$portSuffix',
              style: TextStyle(color: p.muted, fontSize: 11, fontWeight: FontWeight.w400),
            ),
          ],
        ),
      ),
      body: buildEmbedded3DView(url: targetUri.toString()),
    );
  }
}
