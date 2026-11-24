package com.example.fridaymobile.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

enum class ConnectionStatus {
  DISCONNECTED,
  CONNECTING,
  CONNECTED,
  ERROR
}

enum class FridayState {
  IDLE,
  LISTENING,
  THINKING,
  EXECUTING,
  SPEAKING,
  CONFIRMING
}

@Serializable
data class HeardState(
  val transcript: String = "",
  val isFinal: Boolean = false,
  val timestampMs: Long = 0L
)

@Serializable
data class PlanStep(
  val id: String = "",
  val title: String = "",
  val risk: String = "green", // green, amber, red
  val status: String = "pending" // pending, in_progress, completed, failed
)

@Serializable
data class DoingState(
  val activeStep: String = "",
  val elapsedMs: Long = 0L,
  val startedAtMs: Long? = null,
  val totalSteps: Int = 0,
  val currentStepIndex: Int = 0
)

@Serializable
data class ResultState(
  val summary: String = "",
  val details: String? = null,
  val isReversible: Boolean = false,
  val actionId: String? = null,
  val timestampMs: Long = 0L
)

@Serializable
data class UtteranceContract(
  val heard: HeardState? = null,
  val plan: List<PlanStep> = emptyList(),
  val doing: DoingState? = null,
  val result: ResultState? = null
)

@Serializable
data class ConfirmationRequest(
  val id: String,
  val tier: String, // amber, red
  val prompt: String,
  val details: String? = null,
  val timeoutSeconds: Int = 8,
  val expiresAtMs: Long? = null
)

@Serializable
data class DesktopTelemetry(
  val desktopReady: Boolean = false,
  val cpuUsage: Float = 0f,
  val memoryUsage: Float = 0f,
  val activeWindow: String = "Desktop",
  val latencyMs: Long = 0L,
  val networkIp: String = "127.0.0.1",
  val state: String = "idle"
)

@Serializable
data class PairingRequest(
  val pin: String,
  val deviceName: String = "FRIDAY companion"
)

@Serializable
data class PairingResponse(
  val success: Boolean,
  val token: String? = null,
  val message: String? = null
)

@Serializable
data class GatewayMessage(
  val type: String, // snapshot, telemetry, pong, error
  val payload: JsonElement? = null
)

@Serializable
data class ClientMessage(
  val type: String, // query, confirm, cancel, undo
  val requestId: String? = null,
  val confirmation: String? = null,
  val receiptId: String? = null,
  val query: String? = null,
  val confirmationId: String? = null
)

@Serializable
data class CompanionSession(
  val requestId: String? = null,
  val busy: Boolean = false,
  val utterance: UtteranceContract = UtteranceContract(),
  val confirmation: ConfirmationRequest? = null
)
