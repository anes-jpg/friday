package com.example.fridaymobile.ui.components

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.example.fridaymobile.data.CompletedAnswer
import com.example.fridaymobile.theme.*

@Composable
fun RecentAnswers(answers: List<CompletedAnswer>, currentRequestId: String?) {
  val older = answers.filterNot { it.requestId == currentRequestId }
  if (older.isEmpty()) return
  var expanded by remember { mutableStateOf<String?>(null) }
  Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
    InstrumentLabel("RECENT ANSWERS / THIS SESSION")
    older.forEach { answer ->
      key(answer.requestId) {
        OutlinedButton(onClick = { expanded = if (expanded == answer.requestId) null else answer.requestId }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
          Text(answer.prompt.ifBlank { answer.result.summary }, maxLines = 2)
        }
        if (expanded == answer.requestId) AnswerReader(answer.result.details?.takeIf { it.isNotBlank() } ?: answer.result.summary)
      }
    }
  }
}
