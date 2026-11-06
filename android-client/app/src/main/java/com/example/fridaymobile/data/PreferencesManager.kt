package com.example.fridaymobile.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

interface CompanionPreferences {
  var gatewayUrl: String
  var authToken: String?
  val isConfigured: Boolean get() = !authToken.isNullOrBlank()
  fun clearAuth()
}

class PreferencesManager(context: Context) : CompanionPreferences {
  private val prefs = context.getSharedPreferences("friday_prefs", Context.MODE_PRIVATE)
  private val alias = "friday_companion_token"
  init { prefs.edit().remove("auth_token").remove("last_pin").apply() }
  override var gatewayUrl: String
    get() = prefs.getString("gateway_url", "") ?: ""
    set(value) { prefs.edit().putString("gateway_url", value.trimEnd('/')).apply() }
  private fun key(): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getKey(alias, null) as? SecretKey)?.let { return it }
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
      init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
    }.generateKey()
  }
  override var authToken: String?
    get() {
      val saved = prefs.getString("encrypted_token", null) ?: return null
      return try {
        val bytes = Base64.decode(saved, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes.copyOfRange(0, 12)))
        String(cipher.doFinal(bytes.copyOfRange(12, bytes.size)), Charsets.UTF_8)
      } catch (_: Exception) { clearAuth(); null }
    }
    set(value) {
      if (value == null) { clearAuth(); return }
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.ENCRYPT_MODE, key())
      val encrypted = cipher.iv + cipher.doFinal(value.toByteArray(Charsets.UTF_8))
      prefs.edit().putString("encrypted_token", Base64.encodeToString(encrypted, Base64.NO_WRAP)).apply()
    }
  override fun clearAuth() { prefs.edit().remove("encrypted_token").remove("auth_token").remove("last_pin").apply() }
}
