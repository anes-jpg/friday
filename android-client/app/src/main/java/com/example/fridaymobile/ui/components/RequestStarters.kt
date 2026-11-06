package com.example.fridaymobile.ui.components

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.example.fridaymobile.theme.*

@Composable
fun RequestStarters(enabled: Boolean, onDraft: (String) -> Unit) {
  FridayPanel {
    InstrumentLabel("START A REQUEST")
    Text("Choose a starter, edit your instruction, then send it.", style = MaterialTheme.typography.bodySmall, color = TextSecondary)
    val starters = listOf(
      "Research" to "Look up details about ",
      "Summarize a page" to "Summarize this page and include its source: ",
      "Write a draft" to "Help me draft ",
      "Read my desktop" to "Describe what is on my Windows desktop.",
    )
    starters.chunked(2).forEach { pair ->
      Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        pair.forEach { (title, prompt) ->
          OutlinedButton(onClick = { onDraft(prompt) }, enabled = enabled, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text(title) }
        }
      }
    }
  }
}
