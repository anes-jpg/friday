# ADR 022: Paired Android companion

Decision: Keep one execution authority in the Windows AgentCore. Enable the companion gateway explicitly in desktop settings and connect it to Rust through inherited standard-input/output pipes. Network clients never call a privileged desktop HTTP interface.

Pairing codes expire after five minutes and rotate after use. Credentials are random, stored only as hashes in gateway memory, expire after 24 hours and are revoked on gateway shutdown. Android encrypts its credential with Android Keystore and excludes it from backups. HTTP on private LAN addresses is supported; remote addresses require HTTPS. Each paired phone owns a separate conversation, request identifiers, approvals and undo receipts.

The gateway already depended on FastAPI, Uvicorn, Pillow and psutil. Declare these optional dependencies separately so setup and packaging are repeatable. Add websockets as the explicit transport required by Uvicorn's existing WebSocket gateway. Add httpx only to the gateway test environment for authenticated HTTP/socket checks. No new Rust, Android or frontend dependency is introduced.

On-device Android recognition prepares editable text. Devices without an on-device recognizer use typed input. Audio is not sent to a cloud speech service. Results and approvals come from native run events; disconnected or unavailable execution never produces simulated completion.

Consequences: Pair again after restarting the gateway. The first release is a foreground LAN companion, with authenticated screen previews, text/dictated instructions, real progress, confirmations, cancellation and receipt-specific undo. Background notifications and internet relay are separate future decisions.

30 October setup correction: the Settings repair action installs these existing optional requirements into `companion-runtime` under FRIDAY's app-data directory, using an installed Python to create a virtual environment. It runs only after an explicit click, announces the download, verifies imports and leaves the gateway disabled until the user enables it. Installed builds no longer depend on a developer checkout's `.companion-venv`. Startup keeps bounded stderr diagnostics and distinguishes missing modules from other launch failures instead of always prescribing a requirements installation.
