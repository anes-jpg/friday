# FRIDAY native event-thread shutdown — 3 December 2026

Goal: close the actual FRIDAY desktop app without a scheduler panic, while
synchronously fencing old authoring/delivery work and retaining its original
join owners.

Evidence: both saved full-app launches exited with `friday_panic.log` reporting
`scheduler/harness.rs:438:29: there is no reactor running`. The native
`RunEvent::ExitRequested` callback synchronously calls both `begin_stop` methods.
Those methods use context-dependent `tokio::spawn`; the event thread has no
entered Tokio runtime. Existing async tests always supplied that context.

Steps:
1. Add synchronous event-thread regression tests for delivery and authoring,
   including retained work and immediate fencing; reproduce the failure.
2. Spawn the two retained join drivers on Tauri's existing native runtime using
   its installed 2.12.1 API. Preserve synchronous sealing and error handling.
3. Run both regression tests and the affected scheduler/service suites, with
   frozen inputs and offline, serial native compilation.
4. Rebuild the actual acceptance executable after all reviewed source changes,
   then repeat normal desktop close/relaunch and inspect the panic log.
5. Continue outstanding Notch/harness acceptance and update continuity with exact
   evidence. The complete harness adoption remains the goal.

Risks: deferring the seal could admit late work; dropping the original handles
could orphan cleanup. Neither is acceptable. The existing acceptance installers
become stale once production source changes and are not distributable.

No dependency, provider, credential, speech, visual-design or user-profile change
is required. Existing user work must remain intact.
