# Frontend code audit — 7 November 2026

Consolidation note: the completed report is `docs/audits/friday-audit-2026-11-07.md`. Root browser inspection confirmed F14 with screenshots at 1280×720: split Settings clips its provider form/footer and squeezes Voice controls. A further measured 515px route retained a 224px sidebar and only a 66.7px provider detail panel. The final ordinary frontend suite passed 283/283 after earlier load-sensitive timeouts. The three focused red audit regressions below remain defects; no product fix was made. Root completed the report and handoff.

Audit-only review of `master` at `3af2d0210d2e4020a877bc9b6526ebc4fdb87821`. No product code or configuration was changed. Existing handoff, marketing and sound-pack work was preserved. This is the static/state-flow part of the whole-app audit; the parent agent owns rendered layout inspection and the normal frontend suite/build.

Read: root AGENTS.md, FRIDAY continuity skill/current-state, architecture and frontend/OpenUI references, DESIGN.md, no-invented-code, and the current public Web Interface Guidelines. Findings below are concrete behavioral defects, not counts of old TODOs or styling rules.

## Reproducible findings

### F01 — P1 — Studio package import can overwrite a newer draft

- **Location:** `src/surfaces/console/CreativeTab.tsx:22`; document-changing controls at lines 25–30; asynchronous binary imports in `src/lib/creative/archive.ts:39`.
- **Trigger:** On a clean saved Studio project, start importing a package with media. While file/asset I/O is pending, edit the project name, edit its contents, or press New and start a new draft.
- **Evidence:** `importProject` checks the captured `s.dirty` only before `await importCreativeArchive(file)`. On completion it unconditionally replaces `useCreative.document`, sets dirty, and clears undo/redo. The local `busy` flag disables the picker/import/export, but New, project-name input and editor edits do not check it. The store has no import ownership token. Its draft subscription then persists the replacement, so the newer draft has no in-app recovery.
- **Impact:** User edits made during import disappear, including undo history. This is distinct from the correctly guarded HTML import in WebStudio.
- **Confidence:** High, traced across UI/store/archive; native/browser interactive reproduction not performed by this subagent.
- **Fix direction:** Capture document identity/revision before import and recheck at commit, or use store-owned importing state respected by every document-changing control. Do not clear recovery or undo until ownership is validated.

### F02 — P2 — Native push-to-talk uses incompatible clocks

- **Location:** `src/App.tsx:219`, `src/App.tsx:419`.
- **Trigger:** Focus the native app and tap Alt+Shift or Alt+Space (less than 300 ms). DOM keyup arrives while the native shortcut press is recorded.
- **Evidence:** The native shortcut handler records `performance.now()`. The global DOM keyup handler computes `Date.now() - isHoldingPttRef.current`, without the native-window guard used by DOM keydown. The mixed-clock result is many years rather than the tap duration and exceeds the hold threshold.
- **Impact:** A tap intended to leave listening enabled can call `stopVoiceCapture`. Behavior depends on native/DOM release ordering, so it can appear intermittent and differs from the browser-only shortcut path.
- **Confidence:** High source-level race; native event-order reproduction remains necessary.
- **Fix direction:** Use one clock and one event owner per environment; native windows should not process the browser PTT keyup path.

### F03 — P2 — Saving settings discards edits made while the save is pending

- **Location:** `src/lib/settings.ts:98`, `src/lib/settings.ts:104`; editable settings controls in `src/surfaces/console/SettingsTab.tsx:113` onward and save bar at line 174.
- **Trigger:** Save settings, then change a field or type a new credential before the native save reply arrives.
- **Evidence:** Save clones the draft and sends it to IPC, then always assigns `draft: structuredClone(settings), keys: {}`. The form remains editable during `saving`; only footer save/discard are disabled.
- **Impact:** Later edits and newly entered credentials vanish, while the footer says Changes saved.
- **Fresh reproduction:** Focused test starts a deferred real-store save, changes daily cap from 5 to 27 and adds a credential, then resolves the original save. Intended retention assertion failed: received **5**, expected **27**. The response assignment also clears keys.
- **Confidence:** Confirmed with real store and mocked native transport.
- **Fix direction:** Version/compare the submitted snapshot and preserve newer edits/keys; alternatively disable the entire editable fieldset until completion.

