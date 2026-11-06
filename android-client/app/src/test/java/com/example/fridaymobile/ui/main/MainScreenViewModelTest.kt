package com.example.fridaymobile.ui.main

import com.example.fridaymobile.data.CompanionPreferences
import com.example.fridaymobile.network.RemoteGatewayClient
import com.example.fridaymobile.network.companionEndpoint
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import java.net.ServerSocket
import java.util.concurrent.CompletableFuture
import kotlin.concurrent.thread

class MainScreenViewModelTest {
  @Test fun only_private_addresses_allow_cleartext_pairing() {
    listOf("http://192.168.1.20:18420", "http://10.0.2.2:18420", "https://desktop.example").forEach { companionEndpoint(it) }
    listOf("http://desktop.example", "http://8.8.8.8:18420", "http://user:password@192.168.1.1", "http://10.0.0.2/api/ws?token=secret").forEach {
      assertThrows(IllegalArgumentException::class.java) { companionEndpoint(it) }
    }
  }
  @Test fun offline_requests_do_not_create_completion_or_queue_for_replay() {
    val client = RemoteGatewayClient(FakePreferences())
    try {
      assertFalse(client.sendQuery("Read the desktop"))
      assertNull(client.session.value.utterance.result)
      assertNull(client.session.value.requestId)
      assertFalse(client.session.value.busy)
    } finally { client.close() }
  }
  @Test fun pairing_validates_real_response_and_saves_issued_credential() = runBlocking {
    val preferences = FakePreferences()
    val client = RemoteGatewayClient(preferences)
    val server = ServerSocket(0).apply { soTimeout = 5000 }
    val body = CompletableFuture<String>()
    thread(isDaemon = true) {
      try {
        server.accept().use { socket ->
          val reader = socket.getInputStream().bufferedReader()
          var line = reader.readLine()
          assertTrue(line.startsWith("POST /api/pair"))
          var length = 0
          while (true) {
            line = reader.readLine()
            if (line.isEmpty()) break
            if (line.startsWith("Content-Length:", true)) length = line.substringAfter(':').trim().toInt()
          }
          val content = CharArray(length)
          var read = 0
          while (read < length) read += reader.read(content, read, length - read)
          body.complete(String(content))
          val response = "{\"success\":true,\"token\":\"test-issued-credential\"}"
          socket.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${response.toByteArray().size}\r\nConnection: close\r\n\r\n$response".toByteArray())
        }
      } catch (error: Throwable) { body.completeExceptionally(error) }
    }
    try {
      assertTrue(client.pair("http://127.0.0.1:${server.localPort}", "123456").isSuccess)
      assertTrue(body.get().contains("123456"))
      assertEquals("test-issued-credential", preferences.authToken)
      assertTrue(preferences.isConfigured)
    } finally { server.close(); client.close() }
  }
}
private class FakePreferences : CompanionPreferences {
  override var gatewayUrl = "http://127.0.0.1:18420"
  override var authToken: String? = null
  override fun clearAuth() { authToken = null }
}
