import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/config/app_config.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/common_widgets.dart';
import '../../data/repositories/routerelief_repository.dart';
import '../../providers/app_providers.dart';

class ProfileSettingsScreen extends ConsumerStatefulWidget {
  const ProfileSettingsScreen({super.key});

  @override
  ConsumerState<ProfileSettingsScreen> createState() =>
      _ProfileSettingsScreenState();
}

class _ProfileSettingsScreenState extends ConsumerState<ProfileSettingsScreen> {
  late final TextEditingController _apiCtrl;
  late final TextEditingController _scenarioCtrl;
  late final TextEditingController _nameCtrl;
  late final TextEditingController _wsCtrl;
  late String _neighborhood;
  late String _role;
  late int _pollSec;
  bool _testing = false;
  String? _statusMsg;
  bool _statusOk = false;

  static const List<String> _neighborhoods = [
    'Fontainhas',
    'Patto',
    'Campal',
    'Miramar',
    'St. Inez',
    'Altinho',
    'Panaji Market',
    'Ribandar',
    'Other',
  ];

  static const List<String> _roles = [
    'Resident',
    'Commuter',
    'Volunteer',
    'Student',
    'Local Business',
  ];

  @override
  void initState() {
    super.initState();
    final s = ref.read(settingsProvider);
    _apiCtrl = TextEditingController(text: s.apiBaseUrl);
    _scenarioCtrl = TextEditingController(text: s.scenarioId);
    _nameCtrl = TextEditingController(text: s.displayName);
    _wsCtrl = TextEditingController(text: s.chatWsUrl);
    _neighborhood = s.neighborhood;
    _role = s.role;
    _pollSec = s.pollIntervalSec;
  }

  @override
  void dispose() {
    _apiCtrl.dispose();
    _scenarioCtrl.dispose();
    _nameCtrl.dispose();
    _wsCtrl.dispose();
    super.dispose();
  }

