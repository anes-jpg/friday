package com.example.fridaymobile.data

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class DoingElapsedTimeTest {
  @Test fun advancesWithoutAnotherDesktopEventAndStopsOnCancellation() = runTest {
    val values = mutableListOf<Long>()
    val flow = doingElapsedTimeFlow(1250) { testScheduler.currentTime }
    val job = backgroundScope.launch { flow.collect { values += it } }
    runCurrent()
    assertEquals(1250L, values.last())
    advanceTimeBy(1000)
    runCurrent()
    assertEquals(2250L, values.last())
    job.cancel()
    runCurrent()
    val emissions = values.size
    advanceTimeBy(2000)
    runCurrent()
    assertEquals(emissions, values.size)
  }

  @Test fun catchesUpAfterLifecycleCollectionRestarts() = runTest {
    var shown = 0L
    val flow = doingElapsedTimeFlow(200) { testScheduler.currentTime }
    val first = backgroundScope.launch { flow.collect { shown = it } }
    runCurrent()
    first.cancel()
    advanceTimeBy(5000)
    backgroundScope.launch { flow.collect { shown = it } }
    runCurrent()
    assertEquals(5200L, shown)
  }
}
