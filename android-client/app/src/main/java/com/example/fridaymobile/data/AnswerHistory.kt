package com.example.fridaymobile.data

data class CompletedAnswer(val requestId: String, val prompt: String, val result: ResultState)

/** Keep a bounded reading history for this connection, without storing credentials or screenshots. */
fun recordAnswer(history: List<CompletedAnswer>, session: CompanionSession): List<CompletedAnswer> {
  val id = session.requestId ?: return history
  val result = session.utterance.result ?: return history
  if (session.busy || (result.summary.isBlank() && result.details.isNullOrBlank())) return history
  val entry = CompletedAnswer(id, session.utterance.heard?.transcript.orEmpty(), result)
  if (history.firstOrNull() == entry) return history
  return (listOf(entry) + history.filterNot { it.requestId == id }).take(8)
}
