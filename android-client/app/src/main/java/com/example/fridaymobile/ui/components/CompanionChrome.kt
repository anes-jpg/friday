package com.example.fridaymobile.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import androidx.compose.ui.unit.dp
import com.example.fridaymobile.theme.*

@Composable
fun InstrumentLabel(text: String, modifier: Modifier = Modifier) {
  Text(text, modifier, style = MaterialTheme.typography.labelSmall, color = TextSecondary)
}

@Composable
fun CompanionHeader(subtitle: String, modifier: Modifier = Modifier, action: @Composable () -> Unit = {}) {
  Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
      Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("FRIDAY.", style = MaterialTheme.typography.headlineLarge.copy(fontFamily = FridayInstrument, fontWeight = FontWeight.Bold, letterSpacing = 1.sp), color = TextPrimary)
        InstrumentLabel(subtitle)
      }
      action()
    }
    Canvas(Modifier.fillMaxWidth().height(16.dp)) {
      val grid = 8.dp.toPx()
      for (x in 0..(size.width / grid).toInt()) for (y in 0..1) {
        drawCircle(TextSecondary.copy(alpha = .18f), radius = 1.dp.toPx(), center = Offset(x * grid, y * grid + grid / 2))
      }
    }
  }
}

@Composable
fun FridayPanel(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
  Surface(modifier.fillMaxWidth(), color = ColorPlate, shape = RoundedCornerShape(16.dp), border = BorderStroke(1.dp, ColorPlateBorder)) {
    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp), content = content)
  }
}
