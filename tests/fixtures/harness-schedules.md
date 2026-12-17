# Harness schedule browser fixture

Entry: `tests/fixtures/harness-schedules.html`. Use an already authorized Vite server. This fixture does not start a server or app, and does not contact a native runtime or provider. It dynamically imports the actual production list, editor, history and navigation code **after** installing Tauri IPC mocks. Local and session storage are isolated in memory before production imports; real pending manual IDs are not read or overwritten.

For an authorized isolated QA server, use `pnpm exec vite --config tests/fixtures/harness-schedules.vite.config.ts --host 127.0.0.1 --port 1458 --strictPort`. The fixture-only config uses installed dependencies, disables public-directory serving and file watching, and keeps Vite's optimized-dependency cache under `node_modules` so React does not retransform that generated bundle. Choose a verified free port and stop only the server process started for the QA task. It does not alter the production Vite config.

`window.harnessSchedulesFixture.snapshot()` returns command arguments/status, held replies, synthetic records, exact pending storage, selected conversation and navigation state. The mock refuses unexpected commands. Dates returned by the preview command are deliberately synthetic placeholders; this fixture cannot verify cron/RRULE/DST planning or native acceptance.

Scenes can be selected with `?scene=ready|loading|empty|error|corrupt-pending`, the visible controls, or `fixture.reset(scene)`. Reset remounts the production components and cancels held replies. Wait for the chosen UI after a reset. Keep the page visible while exercising list polling.

## Manual Run identity

1. In `ready`, choose **Lose next Run response**, then **Run once now** on **Paused daily review**.
2. Verify the schedule remains paused and its next-due cursor is unchanged. The error and card retain the request ID. Snapshot must contain exactly one new manual run and nonempty `pendingRaw`.
3. Press **Check same Run request**. The second `harness_schedule_run` must use the identical `id`, `expectedRevision` and `requestId`; one synthetic occurrence remains. The notice describes admission, and pending storage clears.
4. Repeat, call `fixture.remount()`, and confirm the retained request survives component remount with no automatic retry. A full browser reload intentionally resets the isolated fixture storage. Native durability/restart acceptance needs separate testing.
5. `corrupt-pending` blocks a fresh Run before any `harness_schedule_run` command; inspect its error. This is malformed-storage client coverage, not an OS-storage-denial test. To inspect the unavailable-schedule warning, lose a Run response, call `fixture.removeSavedSchedule("schedule-paused")`, then Reload; its retained history must remain reachable.

## Stale list replies

1. `fixture.holdNext("harness_schedule_list", true)` captures the next list result before holding it. Click **Reload** and wait until snapshot lists the held reply.
2. Pause/enable a card or delete the ended schedule through its confirmation. Release the captured list with `fixture.release(id)`.
3. The latest mutation remains visible. A stale enabled value or deleted card must not return; no loading state may remain stranded.
4. A held read may also be rejected using `fixture.reject(id)`. `holdNext(command, false)` instead delays the operation itself. Gates apply to one next matching command, including polling, so inspect `snapshot().held`.

## Stop uncertainty and runtime scope

1. Open **Shared runtime checks → History**. Both the running current attempt and old unconfirmed cleanup have Stop controls.
2. `fixture.failNext("harness_schedule_stop", true)`, then click a Stop control and confirm **Stop shared runtime**. The mock applies runtime-wide effects before dropping the reply.
3. Verify the error says cleanup is unconfirmed; every Stop control is disabled, including a different attempt. The command must carry the clicked immutable `key`, not a current schedule revision.
4. Make the next latest history read fail. The uncertainty stays. An earlier-page read does not clear it. A successful **Refresh history** clears the client uncertainty and displays the new cleanup evidence.
5. `fixture.holdNext("harness_schedule_history", true)` can keep an old history page in flight before a Stop. Stop controls are disabled while reading. Use `fixture.setCleanup(attemptId, "joined")` and refresh to inspect joined cleanup and absent Stop controls.
6. Snapshot's Stop effects cover other unresolved attempts sharing the captured synthetic runtime. A Stop request/receipt must never read as confirmation of the requested real-world action.

## Evidence, errors, editor and layout

- Paused history has 35 rows for **Load earlier occurrences** and retention copy. Its newest null-count missed occurrence says **missed times combined into one run**. The next null-count on-time row says **Scheduled occurrence** and does not invent a numeric count.
- Expand **Exact occurrence evidence and prompt**; inspect exact prompt whitespace, immutable snapshot/key, original due and target identities. New editor and all seven timing options use the production forms. Editing **Ended one-time check** and saving unchanged timing preserves its exhausted cursor.
- `fixture.changeCapturedSession()` or `fixture.deleteCapturedSession()` before **Open captured conversation** produces an error and does not select another conversation. Reset and open an unchanged target to inspect production navigation state.
- `fixture.holdNext("harness_schedule_history")`, `fixture.failNext("harness_schedule_history")`, and `fixture.failNext("dsh_session_list")` cover history and destination loading/error states. `empty` covers empty list; `loading` holds initial list; `error` makes list reads fail until `fixture.setListError(false)` and Reload.
- At 390×844 and desktop sizes, inspect list wrapping, history scrolling, editor scrolling, every timing/destination option, visible footer actions, focus restoration, keyboard close, and browser console. The fixture's real Radix dialog is not replaced by the SSR test shim.

Real-browser verification on 3 December 2026 used only the owned loopback fixture server and synthetic IPC. Evidence, measured layout checks, command logs and the final stopped-server receipt are in `scratch/harness-schedule-bridge-2026-12-02/browser-qa/qa-report-2026-12-03.md`. This does not establish native scheduler, provider or real-action acceptance.
