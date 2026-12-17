# Real Harness jobs and teams — 1 December 2026

## Decision and scope

Adopt the pinned jobs, subagent and team services through FRIDAY's trusted host plugin. Retain FRIDAY's captured workspace/provider authority, native review, action receipts and restart accounting. Keep all 19 opaque executor rows in `dsh_provider.rs` disabled. This is a source-backed implementation proposal, not implemented feature parity or a test/build result. Office and installed-extension adoption have separate plans.

The inspected source is the existing `scratch/harness-integration-2026-12-01/pinned-rc2-source-evidence/` cache. Its provenance pins the Windows 0.2.2rc2 executable SHA-256 `a3a56fad32059c85e520d892821e50ce5fe4ebcc88eac2c48839f4207efc8e39`. No new dependency or source download is required for this proposal.

## Exact upstream seams

| Service | Verified methods and lifecycle | Required FRIDAY handling |
| --- | --- | --- |
| `ctx.jobs` | `start(spec)`, `list(caller)`, `get(id, caller)`, `read(id, caller)`, `readAt(id, from, caller)`, `kill(id, caller, reason)`, `wait(id, timeoutMs, caller, signal)`, `remove(id, caller)`, `attachController(name)`, `events.subscribe(filter, listener)` | Call inside the trusted plugin; no jobs JSON-RPC endpoint exists in this pinned SDK. |
| Job producer | `spec = { owner, kind, label, toolCall?, outputLimitBytes?, output?, run(handle) }`; `run` returns `{ cancel(reason), done }`; `handle = { id, append(text, {channel?, gapBefore?}), updateProgress(line) }` | Require an exact live owning SDK session. Native execution stays behind the existing reviewed action path. |
| Job outcome | `completed`, `killed` or `failed`, with optional `detail` and `result`; first terminal outcome wins | Preserve the distinction between a stop request and settlement. FRIDAY may additionally record interrupted/stop-unconfirmed native states. |
| `ctx.agentTeams` | `isEnabled(caller)`, `setEnabled(agent, enabled, signal)`, `createTask(caller, request, signal)`, `getTask(caller, id)`, `listTasks(caller)`, `updateTask(caller, request, signal)` | Use the exact live caller resolved from native admission. `setEnabled` is root-only. Its Typert `Remote` decorator does not add an SDK JSON-RPC method. |
| `ctx.subagents` | The inspected SDK/team callers prove `rootOf(agent)`, `namesOf(agent)`, `listDescendants(root.id, signal)`, `waitForTreeWork(agent)` and `drainDescendants(roots)` | These support ownership, roster, wait and shutdown. Spawn/fork/message/individual-stop signatures are not present in the extracted cache and remain a source-verification gate. |

The SDK dispatch accepts only `initialize`, `session/prompt`, `session/query`, `session/resume`, `session/wait`, working-directory get/set and `shutdown` (`dsh-sdk-jsonrpc-server.js.source.txt:709–766`). Do not invent `jobs/*`, `team/*`, `agent/spawn` or `session/stop` wire calls. `session/wait` waits the root and its real managed descendant work; `shutdown` drains descendants before releasing roots. Directly resuming a persisted subagent is rejected: resume its root.

Jobs use exact-owner controller admission. The local defaults are 10 active jobs per owner, a 256 KiB live output ring, 16 KiB settled retention and 150 ms pull polling (`dsh-jobs-local.js.source.txt:337–368`). These are upstream defaults, not a new FRIDAY performance promise. Attaching FRIDAY's controller after its status/output/stop routes are operational satisfies the contract without enabling `tool-jobs`. An unscoped controller serves all owners in its process, so FRIDAY must still reject every unbound caller.

Both `list(caller)` and event delivery need an additional native ownership filter. The list includes unowned jobs; even a subscription with `{ owner }` receives unowned events (`dsh-jobs-local.js.source.txt:72–81,509–510`). Accept only the exact job owner in the captured native lineage, never merely a matching subscription or a job ID.

## Existing FRIDAY paths and the gaps to close

