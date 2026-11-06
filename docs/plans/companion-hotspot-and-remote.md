# Companion hotspot and remote access

Goal: Pair over the laptop hotspot and use the companion outside the house through private Tailscale HTTPS.

1. Verify the hotspot adapter, gateway listener and existing Tailscale state. Use the hotspot address instead of the outbound Wi-Fi address.
2. Configure Tailscale Serve to proxy HTTPS privately to the existing gateway. Preserve pairing and native approval rules. Do not publish a public Funnel.
3. Correct gateway address discovery and document Android connection steps. Add a reusable local setup script and document the laptop/phone requirements.
4. Verify address selection, authentication and HTTPS/WebSocket transport. Update deployed gateway scripts and verify the running desktop address. The existing APK supports HTTPS and does not need rebuilding for this transport.
5. Shut down the managed gateway when its desktop pipe closes. Verify with a real subprocess, then reopen FRIDAY and confirm the new gateway belongs to the running desktop.

Risks: The phone needs Tailscale connected under the same account for remote access. The laptop must remain online and awake with FRIDAY running. Restarting the gateway invalidates existing pairing credentials; coordinate with current device state.