### F04 — P2 — Generated Copy buttons execute while rendering, then do nothing when clicked

- **Location:** `src/components/intelligent-ui/IntelligentUIRenderer.tsx:628`, evaluator at lines 263–266, click handler at 636–639.
- **Trigger:** Render `root = Button("Copy", @CopyToClipboard("unrequested replacement"))`.
- **Evidence:** `getProp` evaluates the action during render. `@CopyToClipboard` immediately writes to `navigator.clipboard` and returns `true`. The eventual click handler handles only function/string actions, so the evaluated boolean does nothing. The function branch is also an empty comment.
- **Impact:** Where clipboard permission permits, merely receiving generated UI overwrites the user's clipboard; with stricter permissions the operation fails silently and clicking still does not copy.
- **Fresh reproduction:** `renderToStaticMarkup` of the real renderer called a clipboard spy exactly once without any click. The no-side-effect assertion failed.
- **Confidence:** Confirmed.
- **Fix direction:** Keep action AST unevaluated during render; dispatch the supported action only inside a user event, report write failures, and reject unsupported action forms visibly.

### F05 — P2 — OpenUI math treats repeated operands as reference cycles

- **Location:** `src/components/intelligent-ui/IntelligentUIRenderer.tsx:173` (shared `visitedRefs` across function arguments).
- **Trigger:** `base = 7` followed by `root = Text(@Add(base, base))`.
- **Evidence:** Evaluating the first operand adds `base` to the shared set. The second operand is rejected as a cycle, resolves to null, and converts to zero. The array evaluator correctly clones the visited set per sibling; the function evaluator does not.
- **Impact:** Valid generated calculators, totals, charts and compound expressions can silently show wrong answers.
- **Fresh reproduction:** Real renderer produced `<p ...>7</p>`; expected 14 assertion failed.
- **Confidence:** Confirmed.
- **Fix direction:** Track reference cycles per traversal branch, cloning the visited set for each sibling function argument.

### F06 — P1 — Valid Unicode regex input can freeze the entire UI

- **Location:** `src/surfaces/console/DelphiTab.tsx:86`–88.
- **Trigger:** In Delphi → Regex, use pattern `(?:)`, flags `gu`, and text containing a single emoji such as U+1F600.
- **Evidence:** The synchronous React `useMemo` runs an unbounded `while(reg.exec(...))`. For empty matches it increments `lastIndex` by one UTF-16 code unit. That lands inside a surrogate pair; Unicode regex execution moves back to the preceding code-point boundary and returns the same empty match at index 0 indefinitely.
- **Fresh reproduction:** A safe, six-iteration Node probe of the same execution/advance logic returned `{index:0,lastIndex:0}` on all six iterations. The actual component has no limit, yielding an infinite loop. The app itself was not intentionally frozen.
- **Impact:** A valid utility input blocks rendering and keyboard handling, requiring reload/restart; unsaved non-durable forms can be lost.
- **Confidence:** Confirmed algorithmic reproduction.
- **Fix direction:** Advance empty matches by Unicode code point when unicode/unicodeSets is active. Move arbitrary regex execution out of the UI thread and apply a bounded execution/match budget to cover catastrophic backtracking too.

### F07 — P2 — Quick Capture loses edits during save/read operations

- **Location:** `src/components/work/QuickCapture.tsx:42`–52, editable fields at 73–75.
- **Trigger:** Start Save to inbox/Create task and continue typing in the preview before durable save completes. Similarly, type new text while Read webpage is in flight.
- **Evidence:** `persist()` captures the current record, then awaits storage. Save subsequently assigns `draft: {}, captureOpen: false` regardless of intervening edits. Inputs stay enabled while `busy`. Read helpers merge their late results into whichever draft is current, also without an input-generation check.
- **Impact:** Text the user just entered is neither in the saved capture nor the surviving draft.
- **Confidence:** High source-level finding; focused UI/transport-delay reproduction recommended.
- **Fix direction:** Freeze editable controls for snapshot operations, or retain later draft versions and validate extraction ownership before applying returned text.

### F08 — P2 — File attachments can land in a different project's next request

