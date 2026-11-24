# Unpublished brand asset cleanup — 16 November 2026

The user resumed FRIDAY development with “Continue” after the command-center delivery. This bounded follow-up addresses the documented abandoned-image storage leak. Preserve the completed immutable release and all inherited working-tree changes.

It fails because brand imports write a fresh asset UUID before read-back validation and draft publication. Cancellation can reject while the write is still pending; failed validation, ownership rejection and partially completed batches have no rollback. Native storage counts those hidden rows toward its 128-asset limit.

1. Reproduce failed/cancelled imports and native capacity/reference boundaries with isolated data.
2. Add exact UUID removal with native saved-reference protection and IndexedDB support. Observe write completion before compensation.
3. Roll back only newly created unpublished candidates. Treat accepted in-memory draft publication as retention, including recovery-storage errors and uncertain partial publication.
4. Verify focused/full frontend, native creative-document gates and actual browser import/save/recovery/export journeys. Update continuity and portable source archives.

Do not sweep old namespace assets or delete replaced/removed published artwork: native storage cannot enumerate browser draft/recovery references. Historical orphans remain retained for a future inventory design. This source follow-up requires new package provenance before delivery; installation and hardware speech are outside this slice.
