# Native audit continuation — 9 November 2026

This supplements the original audit and repair log. It preserves the inherited uncommitted fixes and records fresh continuation evidence. N5–N9 are addressed, and the review of N4 corrected fallback loss introduced by the earlier repair. No application dependency, release build, installation, publication, live provider request, real credential read, microphone use or user-file mutation was performed.

## Repairs

- **N5 — model reasoning resumes after reviewed tools.** `agent/loop_legacy.rs` saves the model messages, exact tool-call IDs, accumulated results, captured provider/router, reasoning budget and current turn in the owning `RunContext`. `confirm_plan_explicit` returns approved tool results to that continuation. A later action gets a new preview and approval; a routine Prompt advances only after the model finishes that prompt. The continuation uses the existing cancellation, file-preimage and receipt paths. State remains in memory for the active run; restart still interrupts runs instead of replaying approved work. Approval IDs now use UUIDs. The original regression ended at the first write; the repaired test completes read → reviewed write → second reviewed write → verification read → final answer, both as an ordinary request and inside a routine followed by another step. Cancellation before approval performs no write; cancellation while waiting on the resumed provider retains the completed write/undo receipt and never emits Completed.
- **N6 — terminal cleanup verified.** The inherited `fail_request`/`fail_run_records` changes are preserved. Binary and oversized previews, and injected failures inserting user messages, assistant messages and approvals, emit a durable Failed event, remove active run state, invalidate waiting approvals and cancel unexecuted actions. They do not claim a preview is an uncertain mutation. Removing the premature model-plan insertion from `loop_legacy.rs` also prevents an unowned pending-plan entry if a model-generated preview fails.
- **N7 — captured project code/Git inspection.** Deterministic Git routing and `code.search`, `code.symbols`, relative `code.chunk`, `review.diff` and `review.scan` use the request's captured project root. Direct Code Search and Review IPC commands accept `projectId` and capture the saved root before work starts. Scans with no attached folder return an actionable error; explicitly named absolute files remain usable for standalone chunking. Git review checks command failure instead of returning an empty successful diff and disables external diff/text-conversion helpers. The new two-repository regression originally returned FRIDAY/master; it now returns each fixture's branch, symbols, text, chunks, diff and scan findings. Frontend callers/late-result ownership are coordinated with the frontend/root repair owners.
- **N8 — unique and truthful memory saves.** Tool, extracted-fact, identity, manual-add and turn-fact insertion paths use UUIDs. `insert_fact` refuses duplicate identifiers instead of replacing the old fact. The memory tool requires a database and propagates failed inserts; explicit remembered-fact/name turns also propagate persistence errors before reporting success. The regression originally returned one identical second-based ID for two saves. Both facts now survive, and a trigger-injected insert failure plus a missing database return errors.
- **N9 — MCP credentials remain bound to the endpoint.** Before accessing Credential Manager or saving, `mcp_save` checks whether an existing credential would be reused across HTTP origin changes, transport changes, or stdio executable/argument changes. A changed destination requires the existing Replace credentials flow; empty supplied credentials explicitly remove the old credential. Same-origin path edits retain their credential. The policy test covers canonical host/default-port equivalence, different hosts/ports/schemes, HTTP→stdio, changed scripts and explicit removal. It uses opaque test references and never opens Credential Manager or an external MCP connection.
- **N4 follow-up — preserve automatic fallbacks.** The earlier `pin_for_request` discarded the router fleet; ordinary frontend requests also send a selected provider ID, so this disabled configured fallbacks. Promotion now keeps eligible fallback profiles and their own endpoint/model/credentials. The runtime router separately retains saved fallback preferences so the previously active profile is not accidentally made eligible when its fallback toggle is off. Two local HTTP request regressions cover selecting the global provider and overriding it for a project: the selected provider returns a non-retryable 401, the enabled fallback answers with its own model/key, and global selection stays unchanged. An initial fixture used 500, which correctly triggered the provider's existing retry rather than routing fallback; it was corrected to 401 without changing provider behavior.

## Fresh native verification

All commands used `./src-tauri/test-native.ps1 -Filter <filter>`, which discovers the current test executable and embeds its Common Controls v6 manifest. **91 distinct tests passed** across the following final filters; 92 executions include one overlapping project-scope test. The final library test build has 214 tests in total; the full suite was deliberately not run because other tests actuate real desktop/audio/clipboard paths.

| Filter | Passed |
| --- | ---: |
| `continuation` | 7 |
| `agent::runs::daily_tests` | 13 |
| `providers::` | 22 |
| `memory::` | 20 |
| `voice::piper::tests` | 7 |
| `voice::playback::tests` | 4 |
| `mcp_host::tests::mcp_credentials` | 1 |
| `tools::scaffold::tests::test_scaffold` | 9 |
| `test_resolve_user_path` | 2 |
| `scheduler::tests` | 6 |
| `test_local_action_git` | 1 |

The Piper/playback filters include the companion repair owner's new prepare-ticket/first-poll cancellation fix. Their precise implementation and frontend evidence belong in `repairs-companion-release-continuation.md`. Native controls are verified without synthesizing/playing real speech; physical barge-in latency remains unmeasured.

The final continuation rebuild took 58.14 seconds and its seven tests took 1.00 second. Subsequent related filters reused that compiled source and all exited 0 without compiler warnings. `git diff --check` passed (line-ending warnings only). Initial scoped Git runs were blocked by the Windows sandbox on isolated temporary `.git` directories; the same regressions were rerun with normal Windows access. The Git-review fixture initially committed a tree without updating its index, producing a deletion rather than a modified tracked file; populating the fixture index restored the intended scan assertion. No product assertion or timeout was weakened.

## Boundaries

Source is ahead of the installed Windows app and native release packages. The root agent owns the final frontend checks/build and consolidated repair count. Local HTTP fixtures verify protocol/control flow, not external provider service behavior. These fixes do not establish physical voice budgets, actual credential-manager operations, third-party MCP compatibility or clean-machine installer behavior.