- `DshHostActions::claim` durably binds a tool call before `AgentCore::execute_request`; `check_live` revalidates runtime generation, provider fingerprint, saved project root and exact session. `confirm` uses the original native plan/run; `cancel_request` leaves a pre-start cancellation tombstone. Extend this path rather than calling `ToolRegistry::invoke` from jobs or teams.
- Current host transport is child-to-native `/tools`, `/execute`, `/cancel`. `friday_action` waits for a terminal reviewed result. It is not an existing background-start or native-to-plugin control protocol.
- `resolve_authority` requires a `DshSessionRecord` for the exact SDK session. `persist_dsh_event` deliberately ignores an unbound child's notifications (`dsh_sdk.rs:1572–1574`). A `subagent.started` notification is discovery evidence, not authority.
- `DshTurnTracker` correlates one root instruction/message. Root `turn/end` is not proof that descendants or jobs ended. Keep root response completion and outstanding background/team work separate.
- `dsh_session_archive` currently only changes the native database status (`dsh_sdk.rs:1952–1963`). It does not invoke upstream `workspace/session-stop`. The upstream job registry participates in archive activity/stop events, but that alone does not make native archive stop live work.
- `shell.run` awaits `.output()` with `kill_on_drop(true)` and no verified process-tree join. The project terminal has a process-tree owner and byte-offset output, but its public ownership is project/session based, not Harness lineage based. Neither is already a complete Harness job producer.
- The existing scheduler permits four bounded actions: reminders, system information, window lists and saved website checks. Its presence does not establish resumable agent jobs, scheduled model turns or teams.

## Ownership and durable records to add

The names below are proposed FRIDAY records/APIs, not existing upstream schemas. Use bounded typed fields and SQLite transactions; do not overload the content-free `DshSessionEvent` metadata table with prompts, team descriptions or output.

| Proposed record | Key and essential fields | Authority |
| --- | --- | --- |
| `dsh_member_bindings` | `(runtimeGeneration, childSdkSessionId)`; immutable native root session, SDK root/parent/child IDs, project ID, canonical captured root, provider fingerprint, origin evidence and state | Establish only from the trusted plugin's exact live `agents.get` and `subagents.rootOf` result, matched to an active native root. A caller-supplied parent ID or lifecycle notification is insufficient. Root archival/provider change/runtime revocation invalidates execution. |
| `dsh_jobs` | Native job ID; unique `(runtimeGeneration, ownerSdkSessionId, originatingCallId)`; native root session, upstream job ID, request/run/action IDs, optional daily task/routine link, producer kind, label, state, cancellation state, timestamps and revision | FRIDAY owns execution admission and receipt links. Upstream job ID is a process-local observation/control handle, not a durable resumption token. |
| `dsh_job_events` and bounded output | Unique native job/sequence; lifecycle and safe progress; output has independent absolute UTF-8 byte offsets, channel, gap/loss markers and retention metadata | Persist a terminal outcome before announcing completion. Store retained content in the existing private content/evidence policy, with explicit limits; no credentials, private reasoning or arbitrary spill-file access. |
| `dsh_team_snapshots` | `(nativeRootSessionId, upstreamTeamId)`; enabled state, upstream event cursor/checkpoint, validated task snapshots, projection version/failure and durability status | Upstream root Session log remains task-board authority; the native table is a validated mirror and offline view. Never create a second independently writable board. |
| `dsh_control_intents` | Unique operation ID, exact owner/generation, closed operation kind, payload digest, expected task revision, disposition and result evidence | Durable before a service mutation or launch. Repeated transport delivery returns the saved result or reconciliation status; it must not duplicate tasks, jobs or members. |

Upstream Agent IDs and Session IDs share identity (`dsh-agent.js.source.txt:638–639,717`), but keep native root session IDs distinct. Child tools inherit the root's existing capability ceiling; binding does not approve actions. Each child action needs its own exact call ID, reviewed native action/run and receipt. Include member attribution in review and results; allow the root UI to confirm only when the child action belongs to that exact root/project/generation. Do not weaken the current exact-session check by treating every sibling as the root caller.

## Trusted control transport and background execution

The trusted plugin can inject the already composed `jobs`, `agents`, `subagents` and `agentTeams` services in addition to `tools`. Fail closed when required services are absent. Do not enable their model-facing built-in executors.

Add a small FRIDAY-only control queue to the private loopback host. Proposed routes are a blocking `/control/next`, `/control/result`, and owned status reads; these are new native/plugin routes, not SDK methods. The native process admits each operation against its saved owner/generation. The plugin resolves the exact live Agent again, applies an allowlisted service operation and posts a bounded result tied to the original operation ID. Invalidate queued work on revoke/stop; do not execute expired claims or poll in an idle spin loop. Read-only status events cannot mint ownership. Model-facing controls use their real `exec.agent`/`exec.callId`; UI-origin controls act as the explicitly admitted lead or member, never an arbitrary body-supplied agent.