- **Location:** `src/lib/workbench-files.ts:30`–32 and 38–42; native multi-drop loop at `src/components/workbench/WorkbenchShell.tsx:74`.
- **Trigger:** Attach/drop a text file, then switch project/thread while file reading or capture persistence is pending.
- **Evidence:** Both native/browser attachment helpers read `contextProjectId` only after file I/O. They then select the source in global `selectedSourceIds` after saving, without checking that the originating context remains current. The native multi-file loop also re-reads active project for each successive file.
- **Impact:** Material intended for A is assigned/selected for B and may be sent with B's next instruction. This violates the explicit request-ownership rule in the continuity instructions.
- **Confidence:** High source-level race; delay-injected test recommended.
- **Fix direction:** Capture origin project/thread at event start. Persist under that owner and attach to that owner's selection, or require explicit continuation if the visible context changed.

### F09 — P2 — Studio's advertised conflict recovery has no usable exit

- **Location:** `src/lib/creative/storage.ts:45`, `src/lib/creative/store.ts:14`–15, `src/surfaces/console/CreativeTab.tsx:21`.
- **Trigger:** Save a stale revision (e.g. the same browser document changed in another window), then follow “Export your draft before reopening it.”
- **Evidence:** Conflicting save rejects and leaves dirty true. Export only downloads the archive; it neither acknowledges an exported version nor offers discard. `open`, `create` and import still reject every dirty document. Hydration restores the dirty recovery record. There is no visible discard/reload/fork-save path in the Studio toolbar.
- **Impact:** Export protects a copy, but the user still cannot reopen the newest revision or work on another Studio project through the UI.
- **Confidence:** High state-flow finding.
- **Fix direction:** Provide explicit export-and-reload/discard or Save as new recovery, keeping confirmation and original recovery data until the replacement is deliberate.

### F10 — P2 — Generated flashcards and table sorting are mouse-only

- **Location:** `src/components/intelligent-ui/primitives/InteractiveWidgets.tsx:20`–22 and 143–146; segmented selection state at `primitives/Controls.tsx:112`–120.
- **Trigger:** Navigate a generated flashcard/table using Tab and Enter/Space with no mouse; use a screen reader to identify the selected segment.
- **Evidence:** Flashcard is a clickable div with no role, tabIndex or keyboard handler. Table headers attach onClick directly to th, with no button/keyboard interaction or aria-sort. Segments are native buttons but omit aria-pressed/selected state.
- **Impact:** Keyboard users cannot reveal answers or sort data, and assistive technology cannot reliably identify active segments/sort state.
- **Confidence:** Confirmed DOM semantics from source.
- **Fix direction:** Use native button interactions with focus styling and expose expanded/pressed/sort semantics; avoid duplicate reading of both card faces.

### F11 — P2 — JWT decoder corrupts Unicode payloads and rejects base64url variants

- **Location:** `src/surfaces/console/DelphiTab.tsx:109`–110.
- **Trigger:** Paste a valid JWT whose base64url segments contain `-`/`_`, or whose JSON claims contain UTF-8 non-ASCII text.
- **Evidence:** The decoder calls `JSON.parse(atob(segment))` directly. atob accepts base64 rather than normalizing base64url and returns binary characters rather than decoding UTF-8.
- **Impact:** Valid tokens can be reported as invalid; valid Unicode claims can display mojibake.
- **Confidence:** High deterministic API mismatch; browser fixture not run.
- **Fix direction:** Normalize base64url and decode resulting bytes with UTF-8 before JSON parsing. Keep decoding clearly separate from signature verification.

### F12 — P3 — Empty code searches retain the previous result detail

- **Location:** `src/surfaces/console/BeastTab.tsx:53`–61 and 79–80.
- **Trigger:** Run a successful code search, then a query returning no results; similarly chunk an empty file after a nonempty file.
- **Evidence:** Result arrays are replaced, but selectedResult/selectedChunk are only updated when the new array is nonempty. Previous detail state is not cleared on successful empty results.
- **Impact:** The detail panel displays code from the previous query while the current list is empty, which can mislead inspection/copying.
- **Confidence:** High source-level finding.
- **Fix direction:** Set selection to the new first result or null on every completed request; use request generations if multiple searches can overlap.

### F13 — P1 — “Stop everything” leaves execution active; panic says automations paused without pausing them

