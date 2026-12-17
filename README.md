<div align="center">

# FRIDAY.

FRIDAY is a Windows desktop operator with local speech, project workspaces, reviewed tool execution, research and creative workflows, and an Android companion. The repository is active development source; the public preview packages below are older builds.

**Windows 10 / 11** · **Tauri 2 + React 19 + Rust** · **Local speech** · **Development preview**

[Downloads](#downloads) · [BrandKit](#brand-studio-and-editable-mockups) · [Screenshots](#a-look-inside) · [Extensions](#skills-plugins-and-mcp) · [Build from source](#get-started) · [Architecture](#how-it-fits-together) · [Current status](#current-development-and-release-status)

</div>

Type or dictate a request, review the plan, and follow its progress. Each project keeps its own tasks, notes, sources, and model provider. Attach a folder for file and terminal tools, or use a workspace without one.

The interface follows the user-approved [Frosted Shell design](DESIGN.md), with readable work surfaces, restrained materials, and violet reserved for activity and selected interaction states.

**Source checkpoint — 13 December 2026:** current source includes the Agency HQ BrandKit work described below. The downloadable October packages do not contain this source. The browser preview is useful for reviewing frontend workflows; it cannot establish native Windows behavior or release readiness. A frontend build updates `dist/`; the installed Windows app requires a matching Tauri build.

## Downloads

![FRIDAY preview packages for Windows and Android](docs/images/releases/friday-release-cover.png)

| Windows setup | Windows Installer | Android companion |
| --- | --- | --- |
| [![Windows EXE setup cover](docs/images/releases/friday-windows-exe-cover.png)](https://github.com/anes-jpg/friday/releases/download/v1.0.0-preview.20261030/FRIDAY-1.0.0-windows-x64-setup.exe) | [![Windows MSI cover](docs/images/releases/friday-windows-msi-cover.png)](https://github.com/anes-jpg/friday/releases/download/v1.0.0-preview.20261030/FRIDAY-1.0.0-windows-x64.msi) | [![Android companion APK cover](docs/images/releases/friday-android-cover.png)](https://github.com/anes-jpg/friday/releases/download/v1.0.0-preview.20261030/FRIDAY-Companion-1.1-android-debug.apk) |
| **[Download EXE](https://github.com/anes-jpg/friday/releases/download/v1.0.0-preview.20261030/FRIDAY-1.0.0-windows-x64-setup.exe)** · v1.0.0 | **[Download MSI](https://github.com/anes-jpg/friday/releases/download/v1.0.0-preview.20261030/FRIDAY-1.0.0-windows-x64.msi)** · v1.0.0 | **[Download APK](https://github.com/anes-jpg/friday/releases/download/v1.0.0-preview.20261030/FRIDAY-Companion-1.1-android-debug.apk)** · v1.1 |
| Windows 10 / 11, x64. Installs for your account. | Windows 10 / 11, x64. Uses Windows Installer. | Android 7+ for typed requests. Android 12+ and a local recognition service for dictation. |

These are **historical development previews from 30 October 2026**: Windows packages are unsigned, and Android uses a debug certificate. They predate the current source and are not current-release downloads. The phone app needs FRIDAY running on Windows and a separately provisioned companion Python runtime. Clean-machine installation and phone hardware checks are still pending.

[Release and setup guide](https://github.com/anes-jpg/friday/releases/tag/v1.0.0-preview.20261030) · [SHA-256 checksums](https://github.com/anes-jpg/friday/releases/download/v1.0.0-preview.20261030/SHA256SUMS.txt) · [Installation instructions](docs/releases/INSTALL.md)

[Download the matching October development source](https://github.com/anes-jpg/friday/releases/download/v1.0.0-preview.20261030/FRIDAY-preview-2026-10-30-source.zip). It includes that release's companion/research snapshot, file hashes and local Rust speech wrappers. The current branch has moved on; model weights and Python environments remain separate prerequisites. No current-source installer or public release is represented by these links.

## A look inside

The captures below show the current Frosted Shell and BrandKit work under review: the command surface, an editable identity study, and the dedicated Brand Studio workspace. They are browser previews, not proof of native Windows behavior.

<table>
<tr>
<td width="50%"><strong>Frosted Shell command surface</strong><br />Voice-first entry, project context, active work and readable control surfaces.</td>
<td width="50%"><strong>Editable identity study</strong><br />A coordinated visual system with editable fields and artwork pages.</td>
</tr>
<tr>
<td><img src="docs/images/friday-home-frosted-shell-2026-12-12.png" alt="FRIDAY Frosted Shell home surface with voice-first composer, project workspace and active work cards" /></td>
<td><img src="docs/images/brandkit-editable-identity-2026-12-09.png" alt="FRIDAY BrandKit identity study with editable brand controls and six exportable artwork pages" /></td>
</tr>
<tr>
<td><em>Browser preview, 12 December 2026.</em></td>
<td><em>Browser preview, 9 December 2026.</em></td>
</tr>
<tr>
<td colspan="2"><strong>Dedicated Brand Studio workspace</strong><br />Section navigation, readable mockup gallery, pure-black work field, and adjustable frosted inspector.</td>
</tr>
<tr>
<td colspan="2"><img src="docs/images/brandkit-studio-workspace-2026-12-13.png" alt="FRIDAY Brand Studio with a left section rail, pure-black canvas, six editable bakery applications, and one resizable frosted controls panel" /></td>
</tr>
<tr>
<td colspan="2"><em>Browser preview, 13 December 2026. The six application previews are adaptive and remain editable in Brand Studio.</em></td>
</tr>
</table>

## What you can do today

| Area | Available in the codebase |
| --- | --- |
| Conversations | Typed requests, streaming answers, conversation history, source context, and structured answer views. |
| Voice | Local recognition and speech components, push-to-talk controls, readiness reporting, and interruption. Requires a provisioned speech runtime and models. |
| Projects | Custom goals, optional folders and presets, per-project providers, response languages, references, tasks, notes, and checkpoints. |
| BrandKit | Editable client design profiles and identity studies, with review/history, structured brand data, implementation-ready `DESIGN.md`, guideline HTML, and identity-kit exports. Supported mockup scenes expose mapped artwork placements that can be edited separately from their photographic renders. |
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

## Brand Studio and editable mockups

Brand Studio keeps client-specific design decisions in an editable profile: strategy, audience, voice, logo use, semantic colors, typography, imagery, composition, website/store guidance, production notes, sources, and unresolved decisions. From a captured revision, FRIDAY can export matching `DESIGN.md`, JSON and guideline HTML, or include the profile in the identity-kit bundle. The profile is a working handoff; it does not imply client approval or invent missing brand facts.

The supplied-reference workflow now maps prepared photographic scenes to editable artwork faces. The December 2026 local review pack covers **40 scene variants, 107 visible editable faces, and 12 board exports**. Artwork can be adjusted as SVG and rendered into the scene as PNG; the original scene and source provenance remain distinct. Reference archives and source PSDs are local user assets and are not bundled in this repository. FRIDAY does not edit arbitrary PSD smart objects or reproduce every Photoshop filter. Browser verification used fixture-backed native persistence and clipboard, so it proves the reviewed browser workflow only; print production and client art direction still require human review.

See the [reference-quality review](docs/brandkit-reference-quality.md), the [supplied-mockup implementation plan](docs/plans/brand-reference-supplied-mockups-2026-12-12.md), and the [Agency HQ design-profile plan](docs/plans/agency-design-profile-2026-12-12.md) for evidence and open gaps. The latest mockup browser gate passed **710 checks** across the prepared scenes and exports; this is not a Photoshop-equivalence, print-certification, or native-release claim.

## Creative Studio

Open **Work → Studio** or use a slash command in chat. Nodes keep briefs, branches and reviewed outputs together. The Windows workflow runner executes connected steps, saves outputs, pauses for review and native approval, and supports cancellation and explicit recovery/retry. Web Studio edits sections or full source with an isolated interactive preview and HTML export. 3D Studio edits shapes, transforms and materials and exchanges embedded GLB models. Motion Studio animates layers and keyframes.

**Video Studio uses OpenCut Classic as its foundation**, with a local media bin, main/overlay/audio tracks, frame snapping, source trims, splitting, clip properties and undo. It integrates OpenCut's editing core with FRIDAY's project storage and local renderer; it is an adapted core, rather than the complete upstream application. Accounts, cloud assets, effects, masks and retiming are not included.

Save/reopen an editable project or export its media package. Video exports preserve source timing and audio in MP4 or WebM when the device supports the required WebCodecs encoders. Import SRT as editable captions and export the playhead as a PNG thumbnail. Work → Creator keeps briefs, scripts, planned dates and linked Studio documents together. Read the [creator pipeline evidence](docs/creator-pipeline-2026-11-10.md) and [creative workspace guide](docs/creative-suite.md) for limits, controls and attribution.

## Skills, plugins and MCP

Open **Library → Extensions** to browse the marketplace or manage installed abilities. Skills guide a request; plugins bundle instructions and existing reviewed commands; MCP servers connect external tools.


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

The Tauri package metadata remains **1.0.0**; this is not a statement that the current source has a matching published release. With native prerequisites and local resources available:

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

The latest focused Agency HQ profile checks passed **72/72 tests**, and `pnpm check` passed on that source checkpoint. The supplied-mockup browser gate separately passed **710 checks** using fixture-backed native persistence and clipboard. These checks cover the described BrandKit workflows; they do not certify the complete FRIDAY application or its Windows release.

```powershell
pnpm check
pnpm exec vitest run --maxWorkers 2
pnpm build
cargo test --manifest-path src-tauri/Cargo.toml --lib
```

On Windows, use `powershell -NoProfile -File src-tauri/test-native.ps1 -Filter mcp_` for the focused MCP tests; the helper embeds the Common Controls manifest required by the test executable. MCP HTTP tests need normal access to Windows' certificate store.

Older feature-specific checks below are dated evidence from their named checkpoints, not a fresh full-suite result for the current working source. The 6 November marketplace checkpoint passed **268 frontend tests across 42 files**, **5 native MCP/approval tests**, and its production frontend/browser checks. A live registry check loaded 24 entries and 48 after pagination without connecting any server. Test scripts: [`verify-marketplace.mjs`](scripts/verify-marketplace.mjs) and [`verify-mcp-registry.mjs`](scripts/verify-mcp-registry.mjs).

The creative-suite checkpoint passed **283 frontend tests across 45 files**, **4 native creative-document tests**, and its production frontend build. [`verify-creative-suite.mjs`](scripts/verify-creative-suite.mjs) checks edited GLB content, decoded animation frames/audio, responsive HTML, draft recovery and portable packages. [`verify-opencut.mjs`](scripts/verify-opencut.mjs) checks imported footage, trim/split continuity, undo, decoded export pixels, audio gain and cancellation. These results are historical feature evidence.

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

## Current development and release status

This checkout is a development snapshot, not a current public FRIDAY release. The October 2026 downloads are the older preview identified above. Current-source distribution still needs a fresh source-bound build and provenance check, Windows GUI and clean-machine acceptance, physical speech and latency checks, Android signing/update acceptance, and final release review.

BrandKit has a working editable-profile and reference-template workflow with focused browser and unit-test evidence. Its visual quality still needs business-specific art direction and review; a passing export or mapped surface does not establish an approved client identity. See [`skills/friday-continuity/references/current-state.md`](skills/friday-continuity/references/current-state.md) for the current engineering handoff and dated verification details.
