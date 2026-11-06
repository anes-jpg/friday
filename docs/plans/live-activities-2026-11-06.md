# Live activities — 6 November 2026

Goal: compact command-linked timer and now-playing widgets, sourced through UI MCP.

1. Add durable native timers, deterministic timer commands, and Windows media-session reads/controls. Verify deadline, pause/resume, completion and invalid input against an isolated database.
2. Adapt Watermelon Task Widget Disclosure and Waveform Scrub from their MCP source into separate Timers and Music controls in the title bar. Each opens a floating, anchored popover; opening it must not change the workspace dimensions. Retain compact transport, time display and disclosure; use existing Motion/Lucide/Popover, FRIDAY tokens, 120–180ms transform/opacity transitions and the saved motion preference. Show an explicit idle music panel when no player is available. No demo waveform or pretend playback.
3. Wire typed IPC and a clearly scoped browser timer fallback. Verify command creation, controls, navigation/reload persistence, narrow layout and state changes in the browser.
4. Run typecheck, focused tests, native checks and production build; update continuity notes. Installed EXE stays stale until rebuilt.

Risks: Windows players expose different transport/timeline capabilities; no active session is distinct from an API error. Timers must expire independently of UI mounting and never decrement from a throttled interval. Native completion notifications require the app process to remain running; overdue timers recover on restart.

Sources retrieved through Watermelon MCP: https://ui.watermelon.sh/animated-components/task-widget-disclosure and https://ui.watermelon.sh/animated-components/waveform-scrub. 21st search was used for comparison; source quota was exhausted (0/2), so no 21st music code was retrieved. No new JS dependencies.
