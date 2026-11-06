package com.example.fridaymobile.network

import com.example.fridaymobile.data.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.UUID
import java.util.concurrent.TimeUnit

class RemoteGatewayClient(private val preferences: CompanionPreferences) {
  private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
  private val client = OkHttpClient.Builder().readTimeout(15, TimeUnit.SECONDS)
    .writeTimeout(15, TimeUnit.SECONDS).pingInterval(15, TimeUnit.SECONDS).build()
  private val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())
  private var socket: WebSocket? = null
  private var reconnectJob: Job? = null
  @Volatile private var generation = 0
  @Volatile private var wanted = false
  private var retry = 0
  private var pendingRequest: String? = null
  private var previousSession: CompanionSession? = null
  private val _connectionStatus = MutableStateFlow(ConnectionStatus.DISCONNECTED)
  val connectionStatus = _connectionStatus.asStateFlow()
  private val _telemetry = MutableStateFlow(DesktopTelemetry())
  val telemetry = _telemetry.asStateFlow()
  private val _session = MutableStateFlow(CompanionSession())
  val session = _session.asStateFlow()
  private val _answers = MutableStateFlow<List<CompletedAnswer>>(emptyList())
  val answers = _answers.asStateFlow()
  private val _error = MutableStateFlow<String?>(null)
  val error = _error.asStateFlow()
  private val _screenPeekUrl = MutableStateFlow<String?>(null)
  val screenPeekUrl = _screenPeekUrl.asStateFlow()
  val screenAuthorization get() = preferences.authToken?.let { "Bearer $it" }

  suspend fun pair(url: String, pin: String): Result<Unit> = withContext(Dispatchers.IO) {
    runCatching {
      require(pin.length == 6 && pin.all(Char::isDigit)) { "Enter the six-digit code shown on Windows." }
      val endpoint = companionEndpoint(url)
      val request = Request.Builder().url(endpoint.resolve("/api/pair")!!)
        .post(json.encodeToString(PairingRequest(pin)).toRequestBody("application/json".toMediaType())).build()
      client.newCall(request).execute().use { response ->
        val raw = response.body?.string().orEmpty()
        if (!response.isSuccessful) {
          val detail = runCatching { json.parseToJsonElement(raw).jsonObject["detail"]?.jsonPrimitive?.content }.getOrNull()
          throw IOException(detail ?: "Desktop pairing failed (${response.code}).")
        }
        val paired = json.decodeFromString<PairingResponse>(raw)
        check(paired.success && !paired.token.isNullOrBlank()) { "Desktop did not issue a pairing credential." }
        preferences.gatewayUrl = endpoint.toString().trimEnd('/')
        preferences.authToken = paired.token
        _session.value = CompanionSession()
        _answers.value = emptyList()
        _error.value = null
      }
    }
  }

  @Synchronized fun connect() {
    val token = preferences.authToken ?: run { _error.value = "Pair your phone with FRIDAY first."; return }
    val endpoint = try { companionEndpoint(preferences.gatewayUrl) } catch (error: IllegalArgumentException) {
      _error.value = error.message; return
    }
    wanted = true
    reconnectJob?.cancel()
    val current = ++generation
    socket?.cancel()
    _connectionStatus.value = ConnectionStatus.CONNECTING
    _error.value = null
    val request = Request.Builder().url(endpoint.resolve("/api/ws")!!).header("Authorization", "Bearer $token").build()
    socket = client.newWebSocket(request, object : WebSocketListener() {
      override fun onOpen(webSocket: WebSocket, response: Response) {
        if (generation != current || !wanted) { webSocket.close(1000, "Inactive connection"); return }
        retry = 0
        _connectionStatus.value = ConnectionStatus.CONNECTED
      }
      override fun onMessage(webSocket: WebSocket, text: String) {
        synchronized(this@RemoteGatewayClient) {
          if (generation != current) return
          try {
          val message = json.decodeFromString<GatewayMessage>(text)
          when (message.type) {
            "snapshot" -> message.payload?.let {
              _session.value = json.decodeFromJsonElement<CompanionSession>(it)
              _answers.value = recordAnswer(_answers.value, _session.value)
              pendingRequest = null; previousSession = null
            }
            "telemetry" -> message.payload?.let { _telemetry.value = json.decodeFromJsonElement<DesktopTelemetry>(it) }
            "error" -> {
              val payload = message.payload?.jsonObject
              _error.value = payload?.get("message")?.jsonPrimitive?.content ?: "Desktop request failed."
              if (pendingRequest != null && payload?.get("requestId")?.jsonPrimitive?.content == pendingRequest) {
                previousSession?.let { _session.value = it }
                pendingRequest = null; previousSession = null
              }
            }
          }
          } catch (_: Exception) { _error.value = "The desktop sent an unreadable update. Reconnect to refresh." }
        }
      }
      override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
        if (generation != current) return
        if (code == 1008) { wanted = false; preferences.clearAuth(); _error.value = "Pairing expired or was revoked. Pair again." }
        lost()
      }
      override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(code, reason) }
      override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
        if (generation != current) return
        if (response?.code == 401 || response?.code == 403) { wanted = false; preferences.clearAuth(); _error.value = "Pairing expired or was revoked. Pair again." }
        else _error.value = "Desktop connection lost. Reconnecting when available."
        lost()
      }
    })
  }
  private fun lost() {
    _connectionStatus.value = ConnectionStatus.ERROR
    _telemetry.value = _telemetry.value.copy(desktopReady = false)
    _screenPeekUrl.value = null
    if (wanted && preferences.isConfigured) {
      reconnectJob = scope.launch { delay((1000L shl retry.coerceAtMost(5)).coerceAtMost(30000)); retry++; if (wanted) connect() }
    }
  }
  @Synchronized fun disconnect() {
    wanted = false; generation++; reconnectJob?.cancel(); socket?.close(1000, "Companion paused"); socket = null
    _connectionStatus.value = ConnectionStatus.DISCONNECTED
    _telemetry.value = _telemetry.value.copy(desktopReady = false)
    _screenPeekUrl.value = null
  }
  fun close() { disconnect(); scope.cancel(); client.connectionPool.evictAll(); client.dispatcher.executorService.shutdown() }
  suspend fun unpair(): Result<Unit> = withContext(Dispatchers.IO) {
    runCatching {
      val endpoint = companionEndpoint(preferences.gatewayUrl)
      val token = preferences.authToken ?: return@runCatching
      client.newCall(Request.Builder().url(endpoint.resolve("/api/device")!!).header("Authorization", "Bearer $token").delete().build()).execute().use {
        if (!it.isSuccessful && it.code != 401) throw IOException("Could not revoke access on Windows. Revoke this phone in desktop settings.")
      }
      disconnect(); preferences.clearAuth(); _session.value = CompanionSession(); _answers.value = emptyList()
    }
  }
  fun forget() { disconnect(); preferences.clearAuth(); _session.value = CompanionSession(); _answers.value = emptyList() }
  @Synchronized fun sendQuery(text: String): Boolean {
    if (text.isBlank() || text.length > 4000 || _session.value.busy) return false
    val id = UUID.randomUUID().toString()
    if (!send(ClientMessage("query", requestId = id, query = text.trim()))) return false
    previousSession = _session.value; pendingRequest = id
    _session.value = CompanionSession(requestId = id, busy = true,
      utterance = UtteranceContract(heard = HeardState(text.trim(), true), doing = DoingState("Sending to Windows")))
    return true
  }
  fun confirm(plan: ConfirmationRequest, word: String) = send(ClientMessage("confirm", requestId = _session.value.requestId, confirmationId = plan.id, confirmation = word))
  fun cancel() = send(ClientMessage("cancel", requestId = _session.value.requestId))
  fun undo(receipt: String) = send(ClientMessage("undo", requestId = _session.value.requestId, receiptId = receipt))
  fun requestScreenPeek() {
    if (_connectionStatus.value == ConnectionStatus.CONNECTED) _screenPeekUrl.value = "${preferences.gatewayUrl}/api/screen?t=${System.currentTimeMillis()}"
  }
  private fun send(message: ClientMessage): Boolean {
    if (_connectionStatus.value != ConnectionStatus.CONNECTED || !_telemetry.value.desktopReady) {
      _error.value = "Connect to FRIDAY's desktop executor before sending an instruction."; return false
    }
    val sent = socket?.send(json.encodeToString(message)) == true
    if (!sent) _error.value = "Instruction was not sent. Reconnect before trying again."
    return sent
  }
}
