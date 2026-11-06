# Android companion

Goal: Make the existing Android app a paired LAN companion to FRIDAY's Windows executor.

1. Replace the gateway's public pairing secrets and simulated results with expiring in-memory credentials, authenticated previews, device revocation and a private process-pipe bridge.
2. Add desktop start/stop/pairing controls and send companion requests through AgentCore, with isolated companion conversations and the existing approval rules.
3. Make Android connection lifecycle, credentials and request outcomes durable and honest; remove demonstration commands and metrics.
4. Use available on-device Android dictation to prepare editable requests. Keep unsupported phones on typed input. Add authenticated screenshot loading and explicit confirmation previews.
5. Verify gateway access and request routing, Android state transitions, native integration and an installable APK. Exercise an emulator if one is available.

No new application dependencies. Pairing is enabled explicitly from the desktop and lasts for the running gateway session. The gateway communicates with the desktop only through inherited process pipes. LAN transport is intended for a trusted local network; arbitrary cleartext internet endpoints are rejected by the phone.