- **Location:** `src/surfaces/palette/commands.ts:54`, `src/lib/store.ts:1288`, `src/App.tsx:338`–339; native corroboration `src-tauri/src/lib.rs:149`–153.
- **Trigger:** During a long-running instruction select Stop everything from the command palette. Separately, press Ctrl+Alt+Shift+F while a recurring automation is enabled.
- **Evidence:** Palette calls `killSwitch`, which resets frontend/mic state and calls `stopNativeVoice`. That invokes native `barge_in`, whose implementation only stops the phrase bank and microphone. It does not cancel agent runs or schedulers. Unlike `cancelActiveExecution` at store line 103, the palette path does not mark the frontend PendingRequest cancelled or cancel its run ID. The panic keyboard path does call cancelActiveExecution, but only for the visible request and with no automation pause call; it immediately displays “turns cancelled, automations paused.”
- **Impact:** The prominent stop command can leave tool execution running while the UI appears idle. The panic message can falsely reassure a user that future scheduled work has been paused.
- **Confidence:** High, frontend and native implementation traced; real destructive execution was not triggered.
- **Fix direction:** Route both controls through a single explicit stop-all operation that cancels all owned runs and actually pauses the intended automations; report completed cancellation/pause outcomes rather than an unconditional alert. Preserve interruption receipts for work already committed.

### F14 — P2 — Settings responds to window width, not its actual workbench pane

- **Location:** `src/styles/workspace.css:55`, 88, 103 and 106–128; `src/styles/operator-refinement.css:59`, 69, 72; `src/styles/project-workspace.css:163`.
- **Trigger:** Keep the window at 1280px or wider, open a file beside Settings and leave the AI work dock open, producing a Settings pane roughly 400–600px wide. Inspect Providers and each other category.
- **Evidence:** Sidebar retains `flex: 0 0 224px`; its later 192px width does not replace flex-basis. Provider grid remains `160px minmax(0,640px)`. The one-column/rail adaptations are viewport media queries at 800/950px, so they do not fire for a narrow pane inside a wide window. Settings rows retain their two-column labels/controls, save footer lacks wrapping at wide viewport, and Diagnostics has a minimum 120px label column. `workbench.css:67` already supplies a workspace-route container but Settings has no corresponding container rules.
- **Impact:** Providers can leave almost no width for the detail form; other categories retain squeezed side-by-side controls and an overflowing footer even when the rest of the app fits. Inner clipping may be missed by document-wide overflow tests.
- **Confidence:** Confirmed by parent browser screenshots and bounds. See the consolidation note and primary report for the final evidence.
- **Fix direction:** Adapt Settings sidebar/provider grid/form rows/save bar to workspace-route width and test each category with split/dock at desktop window sizes. Preserve the existing separate bounded Providers scrollers.

### F15 — P2 — A connection test can report success under a different provider

- **Location:** `src/surfaces/console/SettingsTab.tsx:72`–79, provider selection at 108 and editable details at 113–125.
- **Trigger:** Start Test connection for provider A, then select B or edit A's endpoint/model before the reply arrives.
- **Evidence:** The asynchronous test captures one profile and unconditionally sets the shared `connection` state after IPC. Selecting/editing clears the current result, but there is no test generation/profile identity check. Only the Test connection button is disabled by `testing`; profile changes remain possible.
- **Impact:** A result for the previous endpoint appears inside the current provider panel and can be mistaken for validation of the new configuration.
- **Confidence:** High source-level race.
- **Fix direction:** Associate test results with a profile/configuration snapshot; ignore stale replies or show which tested configuration produced them.

## Verification

Created only audit scratch files:

- `scratch/audit-2026-11-07/frontend-repro.test.ts`
- `scratch/audit-2026-11-07/vitest.frontend.config.ts`
- this report.

Command: `pnpm exec vitest run --config scratch/audit-2026-11-07/vitest.frontend.config.ts --reporter verbose`.

Result: **exit 1, 3/3 intended-behavior assertions failed** (settings edit preservation, no clipboard side effect on render, repeated arithmetic operand). These are deliberate red audit regressions, not claims that the normal project suite fails. Duration 55.93s (51.19s collection under concurrent machine load); no paid model calls or package installs. Existing tests supplied the real-store/mock transport and server-render techniques.

