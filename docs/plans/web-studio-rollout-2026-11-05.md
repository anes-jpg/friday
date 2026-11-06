# FRIDAY Studio — rollout plan

5 November 2026 · Proposal, not implemented functionality.

## Direction agreed in this conversation

Build a creative workspace for **websites, interactive scenes and product demos**. The user likes ComfyUI's **node-based way of connecting work**; they do not want a literal ComfyUI installation or integration. No ComfyUI server, GPU requirement or model download is part of this plan.

The user tested the maps-data-to-website workflow: it worked and felt like a meaningful advance, but the experience felt like a set of tools and its output was a simple static page. The next release should improve the experience and the design quality of the deliverable together.

**Product promise:** turn a real brief into a considered design, a working project, and an editable workflow you can reuse. “Make the hero more editorial, keep the copy and contact details, then compare it with the current version” should be a normal interaction.

## First priority: make the existing journey feel crafted

Start inside the existing project workspace. Selecting a business should open one coherent Studio with its facts, references, files and previews already attached. Keep the project name, current stage and next useful action visible throughout.

Studio has two synchronized views of the same saved work:

- **Studio view:** Brief → Direction → Build → Refine → Deliver. A large preview, a focused inspector and a short conversational thread. Default view for getting a good result.
- **Canvas view:** inspect the nodes behind that work, connect inputs, branch a direction, choose a model for a step and rerun a section. A workflow loaded in either view must be identical in the other.

Preserve FRIDAY's violet activity signal, halftone identity, current window layout, local speech and project ownership. New UI uses existing Watermelon-derived controls. Keep technical logs and raw JSON in expandable details. A step shows what it needs, what it produced, whether the result is current, and what to do next.

### What a better website result means

Before generating files, establish audience, desired action, page scope and a concrete design direction. Present two inspectable directions using actual typography, spacing, section layouts and supplied or sourced imagery. Selecting one saves an editable project design brief.

The built site needs a deliberate type hierarchy, coherent spacing, appropriate content density, purposeful imagery, responsive composition and usable interactions. Include page depth when the brief calls for it: services, proof, about, detail pages and contact paths. Preserve verified business facts and flag missing information for the owner. Do not invent testimonials, staff, prices or integrations.

Choose the output architecture from the job:

| Project needs | Appropriate first choice |
| --- | --- |
| Fast brochure, landing page or campaign page | A polished static site can be the right result. |
| Product configurator, complex state or reusable app screens | A structured React/TypeScript workspace. |
| Interactive 3D presentation | A scene-based project with a mobile/static fallback and a performance budget. |
| CMS, authentication, payments or functional submission storage | Explicit service setup and integration work, with separate acceptance checks. |

Framework choice is not a quality score. A contact link and a working form are different deliverables; label and test the actual behavior.

## Rollout

Each release has a demonstrable user outcome. Sequence by these gates; commit calendar estimates only after the first working Studio slice.

| Release | User-visible outcome | Gate before moving on |
| --- | --- | --- |
| **0. Deliver the current foundation** | The installed app contains the already verified memory, routines and live browser features; About shows the exact build. | Build/verify the Windows release, retain a recovery copy and confirm launch identity. Current source verification is recorded separately; an old EXE is not evidence. |
| **1. Crafted Web Studio** | Maps or a voice brief opens one guided Studio. Choose a design direction, build a real site, refine it and export the project. A saved linear workflow backs the journey. | Complete a real business-site example with checked facts, desktop/mobile previews, substantive design review and working primary actions. Restart FRIDAY and reopen the same project and outputs. |
| **2. Editable node workflows** | Switch to Canvas; connect steps, branch two design directions, compare them and rerun affected work. Save a reusable “business website” workflow. | Changing the style affects the intended downstream results while retaining verified facts and unrelated edits. Cancel and restart safely. Saving a graph never executes it. |
| **3. Wider AI support** | Assign models to planning, coding, visual review and fast edits; use supported local/remote providers with visible capabilities. | Each enabled provider passes its relevant streaming/tool/media checks. A failed provider leaves recoverable work; fallback follows the user's configured privacy and spend choices. |
| **4. Assets, motion and interactive demos** | Project asset library, reusable components, design tokens, scene presets and product-demo sequences become connected nodes. | Assets can be traced to their source and reused; the demo works on narrow screens, respects reduced motion and has a usable fallback. |
| **5. Full creative delivery** | Build multiple deliverables from one approved brand/project: website, demo, social graphics, presentation and short video. | Deliverables share approved content and assets; export/reopen works. Publishing is an explicit reviewed action with a target and recorded result. |

