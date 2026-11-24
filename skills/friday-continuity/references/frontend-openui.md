# Frontend, design and custom intelligent OpenUI

## Startup and local PSD library — 20 November

`App.tsx` lazy-loads FridayOSShell and `DataVisuals.tsx` lazy-loads FridayMapCanvas only for Vector. Keep these two import boundaries: eager entry JavaScript is 1,434,501 bytes versus 2,700,597 before. The root HTML opening status works with the main entry blocked; it is removed by React. Broader chat/workbench splitting was rejected after mixed cold-paint measurements. See `docs/boot-and-local-mockups-verification-2026-11-20.md`; FCP is not an interactive-boot metric.

`LocalMockupLibrary` is embedded above the existing finished-image workflow. `mockup-template-files.ts` validates PSD headers/section bounds and metadata-first ZIP entries; `mockup-template-import.ts` does parsing/hashing in a cancellable worker. `local-mockup-templates.ts` uses separate IndexedDB metadata/blob stores with atomic batches, hash deduplication, quota rollback and corruption detection/repair. Caps are 24 templates, 512 MiB/library, 128 MiB/PSD, 256 MiB/ZIP, 128 ZIP entries and 64 megapixels. These are bounded structural checks, not a full Photoshop validator. Do not load all originals merely to list the library.

`BrandMockupStudio` captures project/board ownership before async working-kit export. `brand-mockup-kit.ts` retains exact selected original PSD, license and current artwork in private working kits; finished client exports exclude source templates. External smart-object editing remains explicit. Preserve cancellation, abort settlement, original hashes and the unpublished-image lifecycle below. The browser fixture's `holdAllAssetReads` deliberately holds every candidate read during export cancellation so a preview cannot consume the sole gate; production hooks were not changed to conceal a test race. Worker cancellation tests hold the completed event at the harness boundary and verify termination before storage. Final real and synthetic browser reports each have 25 passing checks and all five exact exports.

## Unpublished brand import lifecycle — 16 November manual follow-up

`importBrandAsset` compensates failed/aborted writes only after the underlying native write settles. `withBrandAssetImports` rolls back successful unpublished batch candidates on later rejection, including concurrent pending imports. Its terminal `publish` retains before invoking the editor; explicit false rolls back, while uncertain throwing publication retains potentially accepted draft assets. BrandKit returns explicit acceptance without losing in-memory artwork when recovery storage fails. Never delete replaced/removed published originals or infer comprehensive retained assets from visible board media. Actual IndexedDB, native-mock save/recovery/export and native SQLite boundaries are separately verified in docs/brand-asset-cleanup-verification-2026-11-16.md.

## Home command center and recovery — 16 November

`CommandCenter.tsx`, `command-center.ts` and scoped `command-center.css` add the default Home destination with voice/typed entry, Heard/Plan/Doing/Result, genuine activity/attention and saved results. Existing shell/workbench navigation retains dirty main/side files while Home hides their panes. Explicit file/app navigation reveals the appropriate workspace. Home's header `AiWorkButton` opens Talk and the actual Activity dock. Launch restoration must not override user navigation made while hydration is pending.

`run-recovery.ts` validates the actual native snapshot; `RunRecoveryPanel.tsx` presents uncertainty, supported file checking, a fresh reviewed continuation and exact original/continued-work links. The store captures request/thread/project/provider/source/task identity and run/message/undo receipts before dispatch; late results must settle under that owner and must not replace a newer turn. Personal voice scope explicitly excludes an unrelated editor's project/context. Stop before native registration uses the captured request cancellation tombstone.

Final compiled evidence: Home49 checks/17 captures, shell42 checks/14 scenarios/eight captures and recovery19 checks/four captures; all 473 compiled inputs matched. Full frontend902 tests/107 files passes, including final service metadata retention. See `docs/command-center-verification-2026-11-16.md` for original reports and final build status. Browser IPC/speech is mocked; native gates and installed/hardware behavior retain separate scopes.

## Local quotation and service downloads — 16 November

