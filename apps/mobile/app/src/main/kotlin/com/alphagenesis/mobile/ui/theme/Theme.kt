package com.alphagenesis.mobile.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable

private val AlphaDarkColorScheme =
  darkColorScheme(
    primary = AlphaIndigo,
    onPrimary = TextPrimary,
    primaryContainer = ObsidianElevated,
    onPrimaryContainer = TextPrimary,
    secondary = AlphaViolet,
    onSecondary = TextPrimary,
    secondaryContainer = ObsidianCard,
    onSecondaryContainer = TextSecondary,
    tertiary = AlphaBlue,
    onTertiary = ObsidianVoid,
    background = ObsidianVoid,
    onBackground = TextPrimary,
    surface = ObsidianSurface,
    onSurface = TextPrimary,
    surfaceVariant = ObsidianCard,
    onSurfaceVariant = TextMuted,
    outline = ObsidianBorder,
    error = AlphaCoral,
    onError = TextPrimary,
    errorContainer = AlphaCoralContainer,
  )

@Composable
fun AlphaTheme(content: @Composable () -> Unit) {
  MaterialTheme(
    colorScheme = AlphaDarkColorScheme,
    typography = Typography,
    content = content,
  )
}