The provider contract, artifact records and execution identities begin in Release 1. Release 3 expands coverage; it does not introduce a second execution system.

## Node model

Initial useful vocabulary:

| Node | Main output |
| --- | --- |
| Brief | Audience, purpose, constraints and intended deliverable |
| References | Selected maps facts, URLs, documents, screenshots and user notes |
| Design direction | Typography, palette, spacing, page structure and asset strategy |
| Content | Structured, source-aware copy and page data |
| Build | Proposed file changes tied to a project snapshot |
| Preview | A real local site and its build revision |
| Review | Findings tied to a specific preview/build, including visual and functional checks |
| Export | A checked local deliverable and manifest |

Later nodes add imported/generated assets, components, scenes, animation sequences, format conversions, explicit decisions and reusable groups. A node is an operation with typed inputs and outputs, not merely a prompt box. Incompatible connections should explain what is missing.

Every execution records the workflow revision, input/output IDs, chosen provider/model, prompt/template version, native run/action IDs, status and available usage data. Store files on disk with SQLite metadata; do not put large media or whole working folders into browser storage. Project brand context is distinct from global core memory.

Graph edits invalidate affected descendants, but do not silently rerun them. A graph snapshot remains fixed while its run is active. Reuse outputs only when inputs, implementation version and relevant model/settings match; flag time-sensitive research as needing refresh. A failed or interrupted external action is reconciled before replay. Undoing graph layout does not undo a sent request, file change or publication.

Begin with acyclic graphs and bounded node count/concurrency. A review can create a new revision and an explicit retry, rather than an uncontrolled agent loop. Preserve manual edits when accepting generated changes. Comparing branches requires isolated file versions and an explicit selection/merge.

## Wider AI support: capabilities people can use

Current FRIDAY settings already expose arbitrary OpenAI-compatible local/remote endpoints, exact model names, Chat Completions/Responses modes and fallback flags. That is the starting point, not proof that every provider supports every tool or media type.

1. Add a capability record for text, tool calls, structured results, vision, image generation and other media. Separate configured, detected and tested support. Let a user select the exact model instead of maintaining a fashionable hardcoded list.
2. Add project defaults and optional per-node overrides for **planner, builder, visual reviewer and fast editor**. The chosen configuration is captured when a run starts; changing Settings cannot redirect an active run.
3. Extend protocol adapters for native Anthropic and Gemini support after checking current official APIs. Keep OpenAI-compatible local servers and existing provider profiles working. Offer multimodal nodes only when the complete input/output path is supported.
4. Show available usage and cost estimates honestly. Set per-run limits and bounded concurrency. Do not silently move a local/private workflow to a remote provider or start a duplicate paid job after an ambiguous timeout.
5. Keep speech local. Voice acknowledges the request promptly and shows background generation progress; a long build/render is not promised to finish within the conversational latency budget.

The first Studio can use existing configured providers. No provider subscription, API key migration or media-service purchase is implied by this roadmap.

## Creative suite shaped around Web Studio

