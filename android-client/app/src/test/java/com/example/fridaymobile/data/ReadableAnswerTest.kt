package com.example.fridaymobile.data

import org.junit.Assert.*
import org.junit.Test

class ReadableAnswerTest {
  @Test fun keeps_source_links_and_quoted_product_details() {
    val answer = readableAnswer("## Surface details\n\nA 15-inch screen.\n\n[Official source](https://example.com/surface)")
    assertTrue(answer.text.contains("A 15-inch screen."))
    assertEquals("https://example.com/surface", answer.links.single().url)
  }
  @Test fun reads_generated_ui_as_content_without_images_or_execution() {
    val answer = readableAnswer("```openui\nroot = Col([a,b])\na = Text(\"A 15\\\" display\")\nb = SearchImage(\"Unverified product\")\n```")
    assertTrue(answer.text.contains("A 15\" display"))
    assertFalse(answer.text.contains("SearchImage"))
    assertFalse(answer.text.contains("Col"))
  }
}
