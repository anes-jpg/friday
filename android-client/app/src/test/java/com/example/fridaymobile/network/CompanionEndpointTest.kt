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
  @Test fun rejectsPublicHostsWithPrivateNumericLabels() {
    for (host in listOf("10.0.0.1.attacker.example", "192.168.1.2.attacker.example", "10.invalid.0.0.1", "100.64.0.1.example", "10.0.0.1.999")) {
      assertThrows(host, IllegalArgumentException::class.java) { companionEndpoint("http://$host:18420") }
      assertEquals(host, companionEndpoint("https://$host:18420").host)
    }
  }
  @Test fun acceptsPrivateLiteralAddressesAndLoopback() {
    for (host in listOf("10.0.0.1", "192.168.1.2", "172.16.0.1", "172.31.255.255", "127.0.0.1", "localhost")) {
      assertEquals(host, companionEndpoint("http://$host:18420").host)
    }
    assertEquals("::1", companionEndpoint("http://[::1]:18420").host)
    for (host in listOf("172.15.255.255", "172.32.0.0", "10.0.0.256", "10.0.1")) {
      assertThrows(host, IllegalArgumentException::class.java) { companionEndpoint("http://$host:18420") }
    }
  }
}
