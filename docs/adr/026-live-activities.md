# 026 — Native timers and Windows now playing

Use the existing SQLite database for deadline-based timers and the existing `windows` 0.58 crate's `Media_Control` feature for Windows media sessions. This adds generated API bindings, not a new package. The existing notification plugin delivers timer completion while FRIDAY runs. Persist deadlines and paused remaining time; complete overdue timers on restart. Limit active/retained timers to eight and duration to 24 hours.

Use the existing tool registry and local intent pipeline for timer creation and media commands. Widget controls target exact timer/session IDs. Read playback capabilities before offering controls; never simulate playback or infer a track from assistant prose. Browser preview supports local timers only and cannot read Windows media sessions. Poll visible UI at bounded intervals; no idle animation loops. No provider credentials or media services are introduced.
