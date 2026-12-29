import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

/// Authentic RouteRelief editorial civic-cartography palette
/// matching `dashboard/src/styles.css`.
///
/// Intentionally avoids generic dark-navy + glowing-cyan presets.
class AppColors {
  AppColors._();

  // Warm parchment light mode (primary brand experience)
  static const Color cream = Color(0xFFF7F1E4);
  static const Color paper = Color(0xFFFFFDF8);
  static const Color sageTint = Color(0xFFEDF1E7);
  static const Color sand = Color(0xFFEFE8D9);
  static const Color hairlineLight = Color(0xFFE2D9C7);
  static const Color ink = Color(0xFF1E2124);
  static const Color mutedLight = Color(0xFF57564E);

  // Warm asphalt night-map dark mode
  static const Color nightCanvas = Color(0xFF141714);
  static const Color nightSurface = Color(0xFF1C201B);
  static const Color nightRaised = Color(0xFF252A23);
  static const Color hairlineDark = Color(0xFF31372E);
  static const Color ivory = Color(0xFFF2EDE1);
  static const Color mutedDark = Color(0xFFACA99F);

  // Brand & semantic colors (shared across dashboard & mobile)
  static const Color lawnDeep = Color(0xFF4E7A3A);
  static const Color lawn = Color(0xFF8FB86A);
  static const Color roof = Color(0xFFC65A3B); // terracotta alert
  static const Color roofBright = Color(0xFFDF7355);
  static const Color sky = Color(0xFF4F7CA8); // civic blue / water
  static const Color skyBright = Color(0xFF7EA6CC);
  static const Color ochre = Color(0xFF9A6A08); // WCAG AA amber caution on cream/paper
  static const Color gold = Color(0xFFE5B54F);
  static const Color asphalt = Color(0xFF2B2F33);

  // Legacy aliases kept for minimal churn in helper widgets
  static const Color cyan = lawnDeep;
  static const Color blue = sky;
  static const Color green = lawnDeep;
  static const Color orange = ochre;
  static const Color red = roof;
}

class AppPalette extends ThemeExtension<AppPalette> {
  const AppPalette({
    required this.bg,
    required this.surface,
    required this.surfaceRaised,
    required this.sage,
    required this.border,
    required this.text,
    required this.muted,
    required this.accent,
    required this.accentSoft,
    required this.info,
    required this.ok,
    required this.warn,
    required this.critical,
  });

  final Color bg;
  final Color surface;
  final Color surfaceRaised;
  final Color sage;
  final Color border;
  final Color text;
  final Color muted;
  final Color accent;
  final Color accentSoft;
  final Color info;
  final Color ok;
  final Color warn;
  final Color critical;

  static const AppPalette light = AppPalette(
    bg: AppColors.cream,
    surface: AppColors.paper,
    surfaceRaised: AppColors.sand,
    sage: AppColors.sageTint,
    border: AppColors.hairlineLight,
    text: AppColors.ink,
    muted: AppColors.mutedLight,
    accent: AppColors.lawnDeep,
    accentSoft: Color(0xFFDFE9D5),
    info: AppColors.sky,
    ok: AppColors.lawnDeep,
    warn: AppColors.ochre,
    critical: AppColors.roof,
  );

  static const AppPalette dark = AppPalette(
    bg: AppColors.nightCanvas,
    surface: AppColors.nightSurface,
    surfaceRaised: AppColors.nightRaised,
    sage: Color(0xFF242D20),
    border: AppColors.hairlineDark,
    text: AppColors.ivory,
    muted: AppColors.mutedDark,
    accent: AppColors.lawn,
    accentSoft: Color(0xFF2B3A24),
    info: AppColors.skyBright,
    ok: AppColors.lawn,
    warn: AppColors.gold,
    critical: AppColors.roofBright,
  );