Safe regex probe: six bounded iterations of Delphi's exact RegExp.exec/lastIndex advance logic, `(?:)` / `gu` / U+1F600, returned the same zero-length match six times. No app-freezing test was run.

## Coverage and declared limitations

- **Shell/voice:** reviewed App initialization, global/native shortcut handlers, route ownership, workbench mounting, run state/cancellation and voice contract. The Orb core draws once and starts rAF only when `!paused && state !== "base"` (`orb-core.ts:429`); FridayOrb sets idle paused. No idle Orb loop defect established.
- **Chat/request flow:** reviewed sendChatMessage ownership, captured project/thread/source IDs, event acceptance, response insertion and visible-request gating. Normal main response ownership has explicit guards; file attachment and capture helpers are weaker, as identified above.
- **Workbench:** inspected durable tabs/drafts, storage-failure messaging, dirty-close/reopen logic, pane movement, file/media/data rendering, native/browser import, reviewed save/readback and native drag-drop coordinates. Stale-file checking occurs before review; parent/backend should verify protection against a subsequent external edit between staging and approval because fs.write is sent only path/content.
- **Creative suite:** inspected all five editors, store, schema, archive/storage, motion resources and scene lifecycle. Three uses on-demand rendering and disposal; motion/video playback clean up rAF when stopped/unmounted and stop on document hiding. Snapshot-based regular save protects edits during save. Package import is the exception.
- **OpenUI:** inspected parser/recovery/state interfaces, renderer/evaluator and primitives. In-process interactive state bounded to 24 source entries is an explicitly documented limitation, not durable reload state. Error boundaries and source access keep render failures local. Clipboard side effects, math, and keyboard gaps are defects.
- **Projects/daily work:** inspected ProjectWorkspace setup/send, ProjectSetup validation/dirty close, BuilderStudio and QuickCapture. ProjectSetup disables its fieldset while submitting, unlike Settings/QuickCapture. Builder's starter blocks identify themselves as placeholder structure and are source references, not a claim of completed websites.
- **Extensions/MCP/settings:** inspected schemas, imports, store mutation/revision logic and McpSection setup/registry/read/call UI. MCP explicitly declares native execution, no OAuth/custom headers or automatic package installation. Registry stale replies use request generations; MCP store snapshots reject older revisions. These boundaries are documented, not regressions.
- **Other routes:** sampled Browser, Review, Monitor, Code Search, Delphi and console/navigation wiring. Parent audits rendered route layouts; backend agent establishes actual native tool behavior. No claim that this static review proves every native route works. The suspected camera-focus recording interruption was disproved: `MonitorTab.tsx:18` disconnects an unmounted preview, but `monitoring.ts:117` explicitly returns while that source has a recorder. Focusing one camera pauses other nonrecording previews; active recordings survive. Do not report that preliminary suspicion as a defect.
- **Declared creative scope:** Nodes asks one reviewed step and requires manual paste/accept; no automatic whole-graph execution or model-output application. Web exports a standalone index.html and does not publish. 3D accepts embedded GLB with documented bounds. Video is an OpenCut Classic adaptation with 64 clips, 1–120s, local files up to 32 MB, WebM export, and excludes full upstream effects/masks/retiming/cloud/plugins. These are explicit unfinished-scope items in `docs/creative-suite.md`, not accidentally broken controls.
- **Declared desktop scope:** Browser preview cannot execute Windows tools/MCP/local voice; the Listening settings explicitly says real wake-word detection is unavailable. Terminal sessions use reviewed command runs, not an interactive PTY. No unsupported capability was promoted as proven in this audit.

No screenshots or native runtime evidence were created by this subagent; those remain with the root audit. No production fixes, dependency changes, commit, push, publication or installer work occurred.

## Bounded design-law and unfinished-control addendum

### F16 — P2 — Live utility and generated UI surfaces break the activity-color and motion contract