For the first real background producer, run an already discoverable native capability through the same host action machinery:

1. Native admission creates the durable intent and captured action claim without launching its executor. Store the actual tool/schema/argument identity; only capabilities with a real cancellation/output/lifetime adapter are eligible for background mode.
2. The plugin calls `ctx.jobs.start` with the exact owner and originating tool call. Its synchronous `run(handle)` returns the cancel hook and unresolved `done` promise immediately; it must not launch native work yet. Upstream calls `run` before publishing its job record.
3. After `start` returns, bind the upstream ID to the durable native intent. Only after this mapping commits may native `drive` start the original reviewed action. If binding fails, cancel/settle the registered job and reconcile the intent; do not silently leave an uncollectable producer.
4. Feed real owned run/process progress and bounded output into `handle.append`/`updateProgress`. Review waiting is a distinct native `awaiting_review` state; the registry's `running` label must not imply a process has started. Save confirmation against the original action/plan, not a recreated invocation.
5. Stop calls `jobs.kill` and cancels that exact native request/process tree. `kill` returns `requested`/`already-finished`; it does not settle a job. Resolve producer `done` only after the owned executor and output readers have joined, with actual exit/result evidence. A bounded stop failure is `stop_unconfirmed`, not a successful stop.
6. Native terminal evidence settles the upstream producer exactly once. Retain action receipts and job history after leaving the screen. A background start result is an accepted job ID, not a completed work result.

Initially adapt one real project-bound process execution path with Windows process-tree ownership, bounded streaming readers and join completion; reuse the project's terminal process-tree primitives where their contracts fit. Keep generic `shell.run` synchronous until that adapter exists. Other native tools may become producers only when they expose equivalent stop/output/result behavior; do not label a detached future a durable job.

Expose proposed typed FRIDAY job operations for list/get/output/wait/stop. Implement UI output through `readAt`, never the consuming `read`: upstream `read` advances the model cursor and terminal result-delivery marker. Ring offsets count UTF-8 bytes; chunks may overlap the requested offset. Deduplicate by byte ranges without splitting decoded characters, keep `next` monotonic and show `lossy`/`gapBefore` explicitly. Wait timeout means still running and must not cancel the job. Never treat `spillPaths` as permission to open a filesystem path. Do not remove an upstream job handed out to observers merely to hide it in the UI; native history hiding is separate from execution disposal.

## Real teams and daily work

Teams are a root's actual subagent tree plus its task board, not simulated worker cards. Enabling teams writes `team/mode` then flushes. Disabling teams does not stop children or delete tasks. The board records complete `team/task` version-2 snapshots in the root log and uses projection `agentTeam`, state version 7; roster comes separately from `subagentCatalog`.

Task shape is `id`, `revision`, `subject`, `description`, `status`, optional owner ID/name, `blockedBy` and `writeScopes`; views add `ready` and `writeScopeWarnings`. Create takes `{subject, description, blockedBy?, writeScopes?}`. Update requires `{taskId, expectedRevision, action, ...actionFields}`. Preserve upstream actions and authorization: claim ready pending work as self; release/edit/set-dependencies/complete/reopen/delete as owner or lead; reassign only as lead to root or a continuable descendant. Validate the full dependency DAG, tombstones and contiguous revisions. `writeScopes` are advisory prefixes, not filesystem locks or write approval. Root native review and actual filesystem conflict protection remain necessary.

The default board cap is 256 tasks. Removed Team config keys `maxMembers`, `maxMessageBytes` and `disposalTimeoutMs` must not be restored; member limits/inbox delivery belong to subagents. Subject/description limits are 200/16384 characters. Preserve `TEAM_TASK_PERSISTENCE_UNCONFIRMED`: append can be visible before flush fails. Read the current task/event revision before deciding whether retry is safe; do not blindly recreate or increment again. The same read/reconcile rule applies to a mode change whose flush failed.

The next implementation must verify the exact pinned launch/fork, inbox/message, interrupt/stop and continuation signatures from the bundled `dsh-subagent`, `dsh-subagent-spawn-in-process`, `dsh-subagent-fork-in-process` and corresponding tool-control source before implementing member launch/control. These sources were not in the extracted cache inspected here. The proven `rootOf`/roster/wait calls are insufficient to invent the missing mutation calls. Once verified, the trusted plugin may invoke those service seams after native admission; children must be bound before they can request native capabilities. A placeholder worker, a notification, or a board assignment is not a running teammate.

