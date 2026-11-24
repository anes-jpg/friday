# Friday Air — parked experiment

10 November 2026: the user requested a return to the original FRIDAY and suggestions for new features and completing existing features. Stop all Air redesign and implementation work. Keep the experiment as an isolated reference; do not integrate its visuals, widgets, source, dependencies or sample data into FRIDAY without a new explicit request.

The work is entirely under `experiments/friday-air`. The original Windows release was not replaced. The preview on port1430 was stopped on10 November through its owned Vite session. All three existing agents were interrupted and were not resumed.

The Daylight/Nightfall/Bloom proposals and a later Light prototype are incomplete design experiments. The user rejected the visual direction. Some component tests passed, but final Light integration/build/visual acceptance was interrupted; do not describe it as completed or approved. The latest files may include unfinished draft/navigation integration. `docs/LIGHT-RESEARCH.md` and `docs/LIGHT-SOURCES.md` retain the research as historical context.

On10 November, `scripts/release_build_provenance.py verify` passed: original source, resources, frontend and native payload match the9 November build record. Root `package.json` and `pnpm-lock.yaml` have no Air changes. Preserve the original FRIDAY's existing uncommitted audit repairs.
