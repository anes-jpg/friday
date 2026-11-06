package com.example.fridaymobile.ui.main

import androidx.activity.ComponentActivity
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.assertIsNotEnabled
import com.example.fridaymobile.data.PreferencesManager
import com.example.fridaymobile.network.RemoteGatewayClient
import com.example.fridaymobile.theme.FRIDAYMobileTheme
import com.example.fridaymobile.ui.screens.PairingScreen
import org.junit.Rule
import org.junit.Test

class MainScreenTest {
  @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()
  @Test fun unpaired_phone_requires_desktop_address_and_code() {
    compose.setContent {
      val preferences = PreferencesManager(LocalContext.current)
      FRIDAYMobileTheme { PairingScreen(RemoteGatewayClient(preferences), preferences, {}) }
    }
    compose.onNodeWithText("Pair with your desktop").assertExists()
    compose.onNodeWithText("Pair this phone").assertIsNotEnabled()
    compose.onNodeWithText("Skip to UI").assertDoesNotExist()
  }
}
