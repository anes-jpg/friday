package com.example.fridaymobile.ui.components

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import com.example.fridaymobile.data.readableAnswer
import com.example.fridaymobile.theme.*

@Composable
fun AnswerReader(details: String, modifier: Modifier = Modifier) {
  val context = LocalContext.current
  val uriHandler = LocalUriHandler.current
  val answer = remember(details) { readableAnswer(details) }
  var expanded by remember(details) { mutableStateOf(false) }
  var notice by remember(details) { mutableStateOf<String?>(null) }
  val shareText = remember(answer) { answer.text + answer.links.joinToString("\n", prefix = if (answer.links.isEmpty()) "" else "\n\n") { "${it.title}: ${it.url}" } }
  FridayPanel(modifier) {
    InstrumentLabel("ANSWER / SOURCES")
    SelectionContainer { Text(if (expanded || answer.text.length <= 800) answer.text else answer.text.take(800) + "…", color = TextPrimary, style = MaterialTheme.typography.bodyMedium) }
    if (answer.text.length > 800) TextButton(onClick = { expanded = !expanded }) { Text(if (expanded) "Show less" else "Read full answer") }
    answer.links.forEach { link ->
      TextButton(onClick = { runCatching { uriHandler.openUri(link.url) }.onFailure { notice = "Could not open this source." } }) {
        Text(link.title, color = TextPrimary)
      }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      OutlinedButton(onClick = {
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText("FRIDAY answer", shareText)); notice = "Answer copied."
      }) { Text("Copy") }
      OutlinedButton(onClick = {
        val share = Intent(Intent.ACTION_SEND).apply { type = "text/plain"; putExtra(Intent.EXTRA_TEXT, shareText) }
        runCatching { context.startActivity(Intent.createChooser(share, "Share FRIDAY answer")) }.onFailure { notice = "Could not open sharing." }
      }) { Text("Share") }
    }
    notice?.let { Text(it, color = TextSecondary, style = MaterialTheme.typography.bodySmall) }
  }
}