- **Asset library:** imported images, SVGs, logos, fonts, screenshots, video and audio; thumbnails, metadata, variants and links to where they are used. Generation providers are optional later adapters.
- **Design system:** project colors, type scale, spacing, components and accepted references. Update a token and preview affected components before accepting the patch.
- **Preview refinement:** select an element and describe an edit. Start with generated components carrying stable source mappings; unsupported projects use explicit file/section selection. Preserve the source diff and compare the new preview.
- **Scene and motion studio:** adapt the existing Dioramas recipe into reusable scene templates and a sequence editor. Generated sites follow their own art direction while FRIDAY's controls keep the existing design laws.
- **Review and delivery:** responsive screenshots, keyboard/form/link checks, real build results, relevant runtime diagnostics, local export and a reviewed publishing connector.
- **Reusable recipes:** package an accepted workflow with exposed inputs, required capabilities, known limits and sample outputs. Installing a recipe does not grant execution approval.

Do not put a full video editor, general 3D modeller, arbitrary plugin marketplace and cloud collaboration system on the critical path to the first good Studio release.

## Fit to the actual repository

| Existing foundation | Planned extension |
| --- | --- |
| `src/components/project/BuilderStudio.tsx`, `src/lib/builder-recipes.ts` | Guided brief/design/build experience; reuse existing HTML, React and scene recipes. |
| `src/components/project/WebsitePreview.tsx`, `src/lib/website-preview.ts` | Revision-linked previews, comparison and safe element-to-source refinement. |
| `src/lib/workbench.ts`, `src/components/workbench/FilePane.tsx` | Open Studio/canvas/artifacts alongside files and Talk; retain existing drafts and layout. |
| `src/lib/settings.ts`, `src-tauri/src/providers/` | Tested capabilities, project roles and additional protocol adapters. |
| `src-tauri/src/agent/runs.rs`, `src-tauri/src/memory/runs.rs` | Execute graph nodes through current approvals, run ownership, cancellation and receipts. |
| `src-tauri/src/memory/workspace.rs`, `src/lib/daily-work.ts` | Versioned workflow/asset metadata and reusable workflow recipes. |
| Existing Maps/business research → project flow | Carry selected, verified business context into the Studio brief without re-entering it. |

**Canvas candidate:** React Flow (`@xyflow/react`) supports custom nodes/handles, saving/restoring a graph and keyboard accessibility. It would render/edit the graph; Rust would own durable execution through FRIDAY's existing run system. It is not currently an application dependency. Validate a small prototype and record an ADR before adding it. Honour the ban on authored inline JSX styles; inspect any library-generated positioning as part of the ADR rather than copying documentation snippets into app code.

Use Tauri's desktop IPC for this work. There is no reason to add a public web server or a second Python agent just to draw and execute nodes. Generated site previews remain isolated from FRIDAY operator IPC. Any new package/runtime dependency requires an ADR.

## First implementation slice

1. Capture a representative maps-to-site project and its current output as the quality baseline.
2. Define the brief/design/file-change/preview artifact shapes and the small linear graph schema, including version migration and original project identity.
3. Build one guided Studio flow using the existing provider and file-review path. Include a saved design direction and real mobile preview.
4. Generate/refine a representative site to an agreed design bar. Keep the output editable and preserve the user's manual changes.
5. Test save/reopen, interrupted generation, cancellation, stale previews and the primary website action. Build the Windows release and test the actual installed journey before expanding the node library.

The first acceptance demo is specific: select a real business, choose its intended audience and art direction, produce a coherent site, request a scoped visual change, review and accept it, then export the working project. This is the milestone that should make FRIDAY feel like crafted software.

## Planning artifacts and evidence

The separate interactive blueprint is under `docs/plans/web-studio-blueprint/floorplan/`. Its source paths describe planned additions or extension points relative to the FRIDAY repository root; it is a design proposal, not a scan or a claim that those files already exist. The existing repository floorplan is preserved.

Official canvas references checked for this proposal:

- [Custom node connections](https://reactflow.dev/api-reference/components/handle)
- [Save and restore](https://reactflow.dev/examples/interaction/save-and-restore)
- [Keyboard accessibility](https://reactflow.dev/learn/advanced-use/accessibility)

Planning only in this follow-up: no ComfyUI install, application dependency change, provider setup, application implementation or release build.
