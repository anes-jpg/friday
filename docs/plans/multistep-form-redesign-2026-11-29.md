# Multi-step form redesign — 29 November 2026

## Goal

Make FRIDAY's multi-step forms easier to scan, move through, save, and resume, using the supplied onboarding reference interpreted in the existing Frosted Shell. Add a persistent project icon choice and folder color to project setup.

## Plan

1. Inventory actual form wizards and their data/validation boundaries; exclude step-by-step guides and dynamic checklists that are not forms.
2. Build a reusable wizard frame from FRIDAY's existing primitives: persistent step rail, clear active/completed states, focused content pane, close/save affordance where supported, and stable back/next footer; preserve each flow's existing submit, validation, cancellation, and confirmation behavior.
3. Add persisted project icon and folder color fields with backwards-compatible defaults; render them in workspace and folder identity surfaces.
4. Migrate each in-scope wizard and retain its domain-specific fields/content; fit the progress rail and actions to desktop and narrow viewports.
5. Add behavioral tests and a browser regression for navigation, persistence, validation, responsive layout, accessibility state, and reduced-motion behavior. Run checks/build and update the continuity handoff with exact evidence.

## Design references searched

- User-supplied `Multi Step Form UI_UX Design.jpg`: left progress rail, one focused form canvas, quiet save/close, compact persistent Back/Next actions. Adapt the hierarchy to FRIDAY's dark frosted surfaces, bundled Manrope, and bounded interaction accent; do not ship the reference landscape or light palette.
- Watermelon: Progressive Input Stack, Form 10, Onboarding Setup, Pop Stepper, Onboarding Screen.
- Inspo: searched business onboarding/setup screens; the returned production examples did not match FRIDAY's native app form closely, so use the supplied image as primary composition evidence.
- ReUI: free stepper examples `c-stepper-10`, `c-stepper-8`, and completed state `c-stepper-2`; a closer wizard block is premium, so do not make the implementation depend on it.
- 21st.dev: Multi-Step Setup Wizard, Step Onboarding Wizard, and Wizard Steps metadata.

No catalog source will be installed if it adds a dependency or conflicts with the app's storage, focus, or confirmation behavior. Adapt the structural pattern to the existing React/shadcn-compatible components.

## Risks and invariants

- Native project records are revisioned/persisted through the existing workspace store; old saved records must parse and retain defaults.
- Existing wizard validation and high-impact actions must remain unchanged.
- Use no new dependency, JSX inline style, or decorative violet. Any motion stays within FRIDAY's 120–220ms transform/opacity contract and honors Reduced.
- Preserve all inherited dirty and untracked changes.

## Verification

Record focused unit tests, desktop/narrow browser checks, rendered captures, `pnpm check`, frontend build, and Windows release build outcome after implementation; do not infer a successful native release from a frontend build alone.
