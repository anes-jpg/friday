package com.example.fridaymobile.ui.screens

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.Alignment
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.example.fridaymobile.audio.LocalDictation
import com.example.fridaymobile.data.*
import com.example.fridaymobile.network.RemoteGatewayClient
import com.example.fridaymobile.theme.*
import com.example.fridaymobile.ui.components.*

@Composable
fun DashboardScreen(gatewayClient: RemoteGatewayClient, onNavigateSettings: () -> Unit, lifecycle: Lifecycle, modifier: Modifier = Modifier) {
  val context = LocalContext.current
  val status by gatewayClient.connectionStatus.collectAsStateWithLifecycle()
  val telemetry by gatewayClient.telemetry.collectAsStateWithLifecycle()
  val session by gatewayClient.session.collectAsStateWithLifecycle()
  val answers by gatewayClient.answers.collectAsStateWithLifecycle()
  val networkError by gatewayClient.error.collectAsStateWithLifecycle()
  val screen by gatewayClient.screenPeekUrl.collectAsStateWithLifecycle()
  val dictation = remember { LocalDictation(context) }
  var draft by rememberSaveable { mutableStateOf("") }
  var recording by remember { mutableStateOf(false) }
  var speechError by remember { mutableStateOf<String?>(null) }
  var showStarters by rememberSaveable { mutableStateOf(false) }
  var confirmation by remember(session.confirmation?.id) { mutableStateOf("") }
  val connected = status == ConnectionStatus.CONNECTED
  val executorReady = connected && telemetry.desktopReady
  val enabled = executorReady && !session.busy
  DisposableEffect(dictation, lifecycle) {
    val observer = LifecycleEventObserver { _, event ->
      if (event == Lifecycle.Event.ON_STOP) { dictation.close(); recording = false }
    }
    lifecycle.addObserver(observer)
    onDispose { lifecycle.removeObserver(observer); dictation.close() }
  }
  val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
    speechError = if (it) "Microphone allowed. Tap Dictate to begin." else "Microphone permission is required for dictation. Typed input is available."
  }
  val state = when { recording -> FridayState.LISTENING; !executorReady -> FridayState.IDLE; session.confirmation != null -> FridayState.CONFIRMING;
    session.busy -> FridayState.THINKING; else -> FridayState.IDLE }
  Scaffold(modifier = modifier, containerColor = ColorVoid, bottomBar = {
    VoicePttBar(draft, { draft = it }, enabled, dictation.available, recording,
      onStartPtt = {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) permission.launch(Manifest.permission.RECORD_AUDIO)
        else { speechError = null; dictation.start({ draft = it }, { recording = it }, { speechError = it }) }
      }, onStopPtt = { dictation.stop() }, onSubmitText = { if (gatewayClient.sendQuery(draft)) draft = "" }, modifier = Modifier.imePadding())
  }) { padding ->
    Column(Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
    Column(Modifier.widthIn(max = 640.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
      CompanionHeader("ANDROID / WINDOWS COMPANION") {
        IconButton(onClick = onNavigateSettings) { Icon(Icons.Default.Settings, "Companion settings", tint = TextSecondary) }
      }
      DesktopTelemetryPill(status, telemetry)
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        MobileVoiceOrb(state)
        Text(when { recording -> "Listening on this phone"; !connected -> "Your laptop is offline. You can prepare a request below."; !telemetry.desktopReady -> "Connected. Waiting for FRIDAY to be ready on Windows.";
          session.confirmation != null -> "Review the desktop plan"; session.busy -> "FRIDAY is working on Windows"; else -> "Ready for your next instruction" }, modifier = Modifier.weight(1f), color = TextSecondary)
      }
      if (!connected) OutlinedButton(onClick = { gatewayClient.connect() }, shape = RoundedCornerShape(8.dp)) { Text("Reconnect to desktop") }
      (networkError ?: speechError)?.let { Text(it, color = RiskAmber) }
      if (!dictation.available) Text("On-device dictation is unavailable on this phone. Type an instruction below.", color = TextMuted, style = MaterialTheme.typography.bodySmall)
      if (connected) {
        Text("Desktop CPU ${telemetry.cpuUsage.toInt()}% · Memory ${telemetry.memoryUsage.toInt()}%", color = TextMuted, style = MaterialTheme.typography.bodySmall)
      }
      session.confirmation?.let { plan ->
        Surface(color = ColorPlate, shape = RoundedCornerShape(16.dp)) {
          Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(if (plan.tier == "red") "Explicit confirmation required" else "Review before continuing", color = if (plan.tier == "red") RiskRed else RiskAmber)
            Text(plan.prompt, color = TextPrimary)
            plan.details?.let { Text(it, color = TextSecondary) }
            if (plan.tier == "red") OutlinedTextField(confirmation, { confirmation = it }, label = { Text("Type confirm") }, enabled = connected, shape = RoundedCornerShape(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
              OutlinedButton(onClick = { gatewayClient.cancel() }, enabled = connected, shape = RoundedCornerShape(8.dp)) { Text("Cancel") }
              Button(onClick = { gatewayClient.confirm(plan, if (plan.tier == "red") confirmation else "go ahead") },
                enabled = connected && (plan.tier != "red" || confirmation == "confirm"), shape = RoundedCornerShape(8.dp),
                colors = ButtonDefaults.buttonColors(containerColor = ColorPlateRaised, contentColor = TextPrimary)) { Text(if (plan.tier == "red") "Confirm" else "Go ahead") }
            }
          }
        }
      }
      if (session.busy && session.confirmation == null) OutlinedButton(onClick = { gatewayClient.cancel() }, enabled = connected, shape = RoundedCornerShape(8.dp)) { Text("Cancel request") }
      UtteranceContractView(session.utterance, onUndoResult = { gatewayClient.undo(it) }, controlsEnabled = executorReady)
      session.utterance.result?.details?.takeIf { it.isNotBlank() }?.let { AnswerReader(it) }
      if (session.utterance.heard != null) TextButton(onClick = { showStarters = !showStarters }) { Text(if (showStarters) "Hide request ideas" else "New request ideas") }
      if (session.utterance.heard == null || showStarters) RequestStarters(draft.isBlank() && !recording) { draft = it }
      RecentAnswers(answers, session.requestId)
      DesktopScreenPeek(screenPeekUrl = screen, authorization = gatewayClient.screenAuthorization, onRefresh = { gatewayClient.requestScreenPeek() }, enabled = connected)
      Text("Actions run on your laptop after you send. Speech stays on this phone.", color = TextMuted, style = MaterialTheme.typography.bodySmall)
    }
    }
  }
}
