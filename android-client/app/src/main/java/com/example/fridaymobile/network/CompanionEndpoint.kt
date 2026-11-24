package com.example.fridaymobile.network

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

fun companionEndpoint(raw: String): HttpUrl {
  val input = raw.trim()
  val url = input.toHttpUrlOrNull() ?: throw IllegalArgumentException("Enter the desktop address from FRIDAY's Companion settings.")
  require(url.username.isEmpty() && url.password.isEmpty() && url.query == null && url.fragment == null && url.encodedPath == "/") {
    "Use the desktop's base address without passwords, paths or query parameters."
  }
  val host = url.host
  val labels = host.split('.')
  val pieces = if (labels.size == 4 && labels.all { label ->
      label.isNotEmpty() && label.all { it in '0'..'9' } && (label.toIntOrNull() ?: -1) in 0..255
    }) labels.map { it.toInt() } else emptyList()
  val privateAddress = host == "localhost" || host == "::1" ||
    (pieces.size == 4 && (pieces[0] == 10 || pieces[0] == 127 ||
      (pieces[0] == 192 && pieces[1] == 168) || (pieces[0] == 172 && pieces[1] in 16..31) ||
      (pieces[0] == 100 && pieces[1] in 64..127)))
  require(url.isHttps || privateAddress) { "Use HTTPS, a private local-network address, or the Tailscale address from FRIDAY settings." }
  return url
}
