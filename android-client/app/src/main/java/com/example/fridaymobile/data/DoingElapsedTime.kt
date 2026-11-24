package com.example.fridaymobile.data

import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow

/** Advance the desktop's elapsed snapshot using the phone's monotonic clock.
 * Desktop and phone wall clocks need not agree. The anchor survives lifecycle
 * collection pauses, so the value catches up when the screen becomes visible.
 */
fun doingElapsedTimeFlow(elapsedMs: Long, monotonicMillis: () -> Long): Flow<Long> {
  val receivedAt = monotonicMillis()
  val initial = elapsedMs.coerceAtLeast(0L)
  return flow {
    while (true) {
      val delta = (monotonicMillis() - receivedAt).coerceAtLeast(0L)
      emit(initial + delta.coerceAtMost(Long.MAX_VALUE - initial))
      delay(250)
    }
  }
}
