# Flows demo sources and boundaries

The Flows view is isolated in `experiments/friday-air`. It does not import FRIDAY's stores or native IPC, contact a model, or modify production settings. It saves only its own versioned `friday-air.workflow.v1` browser-storage entry and explicitly downloaded workflow JSON. All runs and outputs are labelled local previews/examples.

## Discovery and adaptation

- **Watermelon UI — Command Search**, retrieved through the Watermelon MCP `search` and `get_component` tools on 9 November 2026: https://ui.watermelon.sh/animated-components/command-search . Registry source: https://registry.watermelon.sh/r/command-search.json . The retrieved `components/watermelon/command-search.tsx` informed the add-step palette's grouped search results, active keyboard result, empty state and Escape affordance. The demo adapts these interaction/layout ideas using existing Radix Dialog and Lucide icons. It does not copy the source's `any` event annotation, RAF state reset or morphing layout animations, and it installs no dependencies.
- **21st.dev — Interactive Workflow Blueprint**, by `automate_flows`, demo metadata ID **43113**: https://21st.dev/@automate_flows/components/interactive-workflow-blueprint . Metadata-only discovery informed the canvas/inspector/export feature comparison. No paid code retrieval occurred and no source code from this item was copied.
- **Radix Dialog** documentation checked through Context7, including controlled `open`/`onOpenChange`, custom portal container, labelled content and focus restoration: https://www.radix-ui.com/primitives/docs/components/dialog . The repository's installed `radix-ui` export and existing dialog usage were also inspected.

The graph, node designs, deterministic preview runner, editable inspector, storage validation, JSON export and responsive step list are implemented locally. The canvas uses fixed CSS slots and SVG paths; it does not use React Flow or introduce runtime inline styles. The source-derived palette is restyled with Friday Air's shared tokens and 180ms opacity/transform motion, with reduced motion respected.

The user's subsequent direction selects a **warm translucent interface**. The current route uses a cream glass canvas, restrained blue connections, and distinct cream/blue/peach/lilac/sage node surfaces. Nodes are 204×132 with larger titles; inspector text is enlarged. Shared shell/surface tokens remain owned by the parent implementation.

## Intentional demo scope

- Five starter nodes; up to two additional steps can be inserted before the output and removed again. Connections update with the selected sequence.
- Prompts, titles and model choices are editable and saved/downloaded. Model names are choices in a prototype, not configured services.
- Simulated runs use a captured node snapshot; Stop and unmount clear active timers. Editing is disabled during a run. Completed-step examples remain available after stopping.
- The final draft is clearly marked sample content. Prompt-bearing intermediate results show the instructions used; no generated-content claim is made.
- Fit/zoom uses preset CSS scales. Narrow layouts show readable connected steps instead of shrinking the graph beyond usability.
- Physical graph dragging, arbitrary edge editing, workflow import, real providers and actual file output are outside this demo.

## Browser verification

`node experiments/friday-air/qa/verify-flows.mjs` passed after the warm revision, using existing Playwright and headless Chrome, with no dependency installation. The script records 13 screenshots and `qa/flows/verification.json`. It checks desktop 1440×1000 and mobile 390×844 under all three shell themes, no horizontal page overflow, visible desktop canvas controls/run status, inspector keyboard tabs, title/prompt/model editing, save/reload, palette keyboard search and empty results, both extra-node slots and focus restoration, removal/reconnection, blank-prompt validation, running field locks, stop without late progress/timer updates, full completion, JSON download content, restore-example behavior and reduced-motion transitions. No page errors or external requests were observed.

Browser QA found and repaired two concrete defects: searching “review” did not match a step's category, and desktop grid minimum sizing could clip the bottom canvas controls. The search includes kind/section, and the editor now constrains its grid row while the inspector body scrolls independently. Earlier failure evidence remains in `qa/flows/failure.json`; the passing `verification.json` is the current result.

The existing compiler also passed `node node_modules/typescript/bin/tsc --noEmit -p experiments/friday-air/tsconfig.json`. An earlier `pnpm exec` attempt inside the new package triggered automatic dependency resolution and was interrupted while its output still reported zero additions. Subsequent verification uses explicit existing Node/tool paths. This route's final production build and later shared-shell integration verification belong to the parent task.
