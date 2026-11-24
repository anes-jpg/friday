# Project knowledge — 10 November 2026

Project Knowledge searches saved notes, captured research and an optionally included attached folder. Results carry source references, exact excerpt start lines, an Open source action and an explicit Add excerpt to context action. Reading and searching do not make provider requests. The agent tool uses the originating run's project.

This is local keyword retrieval. It ranks term coverage and title matches; it does not claim semantic embeddings, PDF extraction or document understanding. Browser preview searches only saved project notes and captures. Windows searches the project root saved in SQLite and rejects an outdated expected root.

File reads use the existing cap-std dependency to remain inside an opened root. Symbolic links, Windows junctions/reparse points, hidden paths, named credential files, dependencies and generated folders are excluded. Search bounds: 256 KB per UTF-8 file, 1,000 files, 10,000 entries, 20 MB of file content, eight nested directory levels and four seconds. Saved sources are separately capped at 2,000 records/20 MB. The UI identifies partial scans and shows up to 40 ranked matches. Search results are transient; attached excerpts use the existing durable capture store.

The UI rejects stale replies after changing project, cancelling or starting another search. File opening repeats project/root and path checks, then opens a read-only snapshot. Attachment saves remain with the originating project; selection also checks the originating conversation. Saved source removal is surfaced instead of opening a different source.

Fresh focused frontend evidence: `pnpm exec vitest run tests/project-knowledge.test.ts --maxWorkers 1 --configLoader runner` passed five tests. Combined creator/knowledge rerun passed all 12 tests. Native tests and rendered browser verification are coordinated in the parent feature implementation; consult its final evidence before claiming those checks passed. Existing Windows installers and installed app have not been updated by this work.