  @override
  AppPalette copyWith({
    Color? bg,
    Color? surface,
    Color? surfaceRaised,
    Color? sage,
    Color? border,
    Color? text,
    Color? muted,
    Color? accent,
    Color? accentSoft,
    Color? info,
    Color? ok,
    Color? warn,
    Color? critical,
  }) =>
      AppPalette(
        bg: bg ?? this.bg,
        surface: surface ?? this.surface,
        surfaceRaised: surfaceRaised ?? this.surfaceRaised,
        sage: sage ?? this.sage,
        border: border ?? this.border,
        text: text ?? this.text,
        muted: muted ?? this.muted,
        accent: accent ?? this.accent,
        accentSoft: accentSoft ?? this.accentSoft,
        info: info ?? this.info,
        ok: ok ?? this.ok,
        warn: warn ?? this.warn,
        critical: critical ?? this.critical,
      );

  @override
  AppPalette lerp(ThemeExtension<AppPalette>? other, double t) {
    if (other is! AppPalette) return this;
    return AppPalette(
      bg: Color.lerp(bg, other.bg, t)!,
      surface: Color.lerp(surface, other.surface, t)!,
      surfaceRaised: Color.lerp(surfaceRaised, other.surfaceRaised, t)!,
      sage: Color.lerp(sage, other.sage, t)!,
      border: Color.lerp(border, other.border, t)!,
      text: Color.lerp(text, other.text, t)!,
      muted: Color.lerp(muted, other.muted, t)!,
      accent: Color.lerp(accent, other.accent, t)!,
      accentSoft: Color.lerp(accentSoft, other.accentSoft, t)!,
      info: Color.lerp(info, other.info, t)!,
      ok: Color.lerp(ok, other.ok, t)!,
      warn: Color.lerp(warn, other.warn, t)!,
      critical: Color.lerp(critical, other.critical, t)!,
    );
  }
}

extension AppPaletteX on BuildContext {
  AppPalette get palette =>
      Theme.of(this).extension<AppPalette>() ?? AppPalette.light;
  bool get isDark => Theme.of(this).brightness == Brightness.dark;
}

class AppTheme {
  AppTheme._();

  /// Editorial display font matching the web dashboard (`DM Serif Display`).
  static TextStyle display(
    BuildContext context, {
    double size = 28,
    FontWeight weight = FontWeight.w400,
    Color? color,
    double height = 1.08,
    double letterSpacing = -0.5,
  }) {
    final p = context.palette;
    return GoogleFonts.dmSerifDisplay(
      fontSize: size,
      fontWeight: weight,
      color: color ?? p.text,
      height: height,
      letterSpacing: letterSpacing,
    );
  }

  /// Crisp eyebrow label style (small caps-like tracked uppercase).
  static TextStyle eyebrow(BuildContext context, {Color? color}) {
    final p = context.palette;
    return GoogleFonts.nunitoSans(
      fontSize: 10.5,
      fontWeight: FontWeight.w800,
      letterSpacing: 1.15,
      color: color ?? p.muted,
    );
  }

  /// Monospace telemetry style for scenario IDs, revisions, timestamps, and metrics.
  static TextStyle mono(
    BuildContext context, {
    double size = 11,
    FontWeight weight = FontWeight.w600,
    Color? color,
    double letterSpacing = 0.2,
  }) {
    final p = context.palette;
    return GoogleFonts.jetBrainsMono(
      fontSize: size,
      fontWeight: weight,
      color: color ?? p.muted,
      letterSpacing: letterSpacing,
    );
  }

