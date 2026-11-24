# ADR 038: Windows app inventory and recorded conversation actions

Date: 11 November 2026
Status: accepted for source implementation

Specific open-window rows use `window.focus_exact` with their HWND and PID. Native execution rechecks that exact identity and the resulting foreground window; duplicate titles never fall back to substring matching. Existing query-based focus remains available for ordinary voice requests.

The user requested both online connectors and installed Windows app support. Use Windows StartLayout's actual `Get-StartApps` inventory instead of curated examples. The new read-only inventory command and Green `app.list` expose bounded names/AppIDs; Amber `app.open` rechecks exact membership at execution and passes the identifier as one argument to Explorer's AppsFolder shell namespace. It never interpolates an identifier into a shell script, installs apps or infers account/API access. The result says dispatched; Windows accepting a request does not prove the app became ready. Existing native window tools remain the desktop control path.

Conversation tool timelines use a bounded read model joining persisted assistant message IDs, run IDs and the same thread. Queued, failed, cancelled and uncertain outcomes remain distinct. No call duration, timestamp, success or undo action is invented when the stored record lacks it. Native server `isError` results are recorded as failed, while host-only protocol `_meta` is excluded from model evidence and retained in the original host result. Structured application data is preserved.

No new dependencies, database migration or external-account actions are required. Plugin authoring edits declarative commands only; existing native tool/schema validation and reviewed execution remain authoritative. Browser fixtures are explicitly test-only and cannot prove native discovery, transport or app launch.
