# Google window extraction control

Goal: Make manual extraction visible where the user selects the Google Maps branch.

The previous release rendered Capture selected listing only in FRIDAY's underlying panel. The Google research window had no extraction control and obscured that panel. The running executable was the current repository release, so this repair targets the missing control in the research window.

1. Add an always-visible native Extract selected business action and Ctrl+Shift+E shortcut above Google's content. Preserve Google-only navigation and denial of FRIDAY commands from external pages.
2. Register the request-scoped native action listener before opening Google. Keep manual extraction active after automatic matching stops; accept one result and discard late or cancelled responses. Verify recovery, repeated clicks, and cancellation with asynchronous tests.
3. Run TypeScript, frontend tests, and native checks. Build the no-bundle release, inspect its actual window controls, then commit and push.

Use existing Windows/Tauri menu controls and the existing FRIDAY Button primitive. No dependency or subscription is added. The native menu follows Windows rendering; the in-app controls retain FRIDAY's styling. Google's DOM cannot hide or remove the native action.