- **Active locations:** `src/surfaces/console/BenchoWatermelonPrimitives.tsx:164`, 186–192; used by Delphi JSON panels at `DelphiTab.tsx:163,206` and Audit at `AuditTab.tsx:80,151`. Generated widgets at `src/components/intelligent-ui/primitives/InteractiveWidgets.tsx:25,32,53,58,84–86` are rendered by `IntelligentUIRenderer.tsx:831,838` and appear in chat via `ChatTab.tsx:376,417`.
- **Evidence:** WatermelonBentoCard defaults to violet `rgba(139, 92, 246, 0.12)` and follows pointer movement with a 480px radial gradient applied through an inline style. Its opacity transition is 300ms. This is actual application chrome outside the 40px Orb, and hovering an idle utility does not represent FRIDAY doing work. Flashcard uses a 500ms transform transition, violet static category/answer/Verified decoration, and Celebration keeps violet completion chrome with an unconditional `animate-spin` after work is complete. Table rows at `InteractiveWidgets.tsx:160` and completed tool-call controls at `ChatTab.tsx:73` animate colors rather than only transform/opacity. These classes do not declare the prescribed Friday easing.
- **Impact:** Activity color and continuous movement no longer reliably mean ongoing operator work; the shared surfaces also exceed the 120–220ms transition rule and the no-inline-style/no-gradient rules. This is a concrete grouped compliance finding, not a claim of measured sub-60fps performance.
- **Scope checks:** The global reduced-motion rules in `theme.css:291,443` and `workspace-polish.css:169–171` exist, so no blanket missing reduced-motion fallback is alleged. The 180ms chat-history override at `interaction-polish.css:53` applies to the separate history sidebar (`ChatHistorySidebar.tsx:385`), not the message widgets. Unreferenced SpotlightCard/MotionCard/HUDInspector components were excluded. Exported website/video art, halftone textures/masks, and selected navigation/focus states allowed by DESIGN.md were excluded.
- **Fix direction:** Apply the existing neutral surfaces and Friday timing/easing tokens to these mounted components, remove idle decorative violet/gradients and completion spinners, and preserve a visible completion result without activity styling.
- **Confidence:** High source-level compliance finding; actual computed-style/performance measurement was outside this short pass.

### F17 — P2 — Utility editors lack programmatic labels and Settings search suppresses keyboard focus

- **Locations:** `src/surfaces/console/DelphiTab.tsx:281–286,423–439`; `src/styles/workspace.css:58` with `SettingsTab.tsx:94`.
- **Evidence:** Delphi's Test Payload, Original Buffer and Modified Buffer editors place visual titles in sibling spans, with no wrapping label, htmlFor/id, aria-label or aria-labelledby. The two Diff textareas are therefore indistinguishable unnamed editors to assistive technology. Regex pattern/flags and JSON/JWT fields also rely on placeholder text instead of associated labels. Settings search does have an accessible name, but `.settings-search input { outline: none }` has greater specificity than the global `*:focus-visible` rule at `theme.css:408` and there is no replacement focus rule on this field or its wrapper in the loaded workspace styles.
- **Impact:** Keyboard users can lose track of Settings-search focus, and screen-reader users cannot reliably identify the input/output role of the utility text buffers. This supplements the mouse-only generated widgets in F10.
- **Fix direction:** Associate the visible utility labels with their controls and restore a visible focus indicator for the Settings search input or wrapper.
- **Confidence:** High source/selector evidence; browser accessibility tree/focus screenshot would provide final runtime corroboration.

### Substantive unfinished controls found in this pass

- The generated OpenUI Button action dispatcher at `IntelligentUIRenderer.tsx:636–639` has an empty function-action branch (`// Execute`); only a literal string starting with `$` is handled. This is the same incomplete action path proven for clipboard in F04, not an additional independent finding. Other advertised generated action forms need an explicit supported contract and dispatcher or a disabled/unsupported state.
- The misleading Stop everything/panic actions remain the substantive shell wiring gap in F13.
- No additional enabled empty-handler control was established in the bounded search. The three empty music transport handlers at `LiveActivities.tsx:110` are explicitly disabled in the no-active-track fallback, whose text explains the native/player requirement; the active-media branch renders MusicWidget. Do not list these honest disabled controls as broken playback. The old console-toggle shortcut no-ops are explained by the dashboard being always visible. Previously documented creative/native/browser capability limits remain limitations rather than falsely working controls.

This addendum used source inspection only and changed only this ignored audit report. No new tests or dependency/provider calls were needed.
