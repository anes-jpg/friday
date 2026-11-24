# Native runtime audit — 7 November 2026

Scope: audit only. Reviewed live Rust entrypoints/callers in `src-tauri/src`, with relevant frontend callers for ownership, provider selection and speech. No application source fixes, installer launches, real-provider requests, third-party MCP connections, microphone capture, user-file mutations or user-database changes were made. Root `AGENTS.md`, continuity/current-state, architecture, native runtime, voice and commands references were read. Historical handoff evidence was not treated as fresh verification.

## Actionable findings

### N1 — P1: Creating a project can overwrite an existing repository without a diff or recovery

- Location at audit baseline: `src-tauri/src/tools/scaffold.rs:213-229`, `:265-270`, `:297-319`; registered direct IPC `src-tauri/src/lib.rs:1661-1667` and model tool `project.scaffold`. Correction from the repair trace: `src/lib/workflow.ts:256-272` is a legacy helper with no live UI caller; current Projects uses `createDurableProject`.
- Trigger: create a project using a target/name that already resolves to a populated directory (including reusing a prior project name). The builder only creates the directory if absent, then unconditionally uses `fs::write` for package.json, tsconfig.json, README, .gitignore and source files.
- Impact: existing work is replaced. This direct IPC bypasses reviewed `fs.write` previews, stale-content checks and inverse receipts. The tool variant is Amber but only previews its arguments, not overwritten contents. `project_name` is also joined without a leaf-name/path-containment check.
- Fix direction: reject existing destinations for new-project creation and validate the resolved target/name. If intentional merge/overwrite is supported later, stage each change through the existing diff/approval/receipt path. The unused legacy frontend helper catches errors and continues; do not reintroduce it without proper failure propagation.
- Confidence: high, static end-to-end trace. No destructive reproduction was run.
- Subsequent status: repaired with an isolated failing-then-passing overwrite regression and nine passing scaffold tests; see [repairs](C:/Users/anesx/Desktop/friday/docs/audits/2026-11-07/repairs.md). Existing folders, including empty folders, are refused.

### N2 — P1: Truncated Chat Completions streams are accepted as successful text/tool calls

- Location: `src-tauri/src/providers/glm.rs:515-525`, `:588-620`, `:714`; malformed-argument repair `:64-120`.
- Trigger: provider disconnects or errors after emitting some text or part of a tool call, before the complete response. The stream read error is logged and breaks the loop; EOF has the same path. There is no required terminal marker/finish reason. Accumulated calls are finalized and malformed JSON is closed automatically.
- Impact: partial answers appear complete. A partial `fs_write` content string can be repaired into valid arguments and staged as an actionable file replacement. The connection error is lost, and the router cannot fail/fallback correctly. The Responses adapter already has stricter truncation handling; passing Responses tests does not cover this path.
- Fix direction: require a valid completion boundary, return transport/truncation errors, and reject incomplete tool arguments instead of inventing closing content. Add an isolated Chat Completions fixture that disconnects after one event and after a partial argument string.
- Confidence: high, control-flow proof. A standalone scratch provider probe was prepared but its offline dependency build was stopped to avoid audit resource contention, so it is not claimed as executed evidence.

### N3 — P1: Piper stop cannot cancel in-progress native synthesis

- Location: `src-tauri/src/lib.rs:684-692`; `src-tauri/src/voice/piper.rs:296-318`, `:345`, `:360-363`.
- Trigger: speak through native Piper, then request stop/barge-in while `generate_with_config` is running. `piper_speak` holds `state.piper.lock().await` while the synchronous `engine.speak` performs inference. `piper_stop` needs the same lock before it can set the cancellation token.
- Impact: the cancellation callback cannot observe a stop until synthesis completes, contradicting the <=200 ms barge-in requirement. Audio may start immediately before the queued stop acquires the lock. Live frontend calls are `src/lib/voice.ts:400-405` and `:312-314`, through `src/lib/piper.ts:72`/`:130`.
- Fix direction: expose a cancellation handle independently of the synthesis mutex and run blocking inference outside the async executor; cancel the current generation and use generation ownership for playback handoff.
- Confidence: high, lock-order proof. Hardware latency/actual audio were not measured. Separate from the frontend PTT clock mismatch. Also note `barge_in` at `lib.rs:149-153` stops phrase-bank audio/capture only, not Piper or agent runs; parent frontend audit owns the “Stop everything” caller issue.

