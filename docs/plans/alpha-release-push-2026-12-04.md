# Functional alpha release push — 4 December 2026

Goal: deliver a usable Windows alpha while working toward the user's functional first release within approximately one week. Keep the existing Harness, workspace, creative tools and outside-app Notch scope; prioritize defects in complete user flows over adding optional settings.

1. Harvest the already-running `prep-v3-acceptance-v1` build (session 83795). Preserve its actual result; do not restart a quiet compiler or change embedded inputs mid-build.
2. Reproduce and fix slash-picker draft loss, including oversized-draft recovery. Verify the real ChatTab picker and focused unit regressions; preserve OpenMotion's existing tag behavior.
3. Repair native extension-surface serialization and persistence, hydrate installed packages at startup, and mount enabled inert cards in the Notch. Verify legacy packages, native save/reopen, revision ownership and enable/disable/reload behavior.
4. Run relevant frontend/native checks on the final source, then build normal Windows EXE/installers once. Retain earlier Harness input/Stop evidence under its original source identity; only rerun affected behavior or failures.
5. Inspect actual Windows startup, stable Home/folder/tool/fullscreen navigation and outside-app Notch settings/event behavior. Record physical speech and unsupported pure-hover/focus tests separately from browser/native fixtures. Use the exact shipping binary for final acceptance where supported isolation permits.
6. Commit and push verified coherent checkpoints to GitHub, update continuity notes, and deliver artifact paths with tested flows and known limitations.

Risks: inherited shared changes must be preserved; heavy native compilation previously exhausted memory, so serialize heavy gates. Browser fixtures cannot prove Windows behavior or live-service compatibility. Keep the user's port 1420 and credentials untouched. Do not copy the user's gateway key or claim an alpha from compilation alone.