During the authorized command-center session, saved immutable client quotations gained `Download printable HTML` through `client-quotation-print.ts`. Output is literal escaped, strict-schema-validated, network-inactive A4 HTML with exact integer DZD values and isolated French/Arabic terms. The long-title filename suffix regression and mixed-direction print bracket defect were reproduced and repaired. Fresh evidence: 23 focused tests/two files; 43 actual client-workflow checks/six downloads; 84 offline-print checks/eight documents; 44 PDF checks/24 pages. Read `docs/quotation-print-verification-2026-11-16.md`; the PDF files are print QA, not a shipped PDF exporter.

`ServiceWorkspace.tsx` now offers `Save & download` for each nonempty deliverable, awaiting existing persistence before exporting exact saved text by ID as UTF-8 Markdown. `ServiceDelivery.tsx` offers `Download original` using saved attachment metadata, existing size/SHA verification, and after-read engagement/root ownership checks in `service-delivery.ts`. Failed/stale saves and left/switched editors suppress downloads; originals keep safe exact names/MIME/bytes. Fresh evidence: `pnpm check` exit 0; 27 focused/existing tests/two files; 34 browser checks/eight scenarios/four real downloads; both narrow captures inspected. Read `docs/service-downloads-verification-2026-11-16.md`. Browser/native mocks do not prove installed WebView or native persistence. Root owns broad build/native integration and canonical current-state updates.

## Frosted Shell specification — 12 November

The user approved compact frosted Music and supplied six references for a new design document. Root [DESIGN.md](../../../DESIGN.md) now defines smoked/milky glass, cyan/slate atmosphere, bounded warm light, illuminated rims, dotted instrumentation and a 32/24/16px surface hierarchy. [AGENTS.md](../../../AGENTS.md) aligns only its visual permissions; violet activity semantics, motion/latency budgets and operating contracts remain intact. Dense text/code/diffs keep high-opacity content plates and Music retains its verified compact dimensions. This checkpoint changes the specification and continuity guidance, not runtime UI or Windows artifacts. Earlier visual directions below are historical.

## EditorCN Markdown document mode — 12 November

`FilePane.tsx` lazy-loads `MarkdownDocumentEditor.tsx` for Markdown Document mode alongside Preview and exact Source. `components/templates/simple-document-editor/` adapts the supplied EditorCN document layout, formatting/selection toolbars and actual counts through existing FRIDAY primitives; pinned Tiptap3.33.1 dependencies and upstream licenses are recorded in ADR040. No demo collaboration/share behavior is provided.

`document-markdown.ts` checks supported Markdown/schema meaning and preserves original strings on mount/mode changes. Actual edits serialize with exact document paragraph validation after final-line-ending adjustment; blank paragraphs and their deletion survive remounts. Edge whitespace is represented through entities outside code; import/export share200,000-byte/8,000-line limits. Unsupported content retains Source. The editor verifies immutable draft ownership before updating; selection attachments, downloads, reviewed native write, disk conflict checks and read-back remain in the existing workbench pipeline. A pre-read is not atomic compare-and-swap.

Latest source evidence:668tests/86files,54focused serializer checks,311compiled browser checks with real FilePane/Tiptap and isolated mocked disk/agent IPC, both themes/wide/narrow inspected. Read `docs/editorcn-verification-2026-11-12.md` for exact logs and current Windows package status; browser fixtures do not prove installed native editing.

## Map bento and website approval recovery — 11 November

The first Map business-to-website window is `WebsiteProjectDialog.tsx`, now an asymmetric bento grid with readable goal/direction summaries and in-card editing; existing projects use a resume state. `website-project-dialog.css` adapts Watermelon Bento 1 to FRIDAY's semantic tokens and collapses to one column on narrow windows. Preserve source/task capture and existing-project reuse.

`website-actions.ts` consumes optional read-only managed-preview `setup` and blocks missing prerequisites/transient states before creating a launch approval. Builder controls and saved-progress suggestions reflect that readiness; real failed servers remain retryable. `chat-approval.ts` reconstructs a saved WebsiteAction plan only by the exact native message/run/thread, then uses the existing fresh-plan confirm/cancel store. Raw tool arguments never grant authority; ordinary JSON remains intact and genuine file diffs stay expanded. See `docs/screenshot-repairs-2026-11-11.md` for focused/full/native/compiled evidence and limits.

## Website planning and saved progress — 10 November