### N4 — P2: A project cannot use a saved nonactive provider unless it is also enabled as fallback

- Location: `src-tauri/src/settings.rs:106-112`; `src-tauri/src/agent/runs.rs:198-204`; `src-tauri/src/providers/router.rs:86-100`, `:133-137`.
- Trigger: add two saved providers, leave A globally active, leave B's fallback toggle off, then choose B for a project and submit a model-backed request. `ProjectWorkspace.tsx:124` sends the project's provider ID.
- Impact: B is stored in the runtime as `NoTraffic`. The captured router sets B's `is_active` flag and retains only B but never changes that status. Candidate selection filters it out, producing `No AI models available in fleet` even if B's connection test succeeds. The provider setup check also reads the global provider/key before this pinned router executes, which can produce misleading missing-key guidance for a valid alternate profile.
- Fix direction: explicit request selection must make the selected configured profile eligible without changing global/fallback preferences; provider/key/locality checks must use the captured selected profile.
- Confidence: high, data-flow proof. Existing router test does not cover `NoTraffic` explicit selection.

### N5 — P2: Approved model-generated plans end the request instead of resuming the requested task

- Location: `src-tauri/src/agent/loop_legacy.rs:2025-2087` (returns pending plan); `src-tauri/src/agent/runs.rs:158-165` (post-approval completion).
- Trigger: a freeform task requires tools whose later arguments depend on earlier output, e.g. read source, edit it, then run its checks. The reasoning loop returns a pending write plan. On confirmation, only that plan's calls run; the non-routine branch synthesizes receipts and calls `finish_request` with no pending plan.
- Impact: the run is marked completed and removed after the approved write. The model never receives the new tool results and cannot perform the still-requested checks or subsequent steps. Routine Prompt steps have the related issue: approved tools advance to the next routine step without resuming that prompt's reasoning.
- Fix direction: persist a continuation of the model loop/messages before approval, feed confirmed tool results back into it, and finish only after the model returns a final answer or the user cancels. Explicit one-tool requests can retain their simpler completion path.
- Confidence: high, control-flow proof. Existing reviewed-write tests intentionally exercise one-tool requests and do not establish multi-step continuation.

### N6 — P2: Preview construction errors leave runs active and can strand companion requests

- Location: `src-tauri/src/agent/runs.rs:255-258`, `:315-318`; companion dependency `src-tauri/src/companion.rs:318-329`.
- Trigger: stage `fs.write` for an existing binary/non-UTF8 file or a file >16 MB, or encounter a file read error during preview. `finish_request` is already in its `Ok` branch, writes the assistant record, then uses `action_preview(...)?`.
- Impact: it returns an error without emitting Failed, removing the active RunContext or resolving the staged action. Durable history remains running. Companion intentionally assumes an existing run will emit a terminal event, so this path emits neither a synthetic failure nor a native terminal event and leaves the phone request busy.
- Fix direction: funnel every failure after run creation (including preview/persistence errors) through terminalization and cleanup; retain uncertainty only for actions that actually began. Add a binary/oversize preview regression checking the terminal event and run-map removal.
- Confidence: high, error-propagation proof; shared with companion auditor for downstream impact.

### N7 — P2: Project Git/code inspections use the application's working directory

- Location: `src-tauri/src/agent/local_actions.rs:70-71`; `src-tauri/src/tools/mod.rs:2141`, `:2160`, `:2529-2534`.
- Trigger: select an attached project and ask “git status”/“what branch am I on?”, or request `code.search`, `code.symbols` or relative `code.chunk`.
- Impact: deterministic Git routing (`loop_legacy.rs:263-265`) discovers `.` and code searchers are built on `.`; they ignore captured `RunContext.project_root`. Development can report FRIDAY's own repository while the project panel names another project. Installed builds commonly report no repository or inspect the installation directory. Relative `code.chunk` similarly reads the wrong location. Writes and project shell commands already use the captured root, making the discrepancy particularly misleading.
- Fix direction: consistently use the captured project root (and resolve relative paths through the same helper) for all project code/Git inspections; reject missing project scope when needed. Test two scratch repositories with different branch names/content.
- Confidence: high, caller/root trace; no real project mutation.