  Future<void> _saveAndTest() async {
    setState(() {
      _testing = true;
      _statusMsg = null;
    });

    final url = AppConfig.normalizeBaseUrl(_apiCtrl.text);
    await ref.read(settingsProvider.notifier).update(
          apiBaseUrl: url,
          scenarioId: _scenarioCtrl.text.trim(),
          displayName: _nameCtrl.text.trim(),
          neighborhood: _neighborhood,
          role: _role,
          profileCompleted: true,
          chatWsUrl: _wsCtrl.text.trim(),
          pollIntervalSec: _pollSec,
        );

    try {
      final repo = RouteReliefRepository(baseUrl: url);
      await repo.testHealth();
      if (!mounted) return;
      setState(() {
        _statusOk = true;
        _statusMsg = 'Connected to $url successfully. Syncing live data…';
      });
      ref.read(liveSyncProvider.notifier).refresh(initial: true);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _statusOk = false;
        _statusMsg = 'Saved, but could not reach backend: $e';
      });
    } finally {
      if (mounted) setState(() => _testing = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final settings = ref.watch(settingsProvider);

    return Scaffold(
      appBar: AppBar(title: const Text('Profile & Settings')),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 36),
        children: [
          // Editorial Member Pass Card
          Container(
            padding: const EdgeInsets.all(18),
            decoration: BoxDecoration(
              color: p.sage,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: p.border),
            ),
            child: Row(
              children: [
                Container(
                  width: 58,
                  height: 58,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: p.surface,
                    border: Border.all(color: p.accent, width: 1.8),
                  ),
                  child: Center(
                    child: settings.displayName == 'Community member'
                        ? Icon(Icons.person_outline_rounded, color: p.accent, size: 28)
                        : Text(
                            settings.initials,
                            style: AppTheme.display(context, size: 22, color: p.accent),
                          ),
                  ),
                ),
                const SizedBox(width: 15),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('PANJIM MEMBER PASS', style: AppTheme.eyebrow(context, color: p.accent)),
                      const SizedBox(height: 2),
                      Text(
                        settings.displayName,
                        style: AppTheme.display(context, size: 22),
                      ),
                      const SizedBox(height: 3),
                      Text(
                        settings.neighborhood.isNotEmpty
                            ? '${settings.role.toUpperCase()} · ${settings.neighborhood.toUpperCase()}'
                            : '${settings.role.toUpperCase()} · PANJIM',
                        style: AppTheme.mono(context, size: 10),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),

          const SizedBox(height: 22),
          const SectionHeader(eyebrow: 'Member details', title: 'Identity'),
          const SizedBox(height: 10),
          SurfaceCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                TextField(
                  controller: _nameCtrl,
                  textCapitalization: TextCapitalization.words,
                  decoration: const InputDecoration(
                    labelText: 'Display name',
                    prefixIcon: Icon(Icons.badge_outlined),
                  ),
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<String>(
                  initialValue: _neighborhoods.contains(_neighborhood)
                      ? _neighborhood
                      : null,
                  isExpanded: true,
                  hint: const Text(
                    'Select your area in Panjim',
                    overflow: TextOverflow.ellipsis,
                  ),
                  decoration: const InputDecoration(
                    labelText: 'Area / Neighborhood',
                    prefixIcon: Icon(Icons.location_on_outlined),
                  ),
                  items: [
                    for (final area in _neighborhoods)
                      DropdownMenuItem(value: area, child: Text(area)),
                  ],
                  onChanged: (v) => setState(() => _neighborhood = v ?? ''),
                ),
                const SizedBox(height: 12),
                Text('ROLE', style: AppTheme.eyebrow(context)),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    for (final r in _roles)
                      ChoiceChip(
                        label: Text(r),
                        selected: _role == r,
                        onSelected: (_) => setState(() => _role = r),
                      ),
                  ],
                ),
              ],
            ),
          ),

          const SizedBox(height: 22),
          const SectionHeader(eyebrow: 'Server & sync', title: 'Connection'),
          const SizedBox(height: 10),
          SurfaceCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  kIsWeb
                      ? 'Chrome/Web: http://127.0.0.1:8000 (use --web-port 4173 for CORS).'
                      : 'Emulator: http://10.0.2.2:8000 · Phone: http://<PC-LAN-IP>:8000',
                  style: TextStyle(color: p.muted, fontSize: 11.5, height: 1.4),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _apiCtrl,
                  keyboardType: TextInputType.url,
                  decoration: const InputDecoration(
                    labelText: 'Backend API Base URL',
                    hintText: 'http://127.0.0.1:8000',
                    prefixIcon: Icon(Icons.dns_outlined),
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _scenarioCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Pinned Scenario ID (optional)',
                    hintText: 'Blank = auto-follow active scenario',
                    prefixIcon: Icon(Icons.layers_outlined),
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _wsCtrl,
                  keyboardType: TextInputType.url,
                  decoration: const InputDecoration(
                    labelText: 'Chat WebSocket override (optional)',
                    hintText: 'Auto-derived (/ws/community)',
                    prefixIcon: Icon(Icons.forum_outlined),
                  ),
                ),
                const SizedBox(height: 14),
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        'Fallback poll interval',
                        style: TextStyle(color: p.text, fontSize: 13, fontWeight: FontWeight.w700),
                      ),
                    ),
                    Text(
                      '${_pollSec}s',
                      style: AppTheme.mono(context, size: 12, color: p.accent),
                    ),
                  ],
                ),
                Slider(
                  value: _pollSec.toDouble(),
                  min: AppConfig.minPollIntervalSec.toDouble(),
                  max: AppConfig.maxPollIntervalSec.toDouble(),
                  divisions: AppConfig.maxPollIntervalSec - AppConfig.minPollIntervalSec,
                  label: '${_pollSec}s',
                  onChanged: (v) => setState(() => _pollSec = v.round()),
                ),
                const SizedBox(height: 6),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: _testing ? null : _saveAndTest,
                    icon: _testing
                        ? SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: context.isDark
                                  ? AppColors.nightCanvas
                                  : AppColors.paper,
                            ),
                          )
                        : const Icon(Icons.check_circle_outline_rounded, size: 18),
                    label: Text(_testing ? 'Testing connection…' : 'Save & test connection'),
                  ),
                ),
                if (_statusMsg != null) ...[
                  const SizedBox(height: 10),
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(11),
                    decoration: BoxDecoration(
                      color: (_statusOk ? p.ok : p.critical).withValues(alpha: 0.08),
                      borderRadius: BorderRadius.circular(9),
                      border: Border.all(
                        color: (_statusOk ? p.ok : p.critical).withValues(alpha: 0.35),
                      ),
                    ),
                    child: Text(_statusMsg!, style: TextStyle(color: p.text, fontSize: 12)),
                  ),
                ],
              ],
            ),
          ),

          const SizedBox(height: 22),
          const SectionHeader(eyebrow: 'Display & alerts', title: 'Preferences'),
          const SizedBox(height: 10),
          SurfaceCard(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text(
                    'Local alert notifications',
                    style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5),
                  ),
                  subtitle: Text(
                    kIsWeb
                        ? 'Disabled automatically on Chrome/Web.'
                        : 'Notify on new simulated scenario events.',
                    style: TextStyle(color: p.muted, fontSize: 11.5),
                  ),
                  value: settings.notificationsEnabled,
                  onChanged: (v) =>
                      ref.read(settingsProvider.notifier).update(notificationsEnabled: v),
                ),
                Divider(height: 1, color: p.border),
                const SizedBox(height: 12),
                Text('APPEARANCE', style: AppTheme.eyebrow(context)),
                const SizedBox(height: 8),
                SizedBox(
                  width: double.infinity,
                  child: SegmentedButton<ThemeMode>(
                    segments: const [
                      ButtonSegment(
                        value: ThemeMode.light,
                        label: Text('Light'),
                        icon: Icon(Icons.light_mode_outlined),
                      ),
                      ButtonSegment(
                        value: ThemeMode.dark,
                        label: Text('Dark'),
                        icon: Icon(Icons.dark_mode_outlined),
                      ),
                      ButtonSegment(
                        value: ThemeMode.system,
                        label: Text('System'),
                        icon: Icon(Icons.settings_suggest_outlined),
                      ),
                    ],
                    selected: {settings.themeMode},
                    onSelectionChanged: (sel) {
                      ref.read(settingsProvider.notifier).update(themeMode: sel.first);
                    },
                  ),
                ),
                const SizedBox(height: 12),
                SizedBox(
                  width: double.infinity,
                  child: OutlinedButton.icon(
                    onPressed: () async {
                      final messenger = ScaffoldMessenger.of(context);
                      await ref.read(settingsProvider.notifier).clearAlertState();
                      if (!mounted) return;
                      messenger.showSnackBar(
                        const SnackBar(
                          content: Text('Cleared local read/dismissed alert state.'),
                        ),
                      );
                    },
                    icon: const Icon(Icons.cleaning_services_outlined, size: 17),
                    label: const Text('Reset read & dismissed alerts'),
                  ),
                ),
                const SizedBox(height: 4),
              ],
            ),
          ),

          const SizedBox(height: 22),
          const SectionHeader(eyebrow: 'Credits & info', title: 'About RouteRelief'),
          const SizedBox(height: 10),
          SurfaceCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const RouteReliefLogoMark(size: 30),
                    const SizedBox(width: 10),
                    Text('RouteRelief Companion', style: AppTheme.display(context, size: 19)),
                  ],
                ),
                const SizedBox(height: 8),
                Text(
                  'Version ${AppConfig.appVersion}  ·  Panjim (OSM)\n'
                  '3D vehicle assets: Kenney Car Kit (CC0) & sdrangel-3d-models.\n'
                  'Scenario data shown is simulated for demonstration.',
                  style: TextStyle(color: p.muted, fontSize: 12, height: 1.5),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
