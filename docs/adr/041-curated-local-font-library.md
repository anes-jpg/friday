# ADR 041: Curated local Google Fonts collection

Status: accepted for the user's 25 November 2026 font-library request.

FRIDAY's brand tools need a useful range of original fonts without a network dependency during composition or hundreds of eager font loads. Install a curated collection of SIL Open Font License families from a pinned official `google/fonts` commit. Preserve each original TTF, `OFL.txt` and metadata; verify the Git blob hash supplied by the pinned tree and retain SHA-256 records. Exclude families without their license or beyond existing import limits.

The downloaded collection lives under the current user's local application data. A reproducible standard-library installer is source controlled; bulk font files are not shipped in the frontend bundle. User-authorized Windows installation uses unique per-user files and registry entries, records exactly what it creates and notifies applications of the font change. Existing fonts are never replaced. App selection must import exact bytes through existing brand asset validation, ownership and persistence.

No package dependency or paid service is added. Google Fonts font licenses apply individually; the collection's provenance does not authorize redistribution of arbitrary user-imported fonts. A future portable client handoff must retain the relevant license for any included collection font. Windows installation does not establish rendering in an already-open application; verify an independent font enumeration and the actual browser import/render path.
