package com.example.fridaymobile.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.Shapes
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.Composable

private val FridayDarkColorScheme =
  darkColorScheme(
    primary = TextPrimary,
    onPrimary = ColorVoid,
    primaryContainer = ColorPlateRaised,
    onPrimaryContainer = TextPrimary,
    secondary = TextPrimary,
    onSecondary = ColorVoid,
    secondaryContainer = ColorPlateRaised,
    onSecondaryContainer = TextPrimary,
    tertiary = TextSecondary,
    onTertiary = ColorVoid,
    error = RiskRed,
    onError = ColorVoid,
    errorContainer = RiskRedMuted,
    onErrorContainer = TextPrimary,
    surface = ColorPlate,
    onSurface = TextPrimary,
    surfaceVariant = ColorPlateRaised,
    onSurfaceVariant = TextSecondary,
    background = ColorVoid,
    onBackground = TextPrimary,
    outline = ColorPlateBorder,
    outlineVariant = ColorPlateSpecular,
  )

@Composable
fun FRIDAYMobileTheme(content: @Composable () -> Unit) {
  MaterialTheme(
    colorScheme = FridayDarkColorScheme,
    typography = Typography,
    shapes = Shapes(
      extraSmall = RoundedCornerShape(8.dp), small = RoundedCornerShape(8.dp),
      medium = RoundedCornerShape(16.dp), large = RoundedCornerShape(16.dp), extraLarge = RoundedCornerShape(16.dp),
    ),
    content = content,
  )
}
