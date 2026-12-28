import 'package:flutter/material.dart';

/// Semantic color palette inspired by modern GIS and Linear-style operations UIs.
class AppColors {
  AppColors._();

  // Dark palette (primary)
  static const Color darkBg = Color(0xFF080D14);
  static const Color darkSurface = Color(0xFF101824);
  static const Color darkSurfaceRaised = Color(0xFF162131);
  static const Color darkBorder = Color(0xFF233247);
  static const Color darkText = Color(0xFFEAF1F8);
  static const Color darkMuted = Color(0xFF8FA1B5);

  // Light palette
  static const Color lightBg = Color(0xFFF2F5F9);
  static const Color lightSurface = Color(0xFFFFFFFF);
  static const Color lightSurfaceRaised = Color(0xFFEAF0F6);
  static const Color lightBorder = Color(0xFFD3DDE8);
  static const Color lightText = Color(0xFF0F1B2B);
  static const Color lightMuted = Color(0xFF5A6C82);

  // Accents & Status
  static const Color cyan = Color(0xFF38D4CF);
  static const Color blue = Color(0xFF3B82F6);
  static const Color green = Color(0xFF22C58B);
  static const Color orange = Color(0xFFF59E0B);
  static const Color red = Color(0xFFEF4444);
  static const Color purple = Color(0xFF8B5CF6);
}

class AppPalette extends ThemeExtension<AppPalette> {
  const AppPalette({
    required this.bg,
    required this.surface,
    required this.surfaceRaised,
    required this.border,
    required this.text,
    required this.muted,
    required this.accent,
    required this.info,
    required this.ok,
    required this.warn,
    required this.critical,
  });

  final Color bg;
  final Color surface;
  final Color surfaceRaised;
  final Color border;
  final Color text;
  final Color muted;
  final Color accent;
  final Color info;
  final Color ok;
  final Color warn;
  final Color critical;

  static const AppPalette dark = AppPalette(
    bg: AppColors.darkBg,
    surface: AppColors.darkSurface,
    surfaceRaised: AppColors.darkSurfaceRaised,
    border: AppColors.darkBorder,
    text: AppColors.darkText,
    muted: AppColors.darkMuted,
    accent: AppColors.cyan,
    info: AppColors.blue,
    ok: AppColors.green,
    warn: AppColors.orange,
    critical: AppColors.red,
  );

  static const AppPalette light = AppPalette(
    bg: AppColors.lightBg,
    surface: AppColors.lightSurface,
    surfaceRaised: AppColors.lightSurfaceRaised,
    border: AppColors.lightBorder,
    text: AppColors.lightText,
    muted: AppColors.lightMuted,
    accent: Color(0xFF0E9F9A),
    info: Color(0xFF2563EB),
    ok: Color(0xFF159E6E),
    warn: Color(0xFFD97706),
    critical: Color(0xFFDC2626),
  );

  @override
  AppPalette copyWith({
    Color? bg,
    Color? surface,
    Color? surfaceRaised,
    Color? border,
    Color? text,
    Color? muted,
    Color? accent,
    Color? info,
    Color? ok,
    Color? warn,
    Color? critical,
  }) =>
      AppPalette(
        bg: bg ?? this.bg,
        surface: surface ?? this.surface,
        surfaceRaised: surfaceRaised ?? this.surfaceRaised,
        border: border ?? this.border,
        text: text ?? this.text,
        muted: muted ?? this.muted,
        accent: accent ?? this.accent,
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
      border: Color.lerp(border, other.border, t)!,
      text: Color.lerp(text, other.text, t)!,
      muted: Color.lerp(muted, other.muted, t)!,
      accent: Color.lerp(accent, other.accent, t)!,
      info: Color.lerp(info, other.info, t)!,
      ok: Color.lerp(ok, other.ok, t)!,
      warn: Color.lerp(warn, other.warn, t)!,
      critical: Color.lerp(critical, other.critical, t)!,
    );
  }
}

extension AppPaletteX on BuildContext {
  AppPalette get palette =>
      Theme.of(this).extension<AppPalette>() ?? AppPalette.dark;
  bool get isDark => Theme.of(this).brightness == Brightness.dark;
}

class AppTheme {
  AppTheme._();

  static ThemeData build(Brightness brightness) {
    final isDark = brightness == Brightness.dark;
    final p = isDark ? AppPalette.dark : AppPalette.light;
    final scheme = ColorScheme.fromSeed(
      seedColor: p.accent,
      brightness: brightness,
      primary: p.accent,
      secondary: p.info,
      surface: p.surface,
      error: p.critical,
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
        centerTitle: false,
        titleTextStyle: TextStyle(
          color: p.text,
          fontSize: 18,
          fontWeight: FontWeight.w700,
          letterSpacing: -0.3,
        ),
      ),
      dividerColor: p.border,
      cardTheme: CardThemeData(
        color: p.surface,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: BorderSide(color: p.border),
        ),
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: p.surface,
        indicatorColor: p.accent.withValues(alpha: 0.14),
        surfaceTintColor: Colors.transparent,
        height: 68,
        labelTextStyle: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return TextStyle(
            fontSize: 11,
            fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
            color: selected ? p.accent : p.muted,
          );
        }),
        iconTheme: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return IconThemeData(
            size: 22,
            color: selected ? p.accent : p.muted,
          );
        }),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: p.surfaceRaised,
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: BorderSide(color: p.border),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: BorderSide(color: p.border),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: BorderSide(color: p.accent, width: 1.4),
        ),
        labelStyle: TextStyle(color: p.muted, fontSize: 13),
        hintStyle: TextStyle(color: p.muted.withValues(alpha: 0.7), fontSize: 13),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: p.accent,
          foregroundColor: isDark ? AppColors.darkBg : Colors.white,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
          textStyle: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14),
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 13),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: p.text,
          side: BorderSide(color: p.border),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
          textStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13),
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
        ),
      ),
      chipTheme: ChipThemeData(
        backgroundColor: p.surfaceRaised,
        selectedColor: p.accent.withValues(alpha: 0.16),
        side: BorderSide(color: p.border),
        labelStyle: TextStyle(color: p.text, fontSize: 12, fontWeight: FontWeight.w600),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
      ),
      textTheme: TextTheme(
        headlineMedium: TextStyle(color: p.text, fontSize: 26, fontWeight: FontWeight.w800, letterSpacing: -0.6),
        headlineSmall: TextStyle(color: p.text, fontSize: 21, fontWeight: FontWeight.w700, letterSpacing: -0.4),
        titleMedium: TextStyle(color: p.text, fontSize: 16, fontWeight: FontWeight.w700, letterSpacing: -0.2),
        titleSmall: TextStyle(color: p.text, fontSize: 14, fontWeight: FontWeight.w600),
        bodyMedium: TextStyle(color: p.text, fontSize: 13.5, height: 1.45),
        bodySmall: TextStyle(color: p.muted, fontSize: 12, height: 1.4),
        labelSmall: TextStyle(color: p.muted, fontSize: 10.5, fontWeight: FontWeight.w600, letterSpacing: 0.5),
      ),
    );
  }
}
