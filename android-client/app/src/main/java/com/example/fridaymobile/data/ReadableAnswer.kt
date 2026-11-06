package com.example.fridaymobile.data

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonPrimitive

data class AnswerLink(val title: String, val url: String)
data class ReadableAnswer(val text: String, val links: List<AnswerLink>)

/** Read response content without executing generated UI or substituting images. */
fun readableAnswer(raw: String): ReadableAnswer {
  val links = Regex("(?<!!)\\[([^]\\n]+)]\\((https?://[^\\s)]+)\\)").findAll(raw)
    .map { AnswerLink(it.groupValues[1], it.groupValues[2]) }.distinctBy { it.url }.take(12).toList()
  val text = raw.replace(Regex("```(?:openui|open-ui|intelligent-ui)\\s*\\n([\\s\\S]*?)```", RegexOption.IGNORE_CASE)) { block ->
    block.groupValues[1].lineSequence().filter { line ->
      Regex("(?:Title|Text|Metric|Table)\\s*\\(").containsMatchIn(line)
    }.map { line ->
      Regex("\"(?:\\\\.|[^\"\\\\])*\"").findAll(line).mapNotNull { quoted ->
        runCatching { Json.parseToJsonElement(quoted.value).jsonPrimitive.content }.getOrNull()
      }.filterNot { it in listOf("neutral", "up", "down") }.joinToString(" · ")
    }.filter { it.isNotBlank() }.distinct().joinToString("\n\n")
  }.replace(Regex("!\\[[^]]*]\\([^)]*\\)"), "")
    .replace(Regex("\\[([^]]+)]\\((?:https?://[^)]+)\\)"), "$1")
    .replace(Regex("(?m)^#{1,6}\\s+"), "")
    .replace("**", "").replace("```", "").trim()
  return ReadableAnswer(text, links)
}
