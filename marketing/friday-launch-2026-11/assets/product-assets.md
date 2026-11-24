# FRIDAY launch product captures

Captured 6 November 2026 from the actual FRIDAY Vite application at `http://127.0.0.1:1420`, in a new isolated Chromium context. No app source was modified. The workspace, tasks, node outputs, 3D sculpture and launch artwork are authored demonstration content. No model call, personal account, credential, third-party MCP connection or installation was used. Marketplace cards are FRIDAY's actual built-in skill catalog; the registry response was empty.

All PNGs were visually inspected. Standard captures are 2580 × 1620 pixels (1720 × 1080 CSS viewport at 1.5 scale); Video Studio is 1920 × 1770 pixels (1280 × 1180 CSS viewport at 1.5 scale).

| File | Actual UI shown | Recommended use |
| --- | --- | --- |
| `product-workspace.png` | Project overview, named project, task progress, saved notes and contextual composer | Main product reveal; retain project list and task panel. A crop beginning around 15% from the left and 18% from the top emphasizes the work. |
| `product-tasks.png` | Task list for the same demonstration project | Optional alternate to the workspace overview. |
| `product-extensions.png` | Extensions marketplace filtered to Skills; Cited research, Reviewed coding, Web studio and Creative direction | Extension scene. Crop around the four actual cards in the middle/lower part for phone readability. |
| `product-video-studio.png` | OpenCut-based Video Studio with imported artwork, three image clips, title track and inspector | Creative montage. Taller source aspect keeps the timeline visible; use a contain-fit frame or a deliberate preview/timeline crop. The real app has a small scrubber/timeline overlap at this size, so prefer the central preview and lower tracks for close-ups. |
| `product-3d-studio.png` | Actual Three.js viewport with editable metallic ring, pearl core and platform objects | Creative hero. Crop toward the model in the center/lower-left, retaining the toolbar or inspector to establish editable product UI. |
| `product-nodes.png` | Actual typed node workflow, accepted manual outputs, selected node and inspector | Workflow detail. Crop the three connected nodes for legibility. |

Safe feature descriptions include project workspaces, reviewed node workflows, local editing and exports, 3D/GLB, OpenCut-based video editing, skills/plugins/MCP support and configurable model providers. Avoid claiming automatic whole-graph execution, full upstream OpenCut parity, cloud effects, universal offline model processing, verified voice latency or current installer parity. These screenshots demonstrate the browser editor and source features, not Windows hardware or clean-machine installation.

Reproduction script: `scratch/capture-launch-assets.mjs`. It reuses the existing Playwright installation and Chrome; it adds no dependencies. Machine-readable notes are in `product-capture-notes.json`.
