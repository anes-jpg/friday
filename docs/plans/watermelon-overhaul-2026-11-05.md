# FRIDAY — Watermelon workspace overhaul

Goal: make the everyday desktop workspace feel composed and responsive while preserving its real actions, drafts and voice contract.

1. Adapt Watermelon's macOS Sidebar and Fluid Tabs into controlled, accessible navigation. Use existing motion/lucide packages; remove sample springs, blur, gradients and width animations. Check selection, keyboard access and reduced motion.
2. Recompose shared shell and Talk: calmer grouped tools, stronger Manrope heading, Doto instrumentation, contextual starter cards and an anchored composer. Check populated conversations, split panes and compact windows.
3. Extend Watermelon card composition to Work's live task queue and launch actions; add finite entrances to panels and tactile controls throughout the workspace. Check task actions/undo, project navigation and dock drafts.
4. Run typecheck, frontend tests, production build and browser verification at desktop/compact sizes. Inspect screenshots and measure actual motion properties/durations, reduced motion and settled idle animations.
5. Update the continuity ledger with actual evidence and clearly separate frontend verification from packaged Windows artifacts.

Design: retain existing charcoal canvas, graphite raised surfaces, bone text, fog secondary text and activity violet. Body/large conversational headline: local Manrope; instrument labels: Cascadia/Consolas; brand: Doto. Signature: a quiet voice instrument paired with a large invitation, connected to tactile source-backed action cards. Navigation and panels communicate movement in 180–200ms with transform/opacity only. Rounded containers 16px, controls 8px; 8px spacing. No new dependencies.

Risks: nested pane width/height constraints; existing CSS override order; remounting routes can discard transient state; native interactions cannot be certified in a browser. Animate the retained route host on route changes without adding keys to mounted content. Keep native run/approval behavior unchanged.

Sources inspected: https://ui.watermelon.sh/animated-components/macos-sidebar ; https://ui.watermelon.sh/animated-components/fluid-tabs ; https://ui.watermelon.sh/animated-components/contextual-ai-bar ; existing Watermelon ui/card and action-card adaptations.

## Continued pass — 21st and Animate UI

1. Adapt 21st's Assistant Composer (konsstepnov, demo 38323): integrated source tray, native answer-mode radios, growing text area and an animated send/stop state. Keep existing controlled drafts, IME behavior and native submission/cancellation. Check keyboard, voice states, attachment actions and narrow panes.
2. Adapt 21st's Assistant Tabs (shadcnspace, demo 28429) for the real AI work dock: icon/label tabs, proper tab panels, retained command draft and useful idle guidance. Replace the demo's width/margin motion with fixed geometry and transform/opacity. Check keyboard navigation and panel state.
3. Apply Animate UI's swap/menu/modal recipes to our existing controls: finite icon changes and anchored popup entrances/exits, with reduced motion and retained Radix focus/dismissal behavior. The constitution's 180ms curve overrides recipe springs/blur; reuse installed Motion and CSS rather than introducing an app-wide primitive upgrade. Improve history's readability and keyboard access while preserving its actions.
4. Verify in the real browser with realistic conversation/context state, compact and split panes, dialogs, normal/reduced motion. Run typecheck, relevant tests and production build; save evidence and update continuity.

21st sources retrieved within the two free daily code retrievals. No subscription, hosted generation, application dependency or remote publication is needed. Do not bring across demo AI replies, synthetic voice/video, private author assets or registry dependency upgrades.

Implemented and verified: integrated composer/context and answer radios; real assistant tab panels with retained terminal draft; finite icon/dialog/menu motion; keyboard history; attachment focus restoration. The existing Stop callback now uses run cancellation, checked with a deliberately delayed IPC fixture. Short panes hide the composer's secondary caption to retain usable content space.

Verification: typecheck; 39 test files / 254 tests; production build; workspace refinement, motion and assistant-interaction browser scripts. Sample conversation screenshots and measured animation/IPC evidence are in `scratch/workbench-qa/`. Existing Vite mixed-import and large-chunk warnings remain. Windows executable and installers have not been rebuilt. Exact handoff: `skills/friday-continuity/references/current-state.md`.

6 November correction: the user's actual in-app browser requested reduced motion, so it suppressed the entire pass despite successful tests under emulated normal motion. Added a persistent System/Full/Reduced choice and applied Full only after the user explicitly selected it. Browser tests now cover that exact environment, saved preferences and return to Reduced/System. Fresh results: 256 frontend tests, 3 native settings tests, typecheck/build, old motion regression and new `verify-motion-preference.mjs` passed. Native packaged app remains a separate delivery step.
