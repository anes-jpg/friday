package com.example.fridaymobile.theme

import androidx.compose.material3.Typography
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.example.fridaymobile.R

val FridayDisplay = FontFamily(Font(R.font.archivo_black))
val FridayBody = FontFamily(Font(R.font.manrope))
val FridayInstrument = FontFamily(Font(R.font.doto, FontWeight.Bold))

private fun body(size: Int, line: Int, weight: FontWeight = FontWeight.Normal) =
  TextStyle(fontFamily = FridayBody, fontWeight = weight, fontSize = size.sp, lineHeight = line.sp)

val Typography = Typography(
  displayLarge = TextStyle(fontFamily = FridayDisplay, fontSize = 40.sp, lineHeight = 44.sp, letterSpacing = (-1).sp),
  displayMedium = TextStyle(fontFamily = FridayDisplay, fontSize = 32.sp, lineHeight = 36.sp),
  displaySmall = TextStyle(fontFamily = FridayDisplay, fontSize = 28.sp, lineHeight = 32.sp),
  headlineLarge = body(28, 32, FontWeight.SemiBold),
  headlineMedium = body(24, 32, FontWeight.SemiBold),
  headlineSmall = body(20, 28, FontWeight.SemiBold),
  titleLarge = body(18, 24, FontWeight.SemiBold),
  titleMedium = body(16, 24, FontWeight.SemiBold),
  titleSmall = body(14, 20, FontWeight.SemiBold),
  bodyLarge = body(16, 24),
  bodyMedium = body(14, 24),
  bodySmall = body(12, 20),
  labelLarge = body(14, 20, FontWeight.SemiBold),
  labelMedium = body(12, 16, FontWeight.SemiBold),
  labelSmall = TextStyle(fontFamily = FridayInstrument, fontWeight = FontWeight.Bold, fontSize = 11.sp, lineHeight = 16.sp, letterSpacing = 1.sp),
)
