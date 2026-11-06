# Workspace shell and intelligent UI

Goal: make files, conversations, AI work, extensions, and generated UI usable together in the existing FRIDAY shell.

1. Add a versioned workspace session for tabs, split orientation, panel selection, layouts, and recoverable drafts. Verify restoration, close/reopen, and project isolation.
2. Connect the project explorer, text/media viewers, drag/drop, context attachment, file editing and review to native file operations. Verify writes retain approval/receipt handling and stale reads cannot replace newer selections.
3. Add a persistent right work panel, background run list, context/changes/terminal tabs, quick open, and status bar. Verify live state and responsive layouts.
4. Implement extension package validation, local/repository import, installed management, a source-backed catalog, and runtime skill context. Verify invalid packages, persistence, and enable/disable behavior. No arbitrary install scripts.
5. Reproduce and contain custom OpenUI failures, preserve source and working content, support side-pane opening, then run type checks, regression tests, production/native checks, and visual interaction checks.

Risks: existing uncommitted work must be preserved; session restoration must not lose drafts or replay actions; plugin capability declarations must not imply permissions that the runtime does not enforce; malformed generated UI must remain confined to its own surface.

Design: preserve Atmospheric Halftone OS, neutral static chrome, violet for live activity, 16px panel/8px control radii, and transform/opacity transitions only. Reuse installed shadcn controls. No dependency additions planned.
