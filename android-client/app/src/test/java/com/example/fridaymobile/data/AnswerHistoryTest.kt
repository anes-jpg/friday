package com.example.fridaymobile.data

import org.junit.Assert.*
import org.junit.Test

class AnswerHistoryTest {
  private fun completed(id: String) = CompanionSession(
    requestId = id, utterance = UtteranceContract(heard = HeardState("Question $id"), result = ResultState("Answer $id")),
  )
  @Test fun duplicate_snapshots_do_not_accumulate_answers() {
    val first = recordAnswer(emptyList(), completed("one"))
    assertEquals(first, recordAnswer(first, completed("one")))
    assertEquals(1, first.size)
  }
  @Test fun unfinished_requests_do_not_appear_as_results() {
    assertTrue(recordAnswer(emptyList(), completed("one").copy(busy = true)).isEmpty())
    assertTrue(recordAnswer(emptyList(), CompanionSession(requestId = "one")).isEmpty())
  }
  @Test fun keeps_the_eight_most_recent_answers_in_order() {
    val history = (1..12).fold(emptyList<CompletedAnswer>()) { answers, index -> recordAnswer(answers, completed(index.toString())) }
    assertEquals(8, history.size)
    assertEquals("12", history.first().requestId)
    assertEquals("5", history.last().requestId)
  }
}
