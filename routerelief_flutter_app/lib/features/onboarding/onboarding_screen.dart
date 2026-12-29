import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../core/widgets/common_widgets.dart';
import '../../core/widgets/vehicle_3d_viewer.dart';
import '../../providers/app_providers.dart';

class _OnboardingSlide {
  const _OnboardingSlide({
    required this.eyebrow,
    required this.title,
    required this.subtitle,
    required this.vehicleSpec,
  });

  final String eyebrow;
  final String title;
  final String subtitle;
  final FleetModelSpec vehicleSpec;
}

class OnboardingScreen extends ConsumerStatefulWidget {
  const OnboardingScreen({super.key, this.onGetStarted});

  final VoidCallback? onGetStarted;

  @override
  ConsumerState<OnboardingScreen> createState() => _OnboardingScreenState();
}

class _OnboardingScreenState extends ConsumerState<OnboardingScreen> {
  final PageController _pageController = PageController();
  late final TextEditingController _nameCtrl;

  int _page = 0;
  String _selectedNeighborhood = '';
  String _selectedRole = 'Resident';
  String? _nameError;

  static const int _profilePageIndex = 3;

  static final List<_OnboardingSlide> _slides = [
    _OnboardingSlide(
      eyebrow: 'PANJIM · LIVE 2D & 3D',
      title: 'Navigate city\ndisruptions clearly',
      subtitle:
          'Follow live road closures, flood zones, and interactive 3D views powered directly by RouteRelief.',
      vehicleSpec: fleetModelByKey('firetruck'),
    ),
    _OnboardingSlide(
      eyebrow: 'REAL-TIME ALERTS',
      title: 'Know what changed\nthe moment it hits',
      subtitle:
          'Instant scenario updates on affected bridges, routes, and response dispatch — clearly labelled.',
      vehicleSpec: fleetModelByKey('police'),
    ),
    _OnboardingSlide(
      eyebrow: 'LOCAL COMMUNITY',
      title: 'Move together,\nstay informed',
      subtitle:
          'Coordinate with Panjim residents and commuters in a live group chat backed by shared history.',
      vehicleSpec: fleetModelByKey('van'),
    ),
  ];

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
    final prefs = ref.read(settingsProvider);
    _nameCtrl = TextEditingController(
      text: prefs.profileCompleted && prefs.displayName != 'Community member'
          ? prefs.displayName
          : '',
    );
    _selectedNeighborhood = prefs.neighborhood;
    _selectedRole = prefs.role;
  }

  @override
  void dispose() {
    _pageController.dispose();
    _nameCtrl.dispose();
    super.dispose();
  }

  void _goToProfileSetup() {
    _pageController.animateToPage(
      _profilePageIndex,
      duration: const Duration(milliseconds: 340),
      curve: Curves.easeOutCubic,
    );
  }

  void _skip() {
    final prefs = ref.read(settingsProvider);
    if (prefs.profileCompleted) {
      ref.read(settingsProvider.notifier).update(onboarded: true);
      widget.onGetStarted?.call();
    } else {
      _goToProfileSetup();
    }
  }

  Future<void> _submitProfile() async {
    final name = _nameCtrl.text.trim();
    if (name.isEmpty) {
      setState(() => _nameError = 'Please enter your name to continue');
      return;
    }
    setState(() => _nameError = null);
    await ref.read(settingsProvider.notifier).update(
          displayName: name,
          neighborhood: _selectedNeighborhood,
          role: _selectedRole,
          profileCompleted: true,
          onboarded: true,
        );
    widget.onGetStarted?.call();
  }

  void _onNext() {
    if (_page < _profilePageIndex) {
      _pageController.nextPage(
        duration: const Duration(milliseconds: 340),
        curve: Curves.easeOutCubic,
      );
    } else {
      _submitProfile();
    }
  }

  String _previewInitials(String raw) {
    final parts = raw
        .trim()
        .split(RegExp(r'\s+'))
        .where((s) => s.isNotEmpty)
        .toList();
    if (parts.isEmpty) return '';
    if (parts.length == 1) {
      return parts[0].substring(0, parts[0].length >= 2 ? 2 : 1).toUpperCase();
    }
    return '${parts[0][0]}${parts[1][0]}'.toUpperCase();
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final isProfileStep = _page == _profilePageIndex;
    final totalSteps = _slides.length + 1;

    return Scaffold(
      backgroundColor: p.bg,
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 460),
            child: Column(
              children: [
                // Crisp editorial header
                Padding(
                  padding: const EdgeInsets.fromLTRB(18, 14, 14, 6),
                  child: Row(
                    children: [
                      if (isProfileStep)
                        IconButton(
                          onPressed: () => _pageController.previousPage(
                            duration: const Duration(milliseconds: 300),
                            curve: Curves.easeOutCubic,
                          ),
                          icon: Icon(Icons.arrow_back_rounded, color: p.text),
                          visualDensity: VisualDensity.compact,
                        )
                      else
                        const RouteReliefLogoMark(size: 32),
                      const SizedBox(width: 10),
                      Text(
                        isProfileStep ? 'Profile setup' : 'RouteRelief',
                        style: AppTheme.display(context, size: 20, letterSpacing: -0.2),
                      ),
                      const Spacer(),
                      if (!isProfileStep)
                        TextButton(
                          onPressed: _skip,
                          style: TextButton.styleFrom(
                            foregroundColor: p.muted,
                            textStyle: const TextStyle(
                              fontSize: 13.5,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          child: const Text('Skip'),
                        )
                      else
                        const SizedBox(width: 48, height: 36),
                    ],
                  ),
                ),

                // Swipeable 3D slides + profile setup
                Expanded(
                  child: PageView.builder(
                    controller: _pageController,
                    itemCount: totalSteps,
                    onPageChanged: (i) => setState(() => _page = i),
                    itemBuilder: (context, index) {
                      if (index == _profilePageIndex) {
                        return _buildProfileSetupStep(p);
                      }
                      return _SlideView(slide: _slides[index]);
                    },
                  ),
                ),

                // Bottom action area
                Padding(
                  padding: const EdgeInsets.fromLTRB(24, 8, 24, 24),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          for (var i = 0; i < totalSteps; i++)
                            AnimatedContainer(
                              duration: const Duration(milliseconds: 220),
                              curve: Curves.easeOutCubic,
                              margin: const EdgeInsets.symmetric(horizontal: 4),
                              height: 6,
                              width: i == _page ? 26 : 6,
                              decoration: BoxDecoration(
                                color: i == _page ? p.accent : p.border,
                                borderRadius: BorderRadius.circular(10),
                              ),
                            ),
                        ],
                      ),
                      const SizedBox(height: 18),
                      SizedBox(
                        width: double.infinity,
                        height: 52,
                        child: FilledButton(
                          onPressed: _onNext,
                          style: FilledButton.styleFrom(
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(12),
                            ),
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                isProfileStep ? 'Get started' : 'Continue',
                                style: const TextStyle(
                                  fontSize: 15.5,
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                              const SizedBox(width: 8),
                              Icon(
                                isProfileStep
                                    ? Icons.arrow_forward_rounded
                                    : Icons.chevron_right_rounded,
                                size: 20,
                              ),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildProfileSetupStep(AppPalette p) {
    final initials = _previewInitials(_nameCtrl.text);

    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(24, 10, 24, 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Center(
            child: Column(
              children: [
                AnimatedContainer(
                  duration: const Duration(milliseconds: 200),
                  width: 76,
                  height: 76,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: p.sage,
                    border: Border.all(color: p.accent.withValues(alpha: 0.4), width: 1.5),
                  ),
                  child: Center(
                    child: initials.isEmpty
                        ? Icon(Icons.person_outline_rounded, size: 34, color: p.accent)
                        : Text(
                            initials,
                            style: AppTheme.display(context, size: 28, color: p.accent),
                          ),
                  ),
                ),
                const SizedBox(height: 14),
                Text(
                  'Create your profile',
                  style: AppTheme.display(context, size: 28),
                ),
                const SizedBox(height: 5),
                Text(
                  'Used to identify you in community chat.\nSaved locally — no password needed.',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: p.muted, fontSize: 13, height: 1.45),
                ),
              ],
            ),
          ),
          const SizedBox(height: 22),
          Text('YOUR NAME *', style: AppTheme.eyebrow(context)),
          const SizedBox(height: 6),
          TextField(
            controller: _nameCtrl,
            textCapitalization: TextCapitalization.words,
            onChanged: (_) {
              setState(() {
                if (_nameError != null && _nameCtrl.text.trim().isNotEmpty) {
                  _nameError = null;
                }
              });
            },
            onSubmitted: (_) => _submitProfile(),
            decoration: InputDecoration(
              hintText: 'Enter your display name',
              prefixIcon: const Icon(Icons.badge_outlined, size: 20),
              errorText: _nameError,
            ),
          ),
          const SizedBox(height: 16),
          Text('AREA / NEIGHBORHOOD', style: AppTheme.eyebrow(context)),
          const SizedBox(height: 6),
          DropdownButtonFormField<String>(
            initialValue: _neighborhoods.contains(_selectedNeighborhood)
                ? _selectedNeighborhood
                : null,
            isExpanded: true,
            hint: const Text(
              'Select your area in Panjim',
              overflow: TextOverflow.ellipsis,
            ),
            decoration: const InputDecoration(
              prefixIcon: Icon(Icons.location_on_outlined, size: 20),
            ),
            items: [
              for (final area in _neighborhoods)
                DropdownMenuItem(value: area, child: Text(area)),
            ],
            onChanged: (val) => setState(() => _selectedNeighborhood = val ?? ''),
          ),
          const SizedBox(height: 16),
          Text('ROLE', style: AppTheme.eyebrow(context)),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final role in _roles)
                ChoiceChip(
                  label: Text(role),
                  selected: _selectedRole == role,
                  onSelected: (_) => setState(() => _selectedRole = role),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

class _SlideView extends StatelessWidget {
  const _SlideView({required this.slide});

  final _OnboardingSlide slide;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;

    return LayoutBuilder(
      builder: (context, constraints) {
        final compact = constraints.maxHeight < 470;
        final stageHeight = compact ? 185.0 : 250.0;

        return SingleChildScrollView(
          padding: const EdgeInsets.symmetric(horizontal: 24),
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: constraints.maxHeight),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                // Real 3D RouteRelief vehicle stage
                Container(
                  decoration: BoxDecoration(
                    color: p.surface,
                    borderRadius: BorderRadius.circular(20),
                    border: Border.all(color: p.border),
                  ),
                  padding: const EdgeInsets.all(10),
                  child: Stack(
                    children: [
                      VehicleModel3D(
                        spec: slide.vehicleSpec,
                        height: stageHeight,
                      ),
                      Positioned(
                        top: 10,
                        left: 10,
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                          decoration: BoxDecoration(
                            color: p.surface.withValues(alpha: 0.92),
                            borderRadius: BorderRadius.circular(5),
                            border: Border.all(color: p.border),
                          ),
                          child: Text(
                            slide.vehicleSpec.label.toUpperCase(),
                            style: AppTheme.eyebrow(context, color: p.accent)
                                .copyWith(fontSize: 9),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                SizedBox(height: compact ? 20 : 30),
                Text(slide.eyebrow, style: AppTheme.eyebrow(context, color: p.accent)),
                const SizedBox(height: 8),
                Text(
                  slide.title,
                  textAlign: TextAlign.center,
                  style: AppTheme.display(
                    context,
                    size: compact ? 27 : 33,
                    height: 1.08,
                    letterSpacing: -0.6,
                  ),
                ),
                const SizedBox(height: 12),
                Text(
                  slide.subtitle,
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    color: p.muted,
                    fontSize: compact ? 13.5 : 14.5,
                    height: 1.5,
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }
}
