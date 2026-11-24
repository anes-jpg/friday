# Frosted Shell implementation and Windows preview — 12 November 2026

The user requested applying the approved [Frosted Shell design](../DESIGN.md) to FRIDAY and building a Windows release for visual review. This task preserves the existing product behavior, exact supplied logo, compact Music widget, local speech, configurable providers, request ownership and reviewed execution.

## Implementation

`src/main.tsx` loads `frosted-shell.css`, `frosted-chat.css` and `frosted-workspaces.css` after the existing theme, operator and motion sheets. They adapt the existing FRIDAY/Watermelon components with a shared static cyan/slate atmosphere, smoked/milky glass, illuminated rims, neutral controls and readable content plates. Existing HSL-channel and RGB-tuple tokens retain their representations. Violet remains an activity signal. No dependencies, native behavior or persistence migrations are added.

The compact Music dimensions remain 264×64px inline and up to296×64px in the drawer, with40px artwork and24px transport targets. Ordinary desktop controls retain36px targets. Dense chat, editor, code, terminal and reviewed work receive content plates inside the glass framing.

Rendered bright-mode testing found that ChatTab removes the native `pre` wrapper and renders block code in a `div` with `bg-black/50`. The initial pre-only material override missed that actual wrapper, producing3.40:1 contrast. The final stylesheet targets its real classes, gives it the content plate and neutral ink, and preserves source line breaks/spacing. A scoped stacking rule keeps the sticky EditorCN toolbar above scrolled writing content in short panes.

Reference research and source decisions are recorded in [DESIGN.md](../DESIGN.md) and the [reference manifest](design/references/2026-11-12-frosted/manifest.json). The six supplied images are visual evidence; no reference health, profile, payment or booking features are introduced.

## Verification checkpoint

Evidence is preserved in `scratch/frosted-shell-release-2026-11-12/`. Final rendering and packaging are still in progress at this checkpoint.

- Typecheck exited0 on the initial migrated source.
- Nine installer regressions passed.
- Shipping-bin Cargo check passed in2m41s.
- Eight focused native activity tests passed, with one live-session test ignored. These include real WinRT artwork-stream decoding and nullable-HRESULT/error boundaries; they do not claim live playback or hardware verification.
- The complete frontend JSON run recorded670passed/2timeout failures out of672tests in87files. Only the workspace integration file timed out, without expectation failures. An unchanged isolated run also timed out. Final unchanged verification must run after task-owned fixture/browser work ends; no test timeouts have been weakened.
- Diagnostic rendering passed the corrected bright code contrast and remaining bright material cases. It is investigative evidence on the earlier compiled fixture. Final evidence must come from the rebuilt fixture containing both CSS corrections.

The browser fixture renders real Console/workspace/EditorCN components with isolated provider, project and media data. Test-only corrections use browser color conversion for `oklab`, avoid mutating ProseMirror during contrast sampling, wait for observable overlay closure/focus return, and explicitly record four caught read-only startup/status query gaps. Browser rendering does not certify native behavior.

The final release must pass source/resource/frontend/native provenance, actual embedded approved icon payload inspection, branded NSIS/MSI validation and staged checksums. A verified private backup preserves six DB/WAL/SHM files,4,079WebView profile files, two coherent snapshots and the prior installed EXE. Private backup contents remain outside delivery. Installation and launch have not occurred at this checkpoint.

## Limits

At390px, stacked EditorCN panes have a short writing viewport and require scrolling. Windows previews are unsigned. Clean-machine installation, physical speech/latency, external provider/MCP behavior and the ignored live-session test are separate checks. Earlier compiled fixtures and installed packages do not contain the final CSS corrections.
