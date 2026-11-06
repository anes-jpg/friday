# ADR 023: Hotspot pairing and private remote access

Prefer the active Windows Mobile Hotspot address (192.168.137.1) over the laptop's outbound Wi-Fi address for local pairing. The gateway keeps its existing authenticated listener and private native process bridge.

For use outside the house, use the user's existing Tailscale installation on Windows and Android. Tailscale Serve terminates trusted HTTPS privately inside the tailnet and proxies to http://127.0.0.1:18420. Do not enable a public Funnel or publish the operator gateway on the public internet. The Android client already accepts HTTPS endpoints, so no new Android dependency or cleartext internet exception is needed.

A git-ignored companion-local.json beside the gateway scripts records the private HTTPS URL and the local APK artifact path. It contains no pairing code or token. The gateway advertises the configured HTTPS endpoint after setup; it falls back to the hotspot/local route when no valid private endpoint is configured. Existing pairing expiration, revocation, request ownership and approval rules still apply.

Tailscale is an optional external application, with no new Rust, Python, frontend or Android package. Remote operation requires both devices connected to the same tailnet, and the laptop awake, online and running FRIDAY. The account owner must enable Tailscale Serve before HTTPS can be configured.

The managed gateway exits when its inherited desktop input pipe closes. This prevents an abandoned gateway from keeping the listening port occupied or serving a connection page after the desktop executor has exited. A real subprocess regression covers the pipe closing and clean server shutdown.
