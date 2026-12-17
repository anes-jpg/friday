# Direct editing for brandkit templates — 9 December 2026

Goal: make the existing identity reference layouts and supplied mockup face artwork editable directly on their canvases, with saved edits, undo and matching exports.

1. Add bounded, validated per-element recipe overrides and stable scene/face identities. Check escaping, layout, original-image preservation and export persistence with engine tests.
2. Add selection, inline text editing, move/resize handles and selected-element controls to the existing identity canvas. Commit each gesture once; cancel stale/disabled gestures.
3. Reuse that canvas for supplied photographic mockup faces and connect history, recovery and exports. Keep photographs as raster backgrounds and original logos intact.
4. Verify real pointer/keyboard edits, undo/redo, recovery, save/reopen and SVG/PNG/ZIP output in the local browser fixture, including narrow layout. Run typecheck, focused tests and the production frontend build.
5. Record exact evidence and remaining release work in continuity. The broader credible-release goal remains active.

Sources: 21st, Watermelon and ReUI searches for canvas editing/selection found input/select primitives but no suitable scene editor. Extend FRIDAY's existing SVG renderer, Button and form patterns without a dependency. React controlled textarea and pointer-capture behavior checked in current official React documentation through Context7 (React 19 has no version-specific index).

Risks: preserve the extensively dirty/untracked checkout; edits must never drift to another element or project. Optional global text must not change other element identities. Text fitting and exact source image bytes/proportions must survive. Historical shipping-v5 packaging passed; source changes in this task make that candidate stale until rebuilt. Browser evidence does not certify the Windows binary, physical speech, installation or public distribution.
