import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/config/app_config.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/common_widgets.dart';
import '../../providers/app_providers.dart';

class ProfileSettingsScreen extends ConsumerStatefulWidget {
  const ProfileSettingsScreen({super.key});

  @override
  ConsumerState<ProfileSettingsScreen> createState() =>
      _ProfileSettingsScreenState();
}

class _ProfileSettingsScreenState extends ConsumerState<ProfileSettingsScreen> {
  late final TextEditingController _nameCtrl;
  late String _neighborhood;
  late String _role;
  bool _saving = false;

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
    _nameCtrl = TextEditingController(text: s.displayName);
    _neighborhood = s.neighborhood;
    _role = s.role;
  }

  @override
  void dispose() {
    _nameCtrl.dispose();
    super.dispose();
  }

  Future<void> _saveProfile() async {
    setState(() => _saving = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref.read(settingsProvider.notifier).update(
            displayName: _nameCtrl.text.trim(),
            neighborhood: _neighborhood,
            role: _role,
            profileCompleted: true,
          );
      if (!mounted) return;
      messenger.showSnackBar(
        const SnackBar(content: Text('Profile saved.')),
      );
    } finally {
      if (mounted) setState(() => _saving = false);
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
                const SizedBox(height: 16),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: _saving ? null : _saveProfile,
                    icon: _saving
                        ? const SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: Colors.white,
                            ),
                          )
                        : const Icon(Icons.check_circle_outline_rounded, size: 18),
                    label: Text(_saving ? 'Saving…' : 'Save profile'),
                  ),
                ),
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