### N8 — P2: Two memory saves in one second overwrite the first fact

- Location: `src-tauri/src/tools/mod.rs:2048-2064`; `src-tauri/src/memory/facts.rs:236`; `src-tauri/src/memory/db.rs:741-754`.
- Trigger: a model emits two `memory.save` calls in the same second, or two fact extractions receive the same second-based ID. IDs are `fact-{now_sec}`; database insertion uses `INSERT OR REPLACE` on the ID.
- Impact: the second fact replaces the first while both operations claim saved. Tool memory saving also ignores `db.insert_fact` errors and still returns status=saved, so disk/transaction failures are falsely acknowledged.
- Fix direction: use UUID IDs and propagate storage errors before producing a saved result; retain intentional fact edits as an explicit update path. Add a deterministic same-timestamp pair test and a write-error test.
- Confidence: high, identity/SQL proof. Existing memory tests exercise persistence/invalidation but do not cover same-second collisions or ignored tool write errors.

### N9 — P2: Editing an MCP connection to a different host silently retains its old bearer secret

- Location: `src-tauri/src/mcp_host/commands.rs:39-61`; delivery `src-tauri/src/mcp_host/mod.rs:270-273`; frontend `src/components/extensions/McpSection.tsx:101-108`.
- Trigger: disconnect an HTTP server with saved credentials, edit its URL to another host, leave the optional replacement checkbox off, save, and connect. Frontend supplies `secrets: null`; native reuses the prior credential reference without checking endpoint identity.
- Impact: the old host's stored bearer token is sent in Authorization to the newly entered host. Provider settings explicitly guard analogous endpoint/key reuse (`settings.rs:161-166`), but MCP does not.
- Fix direction: bind secrets to transport/endpoint origin and require an explicit replace/remove/reuse choice when that identity changes. Same-origin path edits need not force a new key if intended.
- Confidence: high for transmission path; medium for severity because user edits the endpoint deliberately. No credential access or external connection was performed.

### N10 — P1: A leading-space path previews one file and writes another

Subsequent status: repaired using a shared resolver with an explicit captured project root. A failing-then-passing regression covers exact preview, stale rejection, execution and undo; see [repairs](C:/Users/anesx/Desktop/friday/docs/audits/2026-11-07/repairs.md).

- Location: `src-tauri/src/agent/runs.rs:301-306`, `:314-322`, `:123-127`; execution resolver `src-tauri/src/tools/mod.rs:830-838`, `:2011-2025`.
- Trigger: an owned project run stages `fs.write` with `path: " file.txt"` (a leading space), while `file.txt` exists and ` file.txt` does not. `planned_path` joins the raw path without trimming. The actual write and inverse resolver join `raw.trim()`.
- Impact: preview shows creation of the leading-space filename and the confirm check compares that nonexistent path, but execution overwrites the existing unspaced filename. The promised preview/target/stale protection is bypassed by differing normalization; an inverse is prepared for the actual target, but the user did not see its replaced contents in the diff.
- Fix direction: resolve the exact target once with one canonical helper and store it in the staged operation used by preview, preimage comparison, execution and receipt. At minimum eliminate the raw/trim discrepancy and reject ambiguous path input. Add a scratch-directory regression with distinct leading-space/unspaced filenames.
- Confidence: high, exact divergent-path proof; no user file was written.

## Fresh verification