`WebsitePagePlanner.tsx`/`website-page-plan.ts` now persist pages, routes, navigation, section copy and exact-context approval. `websiteContentRequest` requires that approval, validates UTF-8/source-envelope limits, saves a unique snapshot and rechecks ownership after persistence. The guided Builder callback carries `sourceScope: approved-snapshot`; ProjectWorkspace uses `websiteImplementationSourceIds` to attach only this immutable capture. Legacy kits still receive their previous business sources. Do not reattach unselected full sources to guided requests.

`WebsiteReadiness.tsx`/`website-readiness.ts` show per-step saved evidence, next actions and the live preview separately. `website-actions.ts` migrates v1 to preserved-v1/v2 history and binds results to a SHA-256 of saved plan/source/root/receipt context. This is not a file-content fingerprint. Invalidate after preparing content; users mark edits outside the flow manually. Failed marker persistence retains the pending invalidation through later refresh. Attached step3 shows operations before creation metadata; its planner is collapsible. See `docs/website-workspace-improvements-2026-11-10.md` for verification and limitations. No dependency or native source changes.

## 10 November: project workflows and guided websites

`ProjectWorkspace.tsx` now exposes Clients, Knowledge, Website care, Creator and Builder. Their controllers preserve project ownership, revisions and drafts. `project-request.ts` captures the complete context before review and revalidates it before dispatch, including explicitly absent tasks/sources. Connections Hub extends the existing MCP panel with `McpSignIn` and `McpGuidedSetup`. Video Studio supports local MP4/WebM, SRT captions and PNG thumbnails; media bounds are unchanged.

`better-tstack.ts`, `website-actions.ts` and `BuilderStudio.tsx` provide a four-step preset/brief/options/review wizard with structural previews. New business projects default to `bts-business`; existing explicit recipes remain. Creation/attachment and subsequent install, receipt-gated `db:push`, check, build and preview actions use captured roots and native Red approvals. Never replay an uncertain request. Native preview state includes `stopping`; only `ready` with a validated owned loopback URL creates the iframe. Stop All reports stopped previews.

See `docs/product-workflows-verification-2026-11-10.md`, `docs/website-builder-2026-11-10.md` and the builder plan for actual evidence. Final frontend: 441 tests/65 files, 21 final builder/Stop All tests, TypeScript/build and desktop/narrow browser checks passed. Fixtures mock IPC; real generator execution and live account sign-in remain unverified. No new frontend dependency or design system. Preserve source ownership. That checkpoint used Atmospheric Halftone; current visual requirements follow the 12 November Frosted Shell revision in `DESIGN.md`.

## Stack and existing design

React 19, TypeScript, Vite 6, Tailwind 4, Zustand, TanStack Query, existing Radix/shadcn controls, cmdk and lucide icons. This is not a Next.js app. Check `package.json`, `pnpm-lock.yaml`, `components.json`, `vite.config.ts` before adopting APIs.

The user's 30 October direction was explicit: the UI was buggy and overly improvised; lean more on **Watermelon** elements. Use existing components in `src/components/ui/` and the Watermelon adaptations `WorkspaceCard.tsx`, the command palette and companion alerts. On 7 November the user requested removal of the entire workbench toolbar. `AiWorkButton.tsx` now controls the same dock from the standard/control-room header; Ctrl+P and the clickable Find anything palette retain file opening, explorer and saved-layout commands. The old toolbar-only `WorkspaceMenu.tsx` was removed. These are ordinary repository source and work without an external component server.

When available, search Watermelon's catalog and inspect installable source before building a new control. Source-backed examples used in this work were `dropdown-menu-5`, `alert-1`, `command-search-base`, `ui/card` and `card-3`. Original online entrypoints: `https://ui.watermelon.sh/components/dropdown-menu` and `https://ui.watermelon.sh/components/alerts`. The original machine also had Ultimate Frontend's Watermelon sources installed under a personal skills folder. Do not assume that folder exists on another machine. Missing MCP/skill tools are not a blocker to using the repository's already adapted components.

Follow the current Frosted Shell material, color roles, local fonts and radius hierarchy from root `DESIGN.md`. Respect `AGENTS.md`: violet only for actual activity, static material/atmospheric gradients, sharp high-opacity dense content, 120–220ms transform/opacity transitions with the exact easing, reduced-motion support and no idle rendering loops. Keep the approved compact Music proportions. Do not reproduce a library's sample colors, fake data or unrelated branding.

