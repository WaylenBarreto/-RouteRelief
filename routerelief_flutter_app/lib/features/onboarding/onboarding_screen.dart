import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../providers/app_providers.dart';

class _OnboardingSlide {
  const _OnboardingSlide({
    required this.title,
    required this.subtitle,
    required this.icon,
    required this.accent,
    required this.secondaryIcon,
    required this.chipLabel,
  });

  final String title;
  final String subtitle;
  final IconData icon;
  final Color accent;
  final IconData secondaryIcon;
  final String chipLabel;
}

class OnboardingScreen extends ConsumerStatefulWidget {
  const OnboardingScreen({super.key, this.onGetStarted});

  final VoidCallback? onGetStarted;

  @override
  ConsumerState<OnboardingScreen> createState() => _OnboardingScreenState();
}

class _OnboardingScreenState extends ConsumerState<OnboardingScreen>
    with SingleTickerProviderStateMixin {
  final PageController _pageController = PageController();
  late final AnimationController _pulseCtrl;
  late final TextEditingController _nameCtrl;

  int _page = 0;
  String _selectedNeighborhood = '';
  String _selectedRole = 'Resident';
  String? _nameError;

  static const int _profilePageIndex = 3;

  static const _slides = [
    _OnboardingSlide(
      title: 'Navigate disruptions\nwith clarity',
      subtitle:
          'See live road closures, flood zones, and interactive 2D & 3D city views for Panjim.',
      icon: Icons.map_rounded,
      accent: Color(0xFF4E7A3A),
      secondaryIcon: Icons.view_in_ar_rounded,
      chipLabel: 'Live City Map',
    ),
    _OnboardingSlide(
      title: 'Alerts that keep\nyou ahead',
      subtitle:
          'Track scenario incidents, affected bridges, and recovery updates the moment they happen.',
      icon: Icons.notifications_active_rounded,
      accent: Color(0xFFF59E0B),
      secondaryIcon: Icons.route_rounded,
      chipLabel: 'Instant Updates',
    ),
    _OnboardingSlide(
      title: 'Connected with\nyour community',
      subtitle:
          'Share real-time observations and stay coordinated in the local group chat room.',
      icon: Icons.forum_rounded,
      accent: Color(0xFF0E9F9A),
      secondaryIcon: Icons.groups_rounded,
      chipLabel: 'Group Chat',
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
    _pulseCtrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 2400),
    )..repeat();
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
    _pulseCtrl.dispose();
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
    final isDark = context.isDark;
    final isProfileStep = _page == _profilePageIndex;
    final totalSteps = _slides.length + 1;
    final activeAccent = isProfileStep
        ? const Color(0xFF4E7A3A)
        : _slides[_page].accent;

    return Scaffold(
      backgroundColor: isDark ? const Color(0xFF080D14) : const Color(0xFFF8FAF9),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 460),
            child: Column(
              children: [
                // Top bar
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 14, 14, 4),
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
                        const _BrandLogoMark(size: 32),
                      const SizedBox(width: 9),
                      Text(
                        isProfileStep ? 'Set up profile' : 'RouteRelief',
                        style: TextStyle(
                          color: p.text,
                          fontSize: 17,
                          fontWeight: FontWeight.w800,
                          letterSpacing: -0.4,
                        ),
                      ),
                      const Spacer(),
                      if (!isProfileStep)
                        TextButton(
                          onPressed: _skip,
                          style: TextButton.styleFrom(
                            foregroundColor: p.muted,
                            textStyle: const TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                          child: const Text('Skip'),
                        )
                      else
                        const SizedBox(width: 48, height: 36),
                    ],
                  ),
                ),

                // Swipeable slides + profile setup step
                Expanded(
                  child: PageView.builder(
                    controller: _pageController,
                    itemCount: totalSteps,
                    onPageChanged: (i) => setState(() => _page = i),
                    itemBuilder: (context, index) {
                      if (index == _profilePageIndex) {
                        return _buildProfileSetupStep(p, isDark);
                      }
                      return _SlideView(
                        slide: _slides[index],
                        pulse: _pulseCtrl,
                        isDark: isDark,
                      );
                    },
                  ),
                ),

                // Bottom thumb-zone controls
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
                              duration: const Duration(milliseconds: 240),
                              curve: Curves.easeOutCubic,
                              margin: const EdgeInsets.symmetric(horizontal: 4),
                              height: 7,
                              width: i == _page ? 24 : 7,
                              decoration: BoxDecoration(
                                color: i == _page
                                    ? activeAccent
                                    : p.border.withValues(alpha: isDark ? 0.9 : 1),
                                borderRadius: BorderRadius.circular(10),
                              ),
                            ),
                        ],
                      ),
                      const SizedBox(height: 18),
                      SizedBox(
                        width: double.infinity,
                        height: 54,
                        child: AnimatedContainer(
                          duration: const Duration(milliseconds: 260),
                          decoration: BoxDecoration(
                            borderRadius: BorderRadius.circular(16),
                            color: activeAccent,
                            boxShadow: [
                              BoxShadow(
                                color: activeAccent
                                    .withValues(alpha: isDark ? 0.35 : 0.26),
                                blurRadius: 18,
                                offset: const Offset(0, 7),
                              ),
                            ],
                          ),
                          child: Material(
                            color: Colors.transparent,
                            child: InkWell(
                              borderRadius: BorderRadius.circular(16),
                              onTap: _onNext,
                              child: Center(
                                child: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Text(
                                      isProfileStep
                                          ? 'Get started'
                                          : 'Continue',
                                      style: const TextStyle(
                                        color: Colors.white,
                                        fontSize: 16,
                                        fontWeight: FontWeight.w700,
                                        letterSpacing: -0.2,
                                      ),
                                    ),
                                    const SizedBox(width: 8),
                                    Icon(
                                      isProfileStep
                                          ? Icons.arrow_forward_rounded
                                          : Icons.chevron_right_rounded,
                                      color: Colors.white,
                                      size: 20,
                                    ),
                                  ],
                                ),
                              ),
                            ),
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

  Widget _buildProfileSetupStep(AppPalette p, bool isDark) {
    final initials = _previewInitials(_nameCtrl.text);

    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(24, 12, 24, 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Center(
            child: Column(
              children: [
                AnimatedContainer(
                  duration: const Duration(milliseconds: 220),
                  width: 78,
                  height: 78,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: const Color(0xFF4E7A3A).withValues(alpha: 0.16),
                    border: Border.all(
                      color: const Color(0xFF4E7A3A).withValues(alpha: 0.45),
                      width: 2,
                    ),
                  ),
                  child: Center(
                    child: initials.isEmpty
                        ? const Icon(
                            Icons.person_outline_rounded,
                            size: 36,
                            color: Color(0xFF4E7A3A),
                          )
                        : Text(
                            initials,
                            style: TextStyle(
                              color: isDark
                                  ? const Color(0xFF9DE892)
                                  : const Color(0xFF3E6A2C),
                              fontSize: 26,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                  ),
                ),
                const SizedBox(height: 14),
                Text(
                  'Create your profile',
                  style: TextStyle(
                    color: p.text,
                    fontSize: 23,
                    fontWeight: FontWeight.w800,
                    letterSpacing: -0.6,
                  ),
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
          Text(
            'Your name *',
            style: TextStyle(
              color: p.text,
              fontSize: 12.5,
              fontWeight: FontWeight.w700,
            ),
          ),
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
          Text(
            'Area / Neighborhood (optional)',
            style: TextStyle(
              color: p.text,
              fontSize: 12.5,
              fontWeight: FontWeight.w700,
            ),
          ),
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
            onChanged: (val) =>
                setState(() => _selectedNeighborhood = val ?? ''),
          ),
          const SizedBox(height: 16),
          Text(
            'Role (optional)',
            style: TextStyle(
              color: p.text,
              fontSize: 12.5,
              fontWeight: FontWeight.w700,
            ),
          ),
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
  const _SlideView({
    required this.slide,
    required this.pulse,
    required this.isDark,
  });

  final _OnboardingSlide slide;
  final Animation<double> pulse;
  final bool isDark;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;

    return LayoutBuilder(
      builder: (context, constraints) {
        final compact = constraints.maxHeight < 470;
        final visualSize = compact ? 186.0 : 236.0;
        final circleSize = compact ? 84.0 : 104.0;
        final iconSize = compact ? 38.0 : 46.0;

        return SingleChildScrollView(
          padding: const EdgeInsets.symmetric(horizontal: 28),
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: constraints.maxHeight),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                SizedBox(
                  width: visualSize,
                  height: visualSize,
                  child: AnimatedBuilder(
                    animation: pulse,
                    builder: (context, _) => CustomPaint(
                      painter: _RadarRingPainter(
                        progress: pulse.value,
                        color: slide.accent,
                        isDark: isDark,
                      ),
                      child: Stack(
                        alignment: Alignment.center,
                        children: [
                          Container(
                            width: circleSize,
                            height: circleSize,
                            decoration: BoxDecoration(
                              shape: BoxShape.circle,
                              gradient: LinearGradient(
                                begin: Alignment.topLeft,
                                end: Alignment.bottomRight,
                                colors: [
                                  slide.accent,
                                  Color.lerp(slide.accent, Colors.black, 0.18)!,
                                ],
                              ),
                              boxShadow: [
                                BoxShadow(
                                  color: slide.accent.withValues(alpha: 0.36),
                                  blurRadius: 28,
                                  offset: const Offset(0, 12),
                                ),
                              ],
                            ),
                            child: Icon(
                              slide.icon,
                              size: iconSize,
                              color: Colors.white,
                            ),
                          ),
                          Positioned(
                            bottom: compact ? 10 : 20,
                            child: Container(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 12,
                                vertical: 6,
                              ),
                              decoration: BoxDecoration(
                                color: isDark
                                    ? const Color(0xFF141E2B)
                                    : Colors.white,
                                borderRadius: BorderRadius.circular(30),
                                border: Border.all(
                                  color: slide.accent.withValues(alpha: 0.35),
                                ),
                                boxShadow: [
                                  BoxShadow(
                                    color: Colors.black
                                        .withValues(alpha: isDark ? 0.35 : 0.08),
                                    blurRadius: 12,
                                    offset: const Offset(0, 4),
                                  ),
                                ],
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Icon(
                                    slide.secondaryIcon,
                                    size: 14,
                                    color: slide.accent,
                                  ),
                                  const SizedBox(width: 5),
                                  Text(
                                    slide.chipLabel,
                                    style: TextStyle(
                                      color: p.text,
                                      fontSize: 11.5,
                                      fontWeight: FontWeight.w700,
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
                SizedBox(height: compact ? 20 : 34),
                Text(
                  slide.title,
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    color: p.text,
                    fontSize: compact ? 24 : 28,
                    fontWeight: FontWeight.w800,
                    height: 1.18,
                    letterSpacing: -0.7,
                  ),
                ),
                const SizedBox(height: 12),
                Text(
                  slide.subtitle,
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    color: p.muted,
                    fontSize: compact ? 14 : 15,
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

class _RadarRingPainter extends CustomPainter {
  _RadarRingPainter({
    required this.progress,
    required this.color,
    required this.isDark,
  });

  final double progress;
  final Color color;
  final bool isDark;

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);

    for (final r in [76.0, 102.0]) {
      canvas.drawCircle(
        center,
        r,
        Paint()
          ..color = color.withValues(alpha: isDark ? 0.14 : 0.11)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1.2,
      );
    }

    canvas.drawCircle(
      center,
      108,
      Paint()
        ..shader = RadialGradient(
          colors: [
            color.withValues(alpha: isDark ? 0.18 : 0.12),
            Colors.transparent,
          ],
        ).createShader(Rect.fromCircle(center: center, radius: 108)),
    );

    final pulseR = 56 + (progress * 62);
    final pulseAlpha = (1.0 - progress) * (isDark ? 0.35 : 0.28);
    canvas.drawCircle(
      center,
      pulseR,
      Paint()
        ..color = color.withValues(alpha: pulseAlpha)
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2.0,
    );
  }

  @override
  bool shouldRepaint(covariant _RadarRingPainter oldDelegate) =>
      oldDelegate.progress != progress ||
      oldDelegate.color != color ||
      oldDelegate.isDark != isDark;
}

/// Exact RouteRelief logo mark matching `dashboard/index.html`.
class _BrandLogoMark extends StatelessWidget {
  const _BrandLogoMark({required this.size});

  final double size;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      decoration: const BoxDecoration(
        shape: BoxShape.circle,
        color: Color(0xFF4E7A3A),
      ),
      child: CustomPaint(painter: _LogoArrowPainter()),
    );
  }
}

class _LogoArrowPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final s = size.width / 32.0;
    final paint = Paint()
      ..color = Colors.white
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.5 * s
      ..strokeCap = StrokeCap.square
      ..strokeJoin = StrokeJoin.miter;
    canvas.drawLine(Offset(8.5 * s, 22.5 * s), Offset(22.5 * s, 10.5 * s), paint);
    final corner = Path()
      ..moveTo(11 * s, 10 * s)
      ..lineTo(23 * s, 10 * s)
      ..lineTo(23 * s, 22 * s);
    canvas.drawPath(corner, paint);
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}