Show background work and the board inside the owning folder/session using the existing workspace surfaces, with real states, last activity, blockers, member attribution, review requests, output and result receipts. Link an existing daily task/routine through the owned work-link path when the user chooses it; retain independent task IDs. Completing a team task does not by itself complete a daily task, validate a deliverable, or prove its member stopped.

For scheduled everyday work, persist a real occurrence/admission ID and the saved root/provider/task inputs, then dispatch through the owned runtime/session request and this job path when a runtime is available. Revalidate inputs and quoted sources at occurrence time. A reminder notification is not execution. Red work pauses for explicit approval; unattended policy cannot silently broaden because a schedule or parent agent exists. Missed runs and restart retries require a declared catch-up/idempotency policy, not duplicate automatic prompts.

## Stop, archive and restart semantics

Before archive, query exact-root/member activity and present active jobs, descendants and reviews. On archive-with-stop, revoke new admissions, tombstone outstanding calls, cancel matching native actions and child/job work, join their real producers, and only then finalize the archive. Invoke the verified upstream lifecycle seam rather than merely changing the native status. The exact archive service API still needs source verification; do not fabricate a JSON-RPC archive endpoint. If stop fails, preserve an explicit pending/failed stop state and history.

On app/runtime restart, reconcile nonterminal native jobs as interrupted or stop-unconfirmed from durable evidence. The local registry is in memory; it does not resume processes. Retain old upstream IDs only for provenance, never send them to a replacement generation. Restore the root before reading its durable team projection/descendant catalog. A child must earn a new live-generation binding before native execution. Resume a saved workflow from a validated checkpoint only when its producer supports that operation; otherwise offer an explicit new attempt with a new identity and show the earlier interrupted attempt.

## Implementation order and acceptance evidence

1. **Ownership/control:** typed lineage and intent tables, trusted control queue, exact bound status/control access, revoked-generation fencing and child action attribution. Preserve existing root bridge behavior.
2. **One actual producer:** reviewed native process/job adapter, stream/observer bridge, exact stop and join, persisted results/receipts and restart reconciliation. Implement status/output/wait/stop before attaching the controller.
3. **Task board:** root mode and task service adapters, validated native mirror, expected-revision controls, persistence-uncertain reconciliation and folder UI.
4. **Actual teammates:** extract the missing pinned service source, implement real launch/fork/message/stop/continuation, bind children and run independent reviewed child capabilities. Validate tree wait/stop and cross-member isolation.
5. **Daily/background adoption:** explicit task/routine linkage, occurrence claims, review-paused scheduled work, results returning to the owning folder, and application-close/reopen behavior.

Required meaningful tests, run by the integration owner in the serialized verification window:

- Two roots with the same upstream-looking IDs cannot list/read/stop each other's jobs, bind foreign children, approve sibling-root actions or receive unowned output. Changed folder/provider/generation rejects late launch/control/result callbacks.
- Register/bind/start races, a lost bind/result response and repeated operation delivery execute one native action. Cancellation before admission or review never starts a process. Declining a Red plan terminates that exact job without a new tool invocation.
- A real bounded fixture process streams both channels, overflows retention, emits multibyte text and is read by two UI observers plus the model cursor without interference. Slow/late observers see explicit gaps; terminal output is drained before settlement.
- A real child process/grandchild process stops and joins; timeout, throwing cancel, missing settlement, runtime kill and archive during review remain truthful. Wait timeout leaves the job alive. Startup never presents an interrupted attempt as completed or reruns it silently.
- Two claimers racing at one task revision produce one winner; foreign reassign/delete, dependency cycles, stale revision and write-scope traversal fail. Simulated flush failure shows visible-but-unconfirmed state and reconciliation prevents duplicate mutation.
- Real pinned subagents run a read and a separately reviewed write through the trusted plugin, retain distinct call/receipt attribution, exchange real messages, stop on tree shutdown and remain owned by their original folder after navigation. A completed board task with an active child remains visibly active work.
- Native persistence/restart tests, actual pinned runtime synthetic-provider integration, frontend late-result/session-switch/review tests, TypeScript checks and release build are separate evidence. Source inspection, a static mock board or authored tests alone do not pass these gates.

## Verification of this proposal

This worker inspected the cached pinned sources and the current native session/turn/host-action, scheduler and terminal code. Only this proposal was added for the jobs/teams slice. No built-in executor was enabled, no shared source or continuity file was edited, and no download, provider call, build, runtime probe or test was run for this document. The Office source remains frozen. The integration owner owns compilation, execution evidence, shared wiring and handoff updates.