## CSS and pane sizing

Motion policy lives in `lib/motion-preference.ts` and `appearance.motion` (System / Full / Reduced). Old `reducedMotion: false` means System; true means Reduced. System remains the default. The user explicitly chose Full in the development preview on 6 November, after its real browser reported reduced motion and disabled every animation. Inspect the actual user's media preference, saved mode and computed styles before testing only an emulated browser. CSS media reductions are scoped under `:root:not(.full-motion)`; the explicit `reduce-motion` class still wins. Keep shared JS hooks and CSS in agreement. `verify-motion-preference.mjs` covers Full under OS reduction, persistence and runtime changes.

The everyday interaction layer now includes `chat/FridayComposer.tsx`, `workbench/AssistantTabList.tsx`, `ui/state-swap.tsx` and `styles/interaction-polish.css`. These adapt 21st/Animate UI patterns with the already installed Motion/Radix packages; no Animate UI runtime package is installed. ChatTab re-exports the composer for existing callers. Sources, task and skill chips sit inside its form, so all removal controls must keep `type="button"`. The dock retains its Terminal panel while hiding it from layout/accessibility during other tabs. Shared DialogContent supports focus return for store-controlled dialogs; Quick Capture uses Radix's open-focus event rather than React `autoFocus`, preserving the opener.

`src/styles/theme.css` imports `workspace.css`, `project-workspace.css`, `daily-work.css`, `refinement.css`, then `workbench.css`, followed by more rules in its own body. Later rules can override equally specific rules inside imported container queries. Use targeted specificity and verify computed styles rather than assuming import order.

`src/main.tsx` imports `operator-refinement.css` **after** `theme.css`. Include both in layout fixtures. Settings categories scroll at `.settings-scroll`; only Providers adds `.settings-scroll-providers` to keep its own two bounded panes. The category sidebar also scrolls at short heights. A running companion has far more content than the browser fallback card; use the dedicated fixture to check MagicDNS, pairing and the final paired-phone action.

The new workspace can reduce a route to a small pane while the overall window remains large. Viewport media queries alone are insufficient. Current boundaries:

- `.talk-column`: named `chat-pane`, with size containment for width/height queries.
- `.wb-route-host`: named `workspace-route`, inline-size containment.
- `.project-main`: named `project-pane`, inline-size containment.
- Short chat panes collapse the welcome to a compact heading; narrow panes omit starter descriptions before they overflow. Keep the composer accessible.
- Work dashboard columns, task input and filters respond to **project pane width**, not only window width. Project switchers collapse when the route becomes narrow.

Reproduce with a file beside Talk, AI work dock open, 1280×720 window; then 800×740 stacked panes. Also test Work with a nonempty task queue and dock open. Check inner scroll area bounds and reachable controls; `document.scrollWidth <= innerWidth` alone misses clipping inside an overflow-hidden card.

## Workspace state and files

`src/lib/workbench.ts` persists versioned browser storage, bounded documents/closed tabs, drafts, pinning, pane selection, orientation, ratio, saved layout and selected skill IDs. `FilePane.tsx` renders tabs/editors/previews. `WorkbenchShell.tsx` coordinates routes, native drop events, shortcuts, quick open, dock and layout. `ProjectExplorer.tsx` uses project-bound file state. `WorkDock.tsx` contains activity/context/changes/command sessions.

Native `workbench_commands.rs` supplies bounded reads and the Windows picker. `workbench-files.ts` connects native/browser files, attachments and reviewed saves. Verify stale disk content before committing a write; clear a draft only after read-back confirms the saved content. Keep dirty-close protection and selection restoration intact.

Tauri drag/drop coordinates are physical pixels; DOM hit testing uses CSS pixels, so account for `devicePixelRatio`. A drop on the composer attaches context; a drop in a file pane opens it. Browser file imports/downloads are a separate path from native absolute paths.

PDF preview accepts bounded PDF input and uses blob objects; CSP allows `object-src blob:`. Do not broaden it to arbitrary embedded content merely to fix a preview. CSV/TSV parsing lives in `file-preview.ts` and is bounded.

