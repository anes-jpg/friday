# Next client slices — source-backed plan, 13 November 2026

The corrected release is installed and independently verified; its source freeze is released. Overnight continuation starts with a failing saved-lead/action regression, fixes the status cause, checks the Today queue and actual client editor flow, then develops the quotation contract. Preserve the immutable installed delivery and identify newer source changes separately until the next coherent build.

Implementation checkpoint, 13 November 2026: the follow-up source fix passes 21 focused tests and 11 browser checks, including the actual Today Due panel. The initial v2 client-record proposal in section 2 is superseded by the [locked separate-record quotation plan](client-quotation-snapshots-2026-11-13.md). Keep ClientLead v1 unchanged; quotations use their own immutable workspace kind. This newer source is not yet embedded in the installed Client/Brand release.

## 1. Correct replacement follow-ups on the same day

Goal: an explicitly updated follow-up with a changed action must return to the open task queue, even when its date stays the same. Repeating the identical update must keep completed work completed.

Verified current path:

- `src/lib/client-acquisition.ts:112`, `clientFollowUpTask(lead, existing?)`, generates one deterministic `client-follow-up-{lead.id}` task. Its title is `${lead.name}: ${lead.nextAction.trim()}`. Current status logic preserves the previous status whenever `existing.dueDate === lead.followUpDate`; it does not compare the action.
- `src/lib/client-acquisition.ts:209`, `saveClientFollowUp(lead)`, requires exact equality with the saved lead, finds the task, then calls `saveDurableItem`.
- `src/components/project/ClientAcquisition.tsx:175`, the Follow-up tab's Add/Update follow-up task button, requires a saved, clean lead, a valid date and nonempty action. Its action is an explicit update; saving a lead alone does not reschedule a task.
- `src/lib/projects.ts:119`, `saveDurableItem`, parses the existing ProjectItem schema, persists through the workspace queue, then publishes the task. Native generic workspace writes are not native compare-and-swap.
- `src/lib/client-follow-ups.ts`, `clientFollowUpRows`, and the client editor's `followUpSummary` derive completion from the actual saved task. They should continue doing so; do not manufacture open state only in the panel.

Existing intended semantics are established in `tests/client-acquisition.test.ts:99`: identical repeated saves use the same task ID; an unchanged completed task remains done; moving the date makes it todo; unsaved lead edits are rejected.

Smallest complete policy and implementation:

1. Compute the generated task title once. Preserve the existing status only when both date and generated title are unchanged; otherwise use `todo`. Keep ID, project, priority, sources and links intact. This deliberately treats a changed business name or manually renamed legacy task title as changed task content when the user explicitly presses Update. It avoids ambiguous parsing of colon-containing names/actions and needs no schema migration. Trimming outer next-action whitespace should not count as a change because the generated title already trims it. Preserve French/Arabic text and meaningful internal spaces.
2. Extend the existing acquisition test with the full saved-lead sequence: create task, complete it, change nextAction on the same date, save the lead, update follow-up, assert todo and one stable task ID with the new title/evidence. A repeated identical update after completing that new action must still stay done. Include unchanged in-progress state, date change, whitespace-only outer action edits, and the explicit business-name-change policy. Retain the unsaved-edit rejection and ownership checks.
3. Extend `tests/client-follow-ups.test.ts` with the resulting actual replacement task: it appears Today/Overdue under the checked calendar and enters the Due filter; after completion it leaves Due. Existing tests for authoritative saved schedules, drafts, closed clients and other-project tasks must remain intact.
4. Extend the relevant bounded browser flow in `scripts/verify-client-acquisition.mjs` / `tests/fixtures/client-acquisition.tsx`, or the newer `scripts/verify-brand-client-rollout.mjs` / `tests/fixtures/brand-client-rollout.tsx`: complete a task, edit/save the action on the same date, explicitly Update follow-up, observe open state in the queue/panel. Check one persisted task, unchanged evidence and origin-project identity. Only fixture APIs that actually exist may be called; add a typed fixture control if a needed completion hook is absent.

Checks after the freeze: `pnpm check`; focused Vitest files `tests/client-acquisition.test.ts` and `tests/client-follow-ups.test.ts` with one worker; rendered flow using real components and isolated IPC. No Rust/schema/dependency change is required for the minimal status fix. The browser fixture proves application behavior, not native installation. Refresh production/release artifacts at the next coherent build milestone; edits make the current embedded release stale.

