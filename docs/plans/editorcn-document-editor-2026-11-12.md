# EditorCN workspace document editor — 12 November 2026

Goal: use the user's supplied `@editorcn/simple-document-editor` for useful document editing while retaining FRIDAY's exact source drafts and reviewed saves.

1. Inspect the configured MCP catalog, official registry/docs and CLI source/dry-run. Preserve source/license hashes and document the minimal dependency decision (ADR040).
2. Adapt the supplied document header, formatting/floating toolbar, task lists and status bar with existing FRIDAY primitives. Load pinned Tiptap lazily, preserving the shell's semantic palette and motion rules.
3. Integrate Markdown document editing alongside Preview/Source. Guard initial/source synchronization, unsupported round trips, size, selection and immutable document ownership. Preserve the real Save/verify-disk/download/attachment path.
4. Check actual typing/formatting, tab and mode switching, unchanged source/CRLF, unsupported content fallback, selections, owned/conflicting saves and downloaded draft bytes. Verify desktop/narrow panes and both themes, then typecheck/full frontend/build.
5. Update continuity and combine with the verified native-chat follow-up before rebuilding coherent Windows artifacts, fresh backup and authorized installed verification.

Reference lock: EditorCN simple-document-editor's document hierarchy, compact formatting and actual word count; existing Atmospheric Halftone OS tokens, 16px panels/8px controls, local fonts and violet activity only. Omit demo collaborators/documents/share actions and unused engines. The first MCP call was NOT_CONFIGURED; registering the author-documented namespace resolved the exact block. Refero returned NO_SUBSCRIPTION. CLI dry-run identified93files/47dependency entries/six inherited primitive overwrites, so only needed source-backed elements are adapted.

| Decision | Source | Purpose |
|---|---|---|
| Rich editing is a Markdown document mode | Supplied EditorCN block, current workbench | Formatting survives through actual Markdown drafts |
| Untouched/unsupported source stays exact | Existing content/saved store and source editing | Avoid destructive import/serialization |
| Save remains reviewed and read back | Current FilePane/workbench-files native path | Preserve real approvals, conflict checks and ownership |
| Neutral compact toolbar/status | Supplied block + DESIGN.md | Improve editing without changing shell identity |