Command sessions in the dock use existing reviewed runs. They are **not a persistent interactive PTY**. The extension marketplace now supports bundled skills/plugins, local/raw-GitHub package imports and live official MCP Registry search/pagination. components/extensions/McpSection.tsx handles native setup, discovered tools and reviewed-call requests; lib/mcp.ts validates state and rejects stale polling replies. Plugins remain declarative command packages. Browser preview cannot execute MCP tools; OAuth and automatic package installation are not implemented.

## Creative Studio and slash commands

Work → Studio contains Nodes, Web, 3D, Motion and Video editors. `lib/creative/schema.ts` bounds versioned documents; `store.ts` owns immutable undo snapshots, revisions, dirty saves and in-flight import ownership. Native documents/assets use `creative_commands.rs` and SQLite; browser documents/assets and recoverable drafts use IndexedDB. Project ZIPs include binary assets. Node connections never run a tool; selected-step review uses the existing owned chat/run path. Web previews are opaque sandbox frames. Three renders on demand. Motion and Video playback run frames only while active and stop on hiding/unmounting.

Video Studio adapts OpenCut Classic at `cf5e79e919144200294fb9fed22a222592a0aeea`, rather than the rewriting main app. `lib/opencut/` records original algorithms, hashes, MIT attribution, supported SceneTracks and source-trim split rules. Rendering uses the separate lazy Mediabunny WebCodecs exporter and offline audio mix. Effects, masks, retiming and upstream cloud/plugin services are excluded. See ADRs 028–030 and `docs/creative-suite.md` for media/export limits.

`lib/slash-commands.ts`, `chat/SlashPicker.tsx` and `FridayComposer.tsx` provide keyboard/IME-aware local commands and enabled plugin commands. Exact names precede description matches (`/video` must not choose `/motion`). `lib/chat-draft.ts` retains each thread's draft across navigation. Local editor commands do not send provider requests; plugins enter the existing reviewed path. Browser regressions: `verify-creative-suite.mjs` and `verify-opencut.mjs`, using Vite and an existing Playwright/Chromium installation.

## Custom intelligent OpenUI

The user means FRIDAY's own generated, reactive view system under `src/components/intelligent-ui/`, not a separate OpenUI product or only the app's opening screen.

- `types.ts`, `parser.ts`, `examples.ts` define the actual grammar and AST.
- `IntelligentUIRenderer.tsx` evaluates references/functions, maintains state and renders primitives. Inspect exact component argument order; the positional Grid column count was previously wrong.
- `recovery.ts` bounds input (currently 200,000 characters and nesting depth 48), detects incomplete/mismatched input, and keeps failures local.
- `state.ts` retains interactive variables by source in a bounded in-memory map. It survives component remounts in the process; it is not durable across a reload.
- The renderer keeps the last complete source while an incomplete update streams within that mount, provides source access, and isolates render failures with an error boundary.

Never render arbitrary generated object values directly as React text, evaluate generated JavaScript, or let a failed generated card replace the conversation. Preserve source editing and opening beside chat. Validate grammar with source/tests rather than an external OpenUI API assumed from the name.

The 9 November repair keeps actions separate from value evaluation. Supported Button actions are `@CopyToClipboard(value)` (including named/referenced forms) and setting a declared `$state` variable true; unsupported/cyclic actions are disabled. Copy evaluates state only on click and reports failure. Reference traversal sets are per operand. Flashcards/table sorting/segments expose keyboard and selected/expanded/sort semantics. Shared Button font-size token classes need `length:` labels so tailwind-merge does not discard their foreground colors. See `verify-openui-actions.mjs` for real DOM/contrast/reduced-motion coverage.

## Frontend checks

Use `pnpm check`, focused Vitest tests, `pnpm build` and the browser scripts described in `commands.md`. For affected behavior include `tests/workbench.test.ts`, `file-preview.test.ts`, `extensions.test.ts`, `openui-recovery.test.ts`, `intelligent-ui.test.ts`, project/settings/streaming tests as relevant. Inspect generated screenshots; passing coordinates without a visual review can still miss poor spacing or typography.

The command dialog's accessible title/description must live inside its portal content. Tailwind `translate-*` utilities can conflict with manual transform/translate CSS; the repaired palette uses `top-[16vh] translate-y-0` while preserving horizontal centering.