Separate concern, not silently included in this fix: the current generic task writer can overwrite another task update after a delay. Native task revision protection and follow-up history deserve a separate persisted contract. Do not claim that the status comparison fixes cross-process races or creates a historical task ledger.

## 2. Bind quotations to exact clients and freeze their content

Goal: prepare a reviewable French/Arabic DZD quotation for one selected client from an explicitly selected saved service engagement, retain the quoted revision, and open/export it from that client's record. This is useful commercial work before adding invoices or payments.

Verified current contracts:

- `ClientLead` / `clientLeadSchema` in `src/lib/client-acquisition.ts` is version 1 and has no service ID, quotation snapshot, invoice or payment fields. Native `ClientLead` in `src-tauri/src/client_acquisition.rs` uses `deny_unknown_fields`. Writing an extra frontend field alone either strips it or fails native deserialization.
- Dedicated `save_client_lead(lead, expectedRevision)` performs transactional native revision and project checks. Records already use `workspace_records` with kind `client-lead`; no new SQL table is needed for a bounded quotation attachment.
- `ServiceDraft` in `src/lib/service-workspace.ts` has a customer string, saved `revision` and `contentRevision`, quote lines and terms, but no explicit clientId. Equal customer/business names are not reliable links.
- Exact helpers already exist: `priceCentimes`, `quoteTotal`, `formatDzd`, `quotationMarkdown`, `readService`. Current exports are Markdown and an existing local delivery ZIP. A PDF exporter is not present.
- `openClientWorkRecord(projectId, clientId)` and `openWorkRecord(projectId, 'services', itemId)` now provide owned record navigation. Project `responseLanguage` and service `language` are real language sources.

Proposed new contract, not an existing API:

1. Add a bounded quotation-snapshot collection to the client record, mirrored in Zod and Rust. Plan a deliberate v1-read/v2-write upgrade with corrupt-data preservation; merely making an optional v1 field is backward-readable by the new app but not readable by the old strict native app. Do not mass-rewrite client records during listing. Backup/release notes must state downgrade implications.
2. Each snapshot retains stable UUID, source service item ID, owning project/client IDs, service revision/contentRevision, quotation title, customer text as quoted, DZD currency, captured timestamp, explicit en/fr/ar export language, terms and bounded lines. Store unit amounts as integer centimes; total is checked integer multiplication/addition, with safe-number bounds matching frontend and Rust. Start with at most four snapshots and at most forty lines each, and keep the existing 250 KB native client-record limit with a clear size error. Do not remove older snapshots automatically to fit a new one.
3. Capture only from a saved engagement selected by exact ID in the same project. In the native transaction, validate the source row's project/type/service tag and compare the actual current quoted fields as well as revision/contentRevision before appending. Generic item edits do not necessarily advance those revision fields, so revision comparison alone is insufficient. Later service edits must not rewrite old snapshots. Repeated snapshot IDs and altered prior snapshots must be rejected.
4. Persist through the dedicated client command/revision path, not `workspace_save` as a financial writer. Native persistence extension is required: structs/parser/validation/source-ownership checks and regression tests. Existing command registration can be reused if its typed argument contract is extended; verify actual callers rather than inventing a new endpoint.
5. Add an explicit service picker and Prepare quotation action in the client editor, a bounded saved-snapshot list, and local copy/download. Generate translated headings using the selected language while retaining entered text, contact numbers and LTR-isolated DZD amounts. Never infer sending, agreement, tax, discounts, invoice status or received money. Prepared/shared/accepted are distinct concepts; the first slice records only preparation. An accepted state requires a later explicit evidence contract.

Meaningful checks: v1 read and v2 write; corrupt record retained; stale lead revision; same-name clients stay distinct; cross-project/removed source rejection; source edit during capture; duplicate IDs; prior-snapshot mutation refusal; service changes leave stored quotes unchanged; comma/period prices and integer overflow; snapshot count/UTF-8 size; French/Arabic Markdown escaping and amount isolation; delayed completion cannot switch another client's editor. New native tests extend the actual tests in `src-tauri/src/client_acquisition.rs`; frontend math/regression tests extend `tests/client-acquisition.test.ts`, `tests/client-follow-ups.test.ts` and relevant service tests. Run focused native checks after source stabilizes, followed by a coherent packaging checkpoint.

Payments remain a later slice. Current project/client deletion removes commercial records, and there is no archive/history policy. Introduce retention, explicit receipt/refund identities and native revision protection before presenting received-payment totals as durable financial history.
