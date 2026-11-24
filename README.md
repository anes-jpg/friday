<div align="center">

# FRIDAY.

A Windows desktop assistant with local speech, project workspaces, research tools, and an Android companion.

**Windows 10 / 11** · **Tauri 2 + React 19 + Rust** · **Local speech** · **Development preview**

[Downloads](#downloads) · [Screenshots](#a-look-inside) · [Extensions](#skills-plugins-and-mcp) · [Build from source](#get-started) · [Architecture](#how-it-fits-together) · [2026 roadmap](#2026-rollout-roadmap)

![FRIDAY project workspace with tasks, saved context, and checkpoints](docs/images/workspace.png)

</div>

Type or dictate a request, review the plan, and follow its progress. Each project keeps its own tasks, notes, sources, and model provider. Attach a folder for file and terminal tools, or use a workspace without one.

The interface follows [Atmospheric Halftone OS](DESIGN.md): dark surfaces, halftone edges, and violet for active work and focus.

**Source update — 10 November 2026:** the workspace now includes Connections Hub, client leads and proposal drafts, project knowledge search, scheduled website checks, a creator calendar with captioned MP4 export, and guided Better T Stack website setup. Read the [implementation and verification record](docs/product-workflows-verification-2026-11-10.md) for tested scope and remaining native checks. The downloadable October installers below and the local 9 November installation predate this update. A frontend build updates `dist/`; updating the Windows app requires a new Tauri build.

## Downloads

![FRIDAY preview packages for Windows and Android](docs/images/releases/friday-release-cover.png)

| Windows setup | Windows Installer | Android companion |
| --- | --- | --- |
| [![Windows EXE setup cover](docs/images/releases/friday-windows-exe-cover.png)](https://github.com/anes-jpg/friday/releases/download/v1.0.0-preview.20261030/FRIDAY-1.0.0-windows-x64-setup.exe) | [![Windows MSI cover](docs/images/releases/friday-windows-msi-cover.png)](https://github.com/anes-jpg/friday/releases/download/v1.0.0-preview.20261030/FRIDAY-1.0.0-windows-x64.msi) | [![Android companion APK cover](docs/images/releases/friday-android-cover.png)](https://github.com/anes-jpg/friday/releases/download/v1.0.0-preview.20261030/FRIDAY-Companion-1.1-android-debug.apk) |
| **[Download EXE](https://github.com/anes-jpg/friday/releases/download/v1.0.0-preview.20261030/FRIDAY-1.0.0-windows-x64-setup.exe)** · v1.0.0 | **[Download MSI](https://github.com/anes-jpg/friday/releases/download/v1.0.0-preview.20261030/FRIDAY-1.0.0-windows-x64.msi)** · v1.0.0 | **[Download APK](https://github.com/anes-jpg/friday/releases/download/v1.0.0-preview.20261030/FRIDAY-Companion-1.1-android-debug.apk)** · v1.1 |
| Windows 10 / 11, x64. Installs for your account. | Windows 10 / 11, x64. Uses Windows Installer. | Android 7+ for typed requests. Android 12+ and a local recognition service for dictation. |

These are **development previews**: Windows packages are unsigned, and Android uses a debug certificate. Choose one Windows installer. The phone app needs FRIDAY running on Windows and a separately provisioned companion Python runtime. Clean-machine installation and phone hardware checks are still pending.

[Release and setup guide](https://github.com/anes-jpg/friday/releases/tag/v1.0.0-preview.20261030) · [SHA-256 checksums](https://github.com/anes-jpg/friday/releases/download/v1.0.0-preview.20261030/SHA256SUMS.txt) · [Installation instructions](docs/releases/INSTALL.md)

[Download the matching October development source](https://github.com/anes-jpg/friday/releases/download/v1.0.0-preview.20261030/FRIDAY-preview-2026-10-30-source.zip). It includes that release's companion/research snapshot, file hashes and local Rust speech wrappers. The current branch contains newer features. Model weights and Python environments are separate prerequisites.

## A look inside

Screenshots show the browser preview with example projects and provider profiles. Native Windows tools and speech require the desktop app.

### Onboarding

Start from a software, research, or everyday goal. The guide is optional and saves progress when you leave for Settings or a workspace.

![Resumable first-use guide with software, research, and everyday-work entry points](docs/images/onboarding.png)

<table>
<tr>
<td width="50%"><strong>Project setup</strong><br />Custom goals, optional folders and presets, a saved provider, and a response language.</td>
<td width="50%"><strong>Project tasks</strong><br />Searchable tasks, priorities, status, and actions for the selected project.</td>
</tr>
<tr>
<td><img src="docs/images/project-setup.png" alt="Flexible project setup with an optional folder and editable goal" /></td>
<td><img src="docs/images/project-tasks.png" alt="Project task table with priorities and contextual actions" /></td>
</tr>
<tr>
<td><strong>Today</strong><br />Tasks, captures, and saved checkpoints.</td>
<td><strong>Model providers</strong><br />Local or remote OpenAI-compatible endpoints, exact model names, API mode, and credentials.</td>
</tr>
<tr>
<td><img src="docs/images/today.png" alt="Daily work dashboard showing a task queue and saved context" /></td>
<td><img src="docs/images/providers.png" alt="Provider settings with local and remote example profiles" /></td>
</tr>
</table>

## What you can do today

| Area | Available in the codebase |
| --- | --- |
| Conversations | Typed requests, streaming answers, conversation history, source context, and structured answer views. |
| Voice | Local recognition and speech components, push-to-talk controls, readiness reporting, and interruption. Requires a provisioned speech runtime and models. |
| Projects | Custom goals, optional folders and presets, per-project providers, response languages, references, tasks, notes, and checkpoints. |
| Daily work | Quick capture, a task queue, saved sources, routines, reminders, and resuming work with its context. |
| Developer tools | Native project file browsing and editing, terminal commands, Git views, and website previews. |
| Creative Studio | Executable reviewed node workflows, responsive HTML, 3D objects/GLB, keyframe animation and an OpenCut-based clip timeline with captioned MP4/WebM export and PNG thumbnails. Project saves, recovery, undo/redo and portable media packages. |
| Project workflows | Client leads, editable proposals/outreach drafts, follow-up tasks, local knowledge search with citations, scheduled HTTP website checks, and a creator content calendar. |
| Website builder | Resumable Better T Stack setup with business, client portal, operations dashboard and content presets; reviewed generation, installation, local database setup, checks, builds and managed previews. Official generator smoke verification is still pending. |
| Slash commands | Keyboard/IME-aware chat picker for `/nodes`, `/web`, `/3d`, `/motion`, `/video`, navigation and enabled reviewed plugin commands. |
| Skills and plugins | Marketplace/Installed views, import and edit instructions, reviewed command packages, enable/disable, and per-request selection. |
| MCP servers | Official-registry search, saved HTTP/stdio connections, public-client OAuth sign-in, guided local runtime/package recipes, tool discovery and explicitly reviewed calls. Native credentials stay in Windows Credential Manager. |
| Timers and music | Title-bar popovers without resizing the workspace; persistent countdown timers and Windows media-session metadata/transport controls. Play resumes an existing player; it does not search a music catalog. |
| Motion | Finite navigation, card and overlay transitions; System, Full and Reduced motion settings in Appearance. |
| Maps and research | Map browsing, place details, selected-business research, source links, and a business-to-website workflow. External sources can be unavailable. |
| Control and recovery | Plans, tiered confirmation, execution history, and undo receipts for supported reversible actions. |
| Android companion | Preview client for reviewed requests, desktop progress, approval previews, results, and receipt-specific undo. Requires pairing and the companion runtime. |

The spatial control room, multi-agent visualizer, some telemetry layers, and parts of browser automation contain demonstration or placeholder behavior. Wake-word activation is unavailable. The companion has automated protocol checks; physical phone use, remote networking, and native voice still need end-to-end testing.

## Creative Studio

Open **Work → Studio** or use a slash command in chat. Nodes keep briefs, branches and reviewed outputs together. The Windows workflow runner executes connected steps, saves outputs, pauses for review and native approval, and supports cancellation and explicit recovery/retry. Web Studio edits sections or full source with an isolated interactive preview and HTML export. 3D Studio edits shapes, transforms and materials and exchanges embedded GLB models. Motion Studio animates layers and keyframes.

**Video Studio uses OpenCut Classic as its foundation**, with a local media bin, main/overlay/audio tracks, frame snapping, source trims, splitting, clip properties and undo. It integrates OpenCut's editing core with FRIDAY's project storage and local renderer; it is an adapted core, rather than the complete upstream application. Accounts, cloud assets, effects, masks and retiming are not included.

Save/reopen an editable project or export its media package. Video exports preserve source timing and audio in MP4 or WebM when the device supports the required WebCodecs encoders. Import SRT as editable captions and export the playhead as a PNG thumbnail. Work → Creator keeps briefs, scripts, planned dates and linked Studio documents together. Read the [creator pipeline evidence](docs/creator-pipeline-2026-11-10.md) and [creative workspace guide](docs/creative-suite.md) for limits, controls and attribution.

## Skills, plugins and MCP

Open **Library → Extensions** to browse the marketplace or manage installed abilities. Skills guide a request; plugins bundle instructions and existing reviewed commands; MCP servers connect external tools.

![FRIDAY extension marketplace with category navigation and built-in skills](docs/images/extensions-marketplace.png)

The built-in collection includes Web Studio, Creative Direction, Cited Research, Reviewed Coding, Project Checks, Connected Toolkit and Browser Research. Import your own `SKILL.md`, `friday-plugin.json` or repository catalog. Packages start disabled until you enable them.

The MCP section reads the **official MCP Registry**, with publisher identity, versions, setup metadata and pagination. Review a listing, save its configuration, then explicitly connect it from Installed. Remote connections support Streamable HTTP with an optional bearer token; local connections use an installed executable and separate arguments. Discovered tools are exposed through `mcp.tools` and `mcp.call`; calls require explicit Red confirmation and stale sessions cannot reuse an older approval.

Browser preview can browse the registry and manage local skills/plugins. Native MCP execution requires Windows. Connections Hub supports public-client OAuth with PKCE, reconnect refresh and local sign-out; compatible service registration is required and live account sign-in remains unverified. Guided setup discovers an installed Node.js/npm or uv runtime and prepares a reviewed package recipe. Connecting that recipe can download and execute the selected package. Custom HTTP headers, legacy SSE and runtime installation remain outside this flow. Plugins are declarative workflows. Read the [setup guide](docs/extensions-marketplace.md) and [OAuth compatibility boundaries](docs/adr/033-mcp-oauth.md).

## How it fits together

The React interface presents work and context. Tauri connects it to the Rust runtime, which owns execution, approval, recovery, and local records. Local speech helpers provide recognition and playback. The model endpoint comes from the selected provider profile; optional Python tools extend the desktop runtime.

![FRIDAY Floorplan overview connecting the desktop, Windows runtime, local records, helpers, and outside services](docs/images/floorplan-overview.png)

<details>
<summary><strong>Open the desktop subsystem view</strong></summary>

![Floorplan detail showing FRIDAY's desktop navigation, conversation, project, daily-work, and map modules](docs/images/floorplan-desktop.png)

</details>

[Download the interactive Floorplan](https://raw.githubusercontent.com/anes-jpg/friday/master/docs/architecture/index.html) and open the saved HTML in a browser. It includes file descriptions, connections, and guided flows in one offline file. GitHub displays HTML as source; the downloaded map supports navigation without a hosted service. See [map notes](docs/architecture/README.md) for scope and attribution.

| Directory | Responsibility |
| --- | --- |
| [`src/`](src) | React screens, state, UI components, and the desktop command bridge. |
| [`src-tauri/`](src-tauri) | Native Windows integration, task execution, providers, speech, tools, and SQLite persistence. |
| [`core/`](core) | Local speech adapter and optional Python tools. |
| [`agent-workspace/`](agent-workspace), [`plugins_and_skills/`](plugins_and_skills), [`desktop/`](desktop) | Preserved Python experiments. Their presence and historical session notes do not establish integration with the native runtime. |
| [`scripts/`](scripts) | Local services, maintenance, and browser verification. |
| [`android-client/`](android-client) | Android companion development. |
| [`tests/`](tests) | Frontend logic, component, and helper regressions. |
| [`docs/`](docs) | Architecture decisions, engineering reviews, plans, and screenshots. |

## Get started

### Explore the interface

Use Node.js, pnpm, and Git. From the repository root:

```powershell
git clone https://github.com/anes-jpg/friday.git
cd friday
pnpm install --frozen-lockfile
pnpm dev
```

Open `http://localhost:1420/?surface=console`. The browser preview supports planning and UI exploration. Windows commands, protected credentials, folder picking, and native speech are available in the desktop app.

### Run the Windows app

Install the Rust toolchain, Microsoft C++ Build Tools with a Windows SDK, and WebView2. Provision the local assets listed in [`tauri.conf.json`](src-tauri/tauri.conf.json), then run:

```powershell
pnpm tauri dev
```

Model weights and generated runtimes are intentionally excluded from Git. Native builds now need the prepared `resources/speech/` directory. [`prepare_speech_runtime.py`](scripts/prepare_speech_runtime.py) assembles and verifies a private offline Python/Whistle/Piper bundle from locked local inputs; release speech uses that bundle, while `FRIDAY_PYTHON` remains an explicit override. Settings → Voice reports file/service readiness and can retry the owned local service. See [speech preparation, evidence and release limits](docs/speech-verification-2026-11-10.md). The current local validation uses Python 3.12.0; an updated patch, redistribution materials, clean-machine and physical voice checks remain required before public release. Companion Python setup remains separate.

In **Settings → Providers**, save the base URL, exact model name, API mode, and credentials for your provider. Test the connection before sending work. You can save several profiles and select a different one in each project.

### Build Windows installers

The current package version is **1.0.0**. With native prerequisites and local resources available:

```powershell
pnpm tauri build --bundles 'nsis,msi'
```

Outputs are written under `src-tauri/target/release/bundle/`: NSIS EXE and WiX MSI. Release signing, update delivery, and clean-machine installation are separate rollout gates.

## Controls

| Shortcut | Action |
| --- | --- |
| `Alt+Shift` | Hold to speak and release to submit; tap to toggle listening. |
| `Escape` | Interrupt the active turn or dismiss the current overlay. |
| `Ctrl+K` | Open the command palette. |
| `F11` | Toggle fullscreen. |
| `Ctrl+Shift+F11` | Open the spatial control room. |
| `Ctrl+Alt+Space` | Default quick capture shortcut; configurable in daily workflow settings. |

## Verification

```powershell
pnpm check
pnpm exec vitest run --maxWorkers 2
pnpm build
cargo test --manifest-path src-tauri/Cargo.toml --lib
```

On Windows, use `powershell -NoProfile -File src-tauri/test-native.ps1 -Filter mcp_` for the focused MCP tests; the helper embeds the Common Controls manifest required by the test executable. MCP HTTP tests need normal access to Windows' certificate store.

The 6 November marketplace verification passed **268 frontend tests across 42 files**, **5 native MCP/approval tests**, the production frontend build, and browser checks for installation, connection-management IPC, responsive layout and intermediate animation frames. A live registry check loaded 24 entries and 48 after pagination without connecting any server. Test scripts: [`verify-marketplace.mjs`](scripts/verify-marketplace.mjs) and [`verify-mcp-registry.mjs`](scripts/verify-mcp-registry.mjs). These accept paths to an existing Playwright installation, Chromium, and the preview origin. Native server tests use isolated HTTP/stdio peers; the UI connection fixture uses sample data. Actual third-party authentication and the newly rebuilt Windows app still need a smoke test.

The subsequent creative-suite checkpoint passed **283 frontend tests across 45 files**, **4 native creative-document tests**, and the production frontend build. [`verify-creative-suite.mjs`](scripts/verify-creative-suite.mjs) checks edited GLB content, decoded animation frames/audio, responsive HTML, draft recovery and portable packages. [`verify-opencut.mjs`](scripts/verify-opencut.mjs) checks imported footage, trim/split continuity, undo, decoded export pixels, audio gain and cancellation. These scripts require Vite and the existing Playwright/Chromium paths. Bounded Vitest workers avoid the previously observed full-suite import timeout on this development machine.

The onboarding review covers repeated project switching, custom setup, field errors and focus, draft protection, saved guide progress, small windows, long content, and reduced motion. Read the [verification notes](docs/onboarding-review-2026-10-30.md). Browser regression and screenshot scripts reuse an existing Playwright installation and Chromium; they add no project dependency.

Voice latency budgets are engineering targets. The UI review does not establish microphone accuracy, audible playback, or native voice performance. Production bundling currently reports large-chunk and mixed-import warnings.

## Data and control

- Speech recognition and synthesis are designed to run locally. Model requests go to the local or remote provider you choose.
- Desktop workspace records live locally in SQLite. Browser-preview records use browser storage.
- Native provider credentials are isolated in Windows Credential Manager and are not returned to the settings UI.
- Attached files, captured sources, and selected context can be included in model requests. Map, research, and optional cloud tools contact their configured services.
- Undo applies to supported actions with receipts. Confirmations and results should be assessed against the actual run history.

## Contributing

Start with [AGENTS.md](AGENTS.md), [DESIGN.md](DESIGN.md), and the [architecture decisions](docs/adr). Preserve the design laws, keep provider choices flexible, and verify behavior before claiming success. New dependencies require an ADR.

Continuing with another AI or coding harness? Read [FRIDAY_HANDOFF.md](FRIDAY_HANDOFF.md) and the portable [FRIDAY continuity skill](skills/friday-continuity/SKILL.md). They preserve architecture, commands, current changes, verification evidence and unfinished work without requiring the original chat.

The repository does not currently include a root project license. Bundled assets and the Floorplan export retain their own license notices. OpenCut and DeepSeek adaptations retain MIT notices in [`docs/notices/`](docs/notices); the unmodified Mediabunny package retains its MPL-2.0 license and corresponding-source link in the [creative workspace guide](docs/creative-suite.md).

## 2026 rollout roadmap

Updated **6 November 2026**. Planned work for **November–December**; dates depend on testing and release readiness.

| Feature or improvement | 2026 status / target |
| --- | --- |
| Project switching and setup | Shipped in October: fixed accumulating labels; added optional folders and presets, custom goals and languages, provider choice, and draft protection. |
| Onboarding | Shipped in October: saved guide progress, optional setup, keyboard focus, small-window and reduced-motion checks. |
| Extension marketplace | Implemented in November source: skills, plugins, official MCP Registry, reviewed HTTP/stdio calls, public-client OAuth and guided runtime/package recipes. Live service compatibility remains to be verified. |
| Live activities and motion | Implemented in November source: title-bar timer/music overlays and configurable motion. Verify supported music players in the next Windows build. |
| Creative Studio | Implemented in November source: node workflows, Web/3D/Motion editors, OpenCut video foundation, slash commands and local exports. Verify the rebuilt Windows app before release. |
| Research reliability | Preserve source links, prices, excerpts, and retrieved images; explain when a source cannot be read. |
| Business research controls | Improve branch selection, cancellation, and rejection of late results. |
| Android companion | Test readable history, local dictation, paired requests, approvals, and undo on phones. |
| Private remote access | Verify hotspot and Tailscale pairing, revocation, reconnection, and gateway shutdown. |
| Voice setup and performance | Simplify Python/model setup; measure microphone, playback, interruption, and latency on Windows hardware. |
| Installers and updates | Sign packages, verify updates, and test installation on clean Windows machines. |
| Documentation | Refresh screenshots and Floorplan as features change; keep preview limitations visible. |
