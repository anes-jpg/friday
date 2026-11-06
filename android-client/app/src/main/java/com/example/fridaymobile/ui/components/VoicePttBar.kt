package com.example.fridaymobile.ui.components

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.example.fridaymobile.theme.*

@Composable
fun VoicePttBar(draft: String, onDraft: (String) -> Unit, enabled: Boolean, voiceAvailable: Boolean,
  isRecording: Boolean, onStartPtt: () -> Unit, onStopPtt: () -> Unit, onSubmitText: () -> Unit,
  modifier: Modifier = Modifier) {
  Surface(modifier.fillMaxWidth(), color = ColorHull, shape = RoundedCornerShape(16.dp)) {
    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
      Text(if (isRecording) "Listening on this phone…" else "Heard · review or type your instruction", color = if (isRecording) ColorSignal else TextSecondary)
      OutlinedTextField(draft, { if (it.length <= 4000) onDraft(it) }, modifier = Modifier.fillMaxWidth(),
        enabled = !isRecording, label = { Text("Instruction") }, placeholder = { Text("Ask FRIDAY on Windows") },
        minLines = 1, maxLines = 3, shape = RoundedCornerShape(8.dp),
        colors = OutlinedTextFieldDefaults.colors(focusedTextColor = TextPrimary, unfocusedTextColor = TextPrimary,
          focusedBorderColor = TextPrimary, unfocusedBorderColor = ColorPlateBorder))
      Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedButton(onClick = { if (isRecording) onStopPtt() else onStartPtt() }, enabled = voiceAvailable,
          modifier = Modifier.weight(1f).heightIn(min = 48.dp), shape = RoundedCornerShape(8.dp)) {
          Icon(if (isRecording) Icons.Default.Stop else Icons.Default.Mic, null, Modifier.size(16.dp))
          Spacer(Modifier.width(8.dp)); Text(if (isRecording) "Finish" else "Dictate")
        }
        Button(onClick = onSubmitText, enabled = enabled && !isRecording && draft.isNotBlank(), modifier = Modifier.weight(1f).heightIn(min = 48.dp), shape = RoundedCornerShape(8.dp),
          colors = ButtonDefaults.buttonColors(containerColor = ColorPlateRaised, contentColor = TextPrimary)) {
          Icon(Icons.AutoMirrored.Filled.Send, null, Modifier.size(16.dp)); Spacer(Modifier.width(8.dp)); Text("Send")
        }
      }
    }
  }
}
