# Frontend, design and custom intelligent OpenUI

## Stack and existing design

React 19, TypeScript, Vite 6, Tailwind 4, Zustand, TanStack Query, existing Radix/shadcn controls, cmdk and lucide icons. This is not a Next.js app. Check `package.json`, `pnpm-lock.yaml`, `components.json`, `vite.config.ts` before adopting APIs.

The user's 30 October direction was explicit: the UI was buggy and overly improvised; lean more on **Watermelon** elements. Use existing components in `src/components/ui/` and the Watermelon adaptations `WorkspaceCard.tsx`, `WorkspaceMenu.tsx`, the command palette and companion alerts. These are ordinary repository source and work without an external component server.

When available, search Watermelon's catalog and inspect installable source before building a new control. Source-backed examples used in this work were `dropdown-menu-5`, `alert-1`, `command-search-base`, `ui/card` and `card-3`. Original online entrypoints: `https://ui.watermelon.sh/components/dropdown-menu` and `https://ui.watermelon.sh/components/alerts`. The original machine also had Ultimate Frontend's Watermelon sources installed under a personal skills folder. Do not assume that folder exists on another machine. Missing MCP/skill tools are not a blocker to using the repository's already adapted components.

Retain neutral dark/bone surfaces, local fonts and halftone identity from `DESIGN.md`. Respect the stronger constraints in `AGENTS.md`: 16px panels, 8px controls, violet only for activity/state, no decorative gradients, transform/opacity transitions and reduced-motion support. Do not reproduce a library's sample colors, fake data or unrelated branding.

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

## Frontend checks

Use `pnpm check`, focused Vitest tests, `pnpm build` and the browser scripts described in `commands.md`. For affected behavior include `tests/workbench.test.ts`, `file-preview.test.ts`, `extensions.test.ts`, `openui-recovery.test.ts`, `intelligent-ui.test.ts`, project/settings/streaming tests as relevant. Inspect generated screenshots; passing coordinates without a visual review can still miss poor spacing or typography.

The command dialog's accessible title/description must live inside its portal content. Tailwind `translate-*` utilities can conflict with manual transform/translate CSS; the repaired palette uses `top-[16vh] translate-y-0` while preserving horizontal centering.