  static ThemeData build(Brightness brightness) {
    final isDark = brightness == Brightness.dark;
    final p = isDark ? AppPalette.dark : AppPalette.light;
    final scheme = ColorScheme.fromSeed(
      seedColor: p.accent,
      brightness: brightness,
      primary: p.accent,
      onPrimary: isDark ? AppColors.nightCanvas : AppColors.paper,
      secondary: p.info,
      surface: p.surface,
      onSurface: p.text,
      error: p.critical,
    );

    final baseBody = GoogleFonts.nunitoSansTextTheme(
      ThemeData(brightness: brightness).textTheme,
    );

    return ThemeData(
      useMaterial3: true,
      brightness: brightness,
      colorScheme: scheme,
      scaffoldBackgroundColor: p.bg,
      extensions: [p],
      appBarTheme: AppBarTheme(
        backgroundColor: p.bg,
        foregroundColor: p.text,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        scrolledUnderElevation: 0,
        centerTitle: false,
        titleTextStyle: GoogleFonts.dmSerifDisplay(
          color: p.text,
          fontSize: 22,
          letterSpacing: -0.3,
        ),
      ),
      dividerColor: p.border,
      cardTheme: CardThemeData(
        color: p.surface,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: BorderSide(color: p.border),
        ),
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: p.surface,
        indicatorColor: p.accentSoft,
        surfaceTintColor: Colors.transparent,
        height: 66,
        labelTextStyle: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return GoogleFonts.nunitoSans(
            fontSize: 11,
            fontWeight: selected ? FontWeight.w800 : FontWeight.w600,
            color: selected ? p.accent : p.muted,
          );
        }),
        iconTheme: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return IconThemeData(
            size: 21,
            color: selected ? p.accent : p.muted,
          );
        }),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: p.surface,
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(10),
          borderSide: BorderSide(color: p.border),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(10),
          borderSide: BorderSide(color: p.border),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(10),
          borderSide: BorderSide(color: p.accent, width: 1.5),
        ),
        labelStyle: GoogleFonts.nunitoSans(
          color: p.muted,
          fontSize: 13,
          fontWeight: FontWeight.w600,
        ),
        hintStyle: GoogleFonts.nunitoSans(
          color: p.muted.withValues(alpha: 0.72),
          fontSize: 13,
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: p.accent,
          foregroundColor: isDark ? AppColors.nightCanvas : AppColors.paper,
          elevation: 0,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
          textStyle: GoogleFonts.nunitoSans(
            fontWeight: FontWeight.w800,
            fontSize: 14,
            letterSpacing: -0.1,
          ),
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 13),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: p.text,
          backgroundColor: p.surface,
          side: BorderSide(color: p.border),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
          textStyle: GoogleFonts.nunitoSans(
            fontWeight: FontWeight.w700,
            fontSize: 13,
          ),
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
        ),
      ),
      chipTheme: ChipThemeData(
        backgroundColor: p.surface,
        selectedColor: p.accentSoft,
        side: BorderSide(color: p.border),
        labelStyle: GoogleFonts.nunitoSans(
          color: p.text,
          fontSize: 12,
          fontWeight: FontWeight.w700,
        ),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
      ),
      textTheme: baseBody.copyWith(
        headlineMedium: GoogleFonts.dmSerifDisplay(
          color: p.text,
          fontSize: 30,
          height: 1.06,
          letterSpacing: -0.6,
        ),
        headlineSmall: GoogleFonts.dmSerifDisplay(
          color: p.text,
          fontSize: 23,
          height: 1.12,
          letterSpacing: -0.35,
        ),
        titleMedium: GoogleFonts.dmSerifDisplay(
          color: p.text,
          fontSize: 19,
          height: 1.15,
          letterSpacing: -0.2,
        ),
        titleSmall: GoogleFonts.nunitoSans(
          color: p.text,
          fontSize: 14,
          fontWeight: FontWeight.w800,
        ),
        bodyMedium: GoogleFonts.nunitoSans(
          color: p.text,
          fontSize: 13.5,
          height: 1.48,
          fontWeight: FontWeight.w500,
        ),
        bodySmall: GoogleFonts.nunitoSans(
          color: p.muted,
          fontSize: 12,
          height: 1.42,
        ),
        labelSmall: GoogleFonts.nunitoSans(
          color: p.muted,
          fontSize: 10.5,
          fontWeight: FontWeight.w800,
          letterSpacing: 0.7,
        ),
      ),
    );
  }
}
