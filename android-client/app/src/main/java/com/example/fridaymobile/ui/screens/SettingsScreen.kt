package com.example.fridaymobile.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.Alignment
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.fridaymobile.data.PreferencesManager
import com.example.fridaymobile.network.RemoteGatewayClient
import com.example.fridaymobile.theme.*
import com.example.fridaymobile.ui.components.*
import kotlinx.coroutines.launch

@Composable
fun SettingsScreen(gatewayClient: RemoteGatewayClient, preferences: PreferencesManager, onNavigateBack: () -> Unit, onUnpair: () -> Unit, modifier: Modifier = Modifier) {
  val connection by gatewayClient.connectionStatus.collectAsStateWithLifecycle()
  val scope = rememberCoroutineScope()
  var busy by remember { mutableStateOf(false) }
  var error by remember { mutableStateOf<String?>(null) }
  Column(modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
    CompanionHeader("COMPANION / SETTINGS", Modifier.widthIn(max = 640.dp).fillMaxWidth())
    Column(Modifier.widthIn(max = 640.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
    TextButton(onClick = onNavigateBack) { Text("Back to companion", color = TextSecondary) }
    Text("Companion settings", style = MaterialTheme.typography.headlineSmall, color = TextPrimary)
    FridayPanel {
        InstrumentLabel("CONNECTED LAPTOP")
        Text(preferences.gatewayUrl, color = TextPrimary)
        Text("Connection: ${connection.name.lowercase().replaceFirstChar(Char::uppercase)}", color = TextSecondary)
        OutlinedButton(onClick = { gatewayClient.connect() }, shape = RoundedCornerShape(8.dp)) { Text("Reconnect") }
        OutlinedButton(onClick = { gatewayClient.disconnect() }, shape = RoundedCornerShape(8.dp)) { Text("Disconnect") }
    }
    FridayPanel {
      InstrumentLabel("USE IT ANYWHERE")
      Text("Keep Tailscale connected on this phone and your laptop. Mobile data and the laptop hotspot both work with the laptop's private HTTPS address.", color = TextSecondary)
      Text("FRIDAY runs actions on Windows. Keep the laptop awake and FRIDAY open.", color = TextSecondary)
    }
    Text("The pairing credential is encrypted on this phone. Pair again after FRIDAY's desktop gateway restarts. Microphone audio stays in the on-device recognizer.", color = TextSecondary)
    if (!preferences.isConfigured) {
      Button(onClick = onUnpair, shape = RoundedCornerShape(8.dp)) { Text("Pair with desktop") }
    } else {
      OutlinedButton(onClick = { busy = true; scope.launch {
        gatewayClient.unpair().onSuccess { onUnpair() }.onFailure { error = it.message }; busy = false
      } }, enabled = !busy, shape = RoundedCornerShape(8.dp)) { Text(if (busy) "Revoking access…" else "Unpair and revoke access") }
      error?.let {
        Text(it, color = RiskAmber)
        TextButton(onClick = { gatewayClient.forget(); onUnpair() }) { Text("Forget on this phone", color = TextSecondary) }
      }
    }
    }
  }
}