- `./src-tauri/test-native.ps1 -Filter runs`: passed; Cargo test profile finished in 1m25s, helper embedded the Common Controls v6 manifest; 9 passed, 163 filtered, 2.57s. Includes native owned approval/cancellation, routine failures, scratch Git/write/diff/stale-content/undo and companion ownership.
- Actual emitted test executable: `src-tauri/target/debug/deps/friday_lib-bcccfe93ff98bc5a.exe`; `--list` returned 172 tests.
- Direct focused batches against that executable: `providers::` 12 passed (0.29s); `memory::` 20 passed (0.80s); `creative_commands::` 4 passed (4.67s); `scheduler::` 5 passed (1.75s); `business_` 5 passed (0.58s); `extensions::` 2 passed (1.11s); `live_activities::` 3 passed (0.95s).
- `mcp_host::`: initial sandbox run passed validation, unowned-call rejection and fragmented stdio/cancellation; HTTP handshake test timed out waiting for connected state at tests.rs:147. The exact HTTP test rerun with normal Windows certificate-store access passed (4.87s). Report this as an environment boundary, not a confirmed MCP product failure. All 4 MCP tests have passing evidence across those runs.
- The above batches cover 62 distinct native tests (some memory run tests repeat in the `runs` filter). The whole suite was not run because it includes real clipboard/media actuation and desktop/scaffolding tests unsuitable for this audit boundary.
- Approximately 89.9 GB free on C: was observed before the native build. CIM memory reading was denied by the sandbox; no memory availability claim is made.
- Ignored scratch `native-probe/` imports the real provider files for local-fixture reproductions, uses existing dependency versions, and makes no tool calls. Its offline build was interrupted to avoid resource contention. It is diagnostic scaffolding, not passing evidence or a product change.

## Coverage and declared limitations

- **Deep paths:** native request capture, tool staging/approval/cancellation/finalization, inverse receipts, tool dispatch/file/shell roots, global and per-project provider profiles, Chat/Responses adapters, MCP configuration/secrets/transports/session binding, STT child protocol, Piper synthesis/playback, workspace/creative save and ownership checks, scheduler action allowlist, selected-business/public URL validation, isolated browser session identity, code/Git/scaffold entrypoints, memory ID/persistence behavior.
- **Supplementary inventory/source review:** startup command wiring/capability labels, daily work and learned-routine validation, hardware/process/telemetry restrictions, private Python MCP bridge, code review helpers, local semantic actions, speech normalization/discovery/wake-word stubs. This is broad coverage, not a claim that every code path executed.
- **Declared simulations/unavailable features:** Iron Legion workers return explicitly labelled simulation text; wake-word capture reports unavailable; spatial/parts of telemetry and automation are disclosed as demonstration/placeholder behavior; legacy native UIA actuation rejects unavailable operations. Do not count these as newly discovered crashes or silent successful actions.
- **Optional stack:** `HarnessKernel::boot` can initialize the private Python MCP bridge but has no active call site in the startup path. Default `code.sandbox` uses a Red-reviewed unrestricted local Python fallback; the prompt acknowledges local runtime. It is not actual isolation and should be described accordingly, but this audit does not claim an unapproved sandbox escape.
- **Creative management gap:** native storage has a hard 100-document limit and 128 stored assets/document; there is no native delete/garbage-collection command. The message to export an existing project does not free a document slot. Treat the declared cap and missing storage management as unfinished product scope; no data was removed.
- **Telemetry accuracy gap:** routed TTFT is computed as `(total_ms / 3).max(50)` (`providers/router.rs:241-242`), and the main reasoning loop supplies no-op streaming callbacks. UI/provider metrics and constitutional perceived latency budgets are therefore not validated by these tests. Avoid reporting derived TTFT as a measured first-token latency.
- **Unverified:** microphone accuracy, non-ASCII STT end-to-end, audible output, generation-overlap playback races, measured barge-in/voice latency, native drag/drop and dialogs, Windows process-tree cancellation, live third-party MCP/OAuth, installed-package behavior. Companion auditor has a separate concrete Windows UTF-8 STT pipe finding; parent frontend auditor owns the Stop-everything and PTT keyboard issues.
- **Not filed as defects:** `shell.run` returning an exit code alone initially looked suspicious, but the final invocation gate at tools/mod.rs:2815-2820 converts nonzero exit codes into errors within owned runs, so routines do stop on those failures. Existing `loop_legacy` naming is active orchestration, not proof of dead code. After-preview `fs.write` stale-content checks do exist; the narrower frontend precheck-to-preview race remains for the parent audit to judge.

## Next verification/fix directions

Prioritize refusing destructive scaffold collisions; harden truncated Chat completion handling; make Piper cancellation independent of the synthesis lock; then repair captured-provider eligibility, model-loop continuation and universal run terminalization. Use scratch repositories and loopback fixtures, not live user data. Root agent owns the consolidated report and continuity ledger update.
