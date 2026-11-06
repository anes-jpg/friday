package com.example.fridaymobile.network

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class CompanionEndpointTest {
  @Test fun acceptsOnlyPrivateTailnetHttpRange() {
    for (host in listOf("100.64.0.0", "100.80.1.2", "100.127.255.255")) {
      assertEquals(host, companionEndpoint("http://$host:18420").host)
    }
    for (host in listOf("100.63.255.255", "100.128.0.0", "8.8.8.8", "example.com")) {
      assertThrows(IllegalArgumentException::class.java) { companionEndpoint("http://$host:18420") }
    }
  }
  @Test fun keepsEndpointCredentialsAndPathsRejected() {
    for (url in listOf("http://user:pass@100.80.1.2:18420", "http://100.80.1.2:18420/path", "http://100.80.1.2:18420?token=x")) {
      assertThrows(IllegalArgumentException::class.java) { companionEndpoint(url) }
    }
  }
}
