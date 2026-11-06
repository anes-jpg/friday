package com.example.fridaymobile.ui.components

import android.provider.Settings
import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.example.fridaymobile.data.FridayState
import com.example.fridaymobile.theme.*

@Composable
fun MobileVoiceOrb(state: FridayState, amplitude: Float = 0f, modifier: Modifier = Modifier) {
  val context = LocalContext.current
  val reduced = Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
  if (state == FridayState.IDLE || reduced) {
    OrbPlate(if (state == FridayState.IDLE) TextMuted else ColorSignal, 1f, modifier)
  } else ActiveOrb(modifier)
}
@Composable
private fun ActiveOrb(modifier: Modifier) {
  val transition = rememberInfiniteTransition(label = "Active voice")
  val opacity by transition.animateFloat(.55f, 1f, infiniteRepeatable(tween(200), RepeatMode.Reverse), label = "Activity opacity")
  OrbPlate(ColorSignal, opacity, modifier)
}
@Composable
private fun OrbPlate(color: Color, opacity: Float, modifier: Modifier) {
  Canvas(modifier.size(40.dp)) {
    drawCircle(color.copy(alpha = opacity * .2f))
    drawCircle(color.copy(alpha = opacity), radius = size.minDimension * .4f, style = Stroke(2.dp.toPx()))
    drawCircle(color.copy(alpha = opacity), radius = size.minDimension * .1f)
  }
}
