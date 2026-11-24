# Intelligent UI terminal recovery — 12 November 2026

Goal: a finished generated answer must either display a valid view or a truthful recoverable error, while an unfinished stream remains recoverable.

1. Reproduce the screenshot's `Col[[Text(...), Table(...)]]` call shape, unmatched delimiters, and accepted trailing syntax in focused tests.
2. Keep the existing 200,000-character and 48-level limits. Expose complete, incomplete, and invalid source/program states without evaluating model code or synthesizing missing content.
3. Accept balanced square-bracket calls only for known FRIDAY primitives, preserving exact source and recording the compatibility repair. Report skipped tokens, invalid syntax, and unresolved roots rather than treating a prefix as a complete program.
4. Verify original failure fixtures, existing generated UI/action/state tests, and the shared TypeScript check. The parent agent owns finished/streaming renderer and chat/workspace propagation, plus visual verification.

Risks: the parser intentionally preserves valid earlier statements during incomplete streams. Stricter terminal grammar must not erase those recoverable statements or reinterpret quoted URLs, ordinary arrays, and objects.

Evidence and sources: this is FRIDAY's custom parser, with no upstream OpenUI package installed. Context7 `/thesysdev/openui` confirmed that upstream calls use `Component(args)` and arrays use `[...]`, and its streaming parser explicitly receives completion. Sources: https://github.com/thesysdev/openui/blob/main/spec/language.md and https://github.com/thesysdev/openui/blob/main/docs/content/docs/api-reference/react-lang.mdx. Square-bracket calls are a narrow local compatibility repair, not claimed upstream grammar. Memory tools are unavailable in this session; this repository record preserves the debugging evidence.

Owned paths: `src/components/intelligent-ui/parser.ts`, `recovery.ts`, `types.ts`, and `tests/openui-terminal-repair.test.ts`. Existing dirty work remains intact. Parent owns the canonical continuity update to avoid simultaneous ledger edits.

Root cause: `Col[[...]]` was read as an identifier reference because component-call recognition excluded `[`; the source inspector returned the same permanent Waiting copy for every unfinished delimiter without knowing whether generation had ended. The expression parser also ignored unknown characters, trailing tokens, malformed standalone statements, and extra standalone roots, so balanced prefixes could masquerade as complete views.

Implemented: source/program status is explicit (`complete`, `incomplete`, `invalid`); source inspection no longer invents a stream lifecycle. Known FRIDAY primitives accept balanced square-bracket calls directly, keep exact raw source, and report unique bounded compatibility repairs. Parser entry itself enforces source/depth limits, skips unfinished trailing statements while retaining valid earlier declarations, reports up to16 diagnostics, rejects malformed JSON, and resolves root-reference chains iteratively. No arbitrary evaluation, missing delimiters, source facts, maps, or photographs are synthesized.

Fresh verification: the initial `pnpm exec vitest run tests/openui-terminal-repair.test.ts --maxWorkers 1 --configLoader runner` reproduced7 failing regressions before implementation. Final `pnpm exec vitest run tests/openui-terminal-repair.test.ts tests/openui-recovery.test.ts tests/openui-audit-repairs.test.ts tests/intelligent-ui.test.ts --maxWorkers 1 --configLoader runner` passed53 tests across4 files in13.79s after the extra-root guard. Final `pnpm check` exited0. Scoped `git diff --check` passed with existing LF/CRLF warnings. Parent owns final source freeze, full-suite/build/visual evidence, renderer lifecycle wiring, and canonical continuity notes; no release build, installation, or external account action was performed by this subtask.
