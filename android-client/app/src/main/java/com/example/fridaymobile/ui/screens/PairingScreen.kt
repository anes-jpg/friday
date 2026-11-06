package com.example.fridaymobile.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.Alignment
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.example.fridaymobile.data.PreferencesManager
import com.example.fridaymobile.network.RemoteGatewayClient
import com.example.fridaymobile.theme.*
import com.example.fridaymobile.ui.components.CompanionHeader
import com.example.fridaymobile.ui.components.FridayPanel
import com.example.fridaymobile.ui.components.InstrumentLabel
import kotlinx.coroutines.launch

@Composable
fun PairingScreen(gatewayClient: RemoteGatewayClient, preferences: PreferencesManager, onPaired: () -> Unit, modifier: Modifier = Modifier) {
  var address by rememberSaveable { mutableStateOf(preferences.gatewayUrl) }
  var code by rememberSaveable { mutableStateOf("") }
  var busy by remember { mutableStateOf(false) }
  var error by remember { mutableStateOf<String?>(null) }
  val scope = rememberCoroutineScope()
  Column(modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(24.dp)) {
    CompanionHeader("ANDROID / COMPANION", Modifier.widthIn(max = 640.dp).fillMaxWidth())
    Column(Modifier.widthIn(max = 640.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
      Text("Your desktop, wherever you are.", style = MaterialTheme.typography.headlineSmall, color = TextPrimary)
      Text("Ask, read results, and approve Windows actions from your phone.", color = TextSecondary, style = MaterialTheme.typography.bodyMedium)
    }
    FridayPanel(Modifier.widthIn(max = 640.dp)) {
        InstrumentLabel("CONNECT / WINDOWS")
        Text("Pair with your desktop", color = TextPrimary, fontWeight = FontWeight.SemiBold)
        Text("On Windows, open FRIDAY → Settings → Android companion. Enable it and copy the laptop address and pairing code.", color = TextSecondary)
        OutlinedTextField(address, { address = it; error = null }, modifier = Modifier.fillMaxWidth(), enabled = !busy,
          label = { Text("Laptop address") }, placeholder = { Text("https://your-laptop.your-network.ts.net") },
          keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri), singleLine = true, shape = RoundedCornerShape(8.dp))
        Text("Use the laptop's address shown in FRIDAY settings. The address listed for this phone in Tailscale will not connect to Windows.", color = TextSecondary, style = MaterialTheme.typography.bodySmall)
        OutlinedTextField(code, { if (it.length <= 6 && it.all(Char::isDigit)) { code = it; error = null } },
          modifier = Modifier.fillMaxWidth(), enabled = !busy, label = { Text("Six-digit pairing code") }, singleLine = true,
          visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword), shape = RoundedCornerShape(8.dp))
        error?.let { Text(it, color = RiskAmber) }
        Button(onClick = { busy = true; error = null; scope.launch {
          gatewayClient.pair(address, code).onSuccess { gatewayClient.connect(); onPaired() }.onFailure { error = it.message ?: "Could not pair. Check the desktop address and code." }
          busy = false
        } }, enabled = !busy && address.isNotBlank() && code.length == 6, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(8.dp),
          colors = ButtonDefaults.buttonColors(containerColor = if (busy) ColorSignal else ColorPlateRaised, contentColor = TextPrimary)) {
          Text(if (busy) "Pairing…" else "Pair this phone")
        }
    }
    Column(Modifier.widthIn(max = 640.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
      InstrumentLabel("AWAY FROM HOME")
      Text("Keep Tailscale connected on both devices and use the laptop's HTTPS address. Your phone can use mobile data, Wi-Fi, or the laptop hotspot.", color = TextSecondary, style = MaterialTheme.typography.bodyMedium)
      Text("The laptop must stay awake with FRIDAY running. Pairing codes expire after five minutes; pair again if the companion restarts.", color = TextMuted, style = MaterialTheme.typography.bodySmall)
    }
  }
}
