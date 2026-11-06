package com.example.fridaymobile.audio

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer

/** On-device dictation only. Results are reviewed before being sent to Windows. */
class LocalDictation(private val context: Context) {
  private var recognizer: SpeechRecognizer? = null
  private var generation = 0
  val available: Boolean get() = Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
  fun start(onText: (String) -> Unit, onListening: (Boolean) -> Unit, onError: (String) -> Unit) {
    close()
    if (Build.VERSION.SDK_INT < 31 || !available) { onError("On-device dictation is unavailable on this phone. Type your instruction instead."); return }
    val current = generation
    try {
      val local = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
      recognizer = local
      local.setRecognitionListener(object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) { if (current == generation) onListening(true) }
        override fun onBeginningOfSpeech() {}
        override fun onRmsChanged(rmsdB: Float) {}
        override fun onBufferReceived(buffer: ByteArray?) {}
        override fun onEndOfSpeech() { if (current == generation) onListening(false) }
        override fun onError(error: Int) {
          if (current != generation) return
          onListening(false)
          onError(when(error) {
            SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "No speech recognized. Try again or type your instruction."
            SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> "Download an on-device speech language in Android settings, then try again."
            else -> "On-device dictation could not finish. Try again or use typed input."
          })
        }
        override fun onResults(results: Bundle?) {
          if (current != generation) return
          onListening(false)
          results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.let(onText)
        }
        override fun onPartialResults(results: Bundle?) {
          if (current == generation) results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.let(onText)
        }
        override fun onEvent(eventType: Int, params: Bundle?) {}
      })
      onListening(true)
      local.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
      })
    } catch (_: Exception) { close(); onListening(false); onError("On-device dictation is not ready. Use typed input for now.") }
  }
  fun stop() { recognizer?.stopListening() }
  fun close() { generation++; recognizer?.cancel(); recognizer?.destroy(); recognizer = null }
}
