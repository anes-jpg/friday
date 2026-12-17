# Client design profiles for Agency HQ — 12 December 2026

The user is preparing FRIDAY for automated agency operations. A client identity must guide brands, stores, websites, production, review and delivery. This plan follows the supplied-PSD mockup work; it does not establish that Agency HQ automation or a complete design profile is implemented.

The intended operating sequence is client intake → verified brief → editable design profile → coordinated deliverables → internal review → explicit client approval → delivery and revision. Automation must carry the same captured client/project identity and current design decisions through each stage. A saved profile or internally reviewed kit does not establish client approval, a working storefront, or permission to publish.

## First complete slice

Make one durable, editable client design profile, then export matching readable guidelines and an implementation-ready client `DESIGN.md`. Both outputs must describe the same captured decisions and revision. Keep the client system distinct from FRIDAY's own Frosted Shell rules.

1. Add an optional, bounded, versioned `designProfile` to the existing `brandSchema` in `src/lib/brand-kit.ts`. Preserve legacy records, `brandDraftSchema`, project ownership, recovery concurrency and the existing save/review flow. Do not create another disconnected client store.
2. Capture client-specific strategy, positioning, audience, voice, logo usage, semantic color roles, typography, composition, imagery, website, store and production rules. Record sources and unresolved decisions. A recipe's palette, typeface and mark can seed suggestions; they do not establish approved brand policy or naming rights. Reconcile conflicts with the existing board/recipe explicitly.
3. Edit this profile through the existing BrandKit draft and review workflow. Clearly distinguish an internal reviewed brand revision from client approval. Do not invent client approval, timestamps, sources, business facts, minimum logo sizes or print specifications.
4. Use a neutral deterministic exporter to produce `DESIGN.md`, structured profile JSON and matching guideline content from one captured revision. Identity-kit export must receive that snapshot explicitly: `brand-kit.ts` already imports the identity engine, so the engine must not import the BrandKit store back. Include the source revision and unresolved decisions in the handoff.
5. Carry the saved profile into existing Website, Creator and Services work through `brandContext`. Preserve captured-project ownership and the existing review gates. A profile edit must invalidate website-plan approval and service acceptance whose fingerprints included the previous profile.
6. Verify persistence, review, real exports and desktop/narrow editing. Inspect realistic profiles for different businesses and multilingual text. Then introduce profile-based deliverable checks; technical preflight must remain distinct from human art-direction approval.

## Existing integration to preserve

- `src/lib/brand-kit.ts`: `brandSchema`, `brandDraftSchema`, `saveBrand`, `brandContext`, revision and reviewed-revision tracking.
- `src/lib/brand-recovery.ts`: retained draft recovery and stale-editor protection.
- `src/lib/website-page-plan.ts`: current brand content participates in approval context.
- `src/lib/creator-pipeline.ts` and `src/lib/service-workspace.ts`: captured brand context participates in preparation.
- `src/lib/service-delivery.ts`: current brand content participates in acceptance signatures and post-await ownership checks.
- `src/lib/brand-identity-kit.ts`: current identity export already contains guidelines, tokens, editable artwork, recipe and technical preflight. Extend this delivery rather than replacing it with a generic document.

## Acceptance evidence

Use existing dependencies and patterns. Cover legacy record round-trips; bounded profile validation; save/reload/recovery; edits invalidating review; stale editor/project rejection; exports preserving French/Arabic and escaping client content; consistent profile revision across Markdown, JSON and guidelines; and profile mutation invalidating previously approved website plans and service acceptance. Browser inspection must exercise actual editing, recovery and downloaded files at desktop and narrow widths. Current page-plan tests cover brief/source mutations but need a direct brand/profile mutation case.

## Verified integration constraints

The read-only source audit confirms that website approval, service preparation and delivery acceptance already serialize the whole saved BrandKit, so the optional profile can propagate through those existing boundaries. Add direct profile-only mutation tests to prove invalidation. No new client database or execution path is needed for this slice.

Define the schema and shared document sections in a neutral module. Proposed bounds are 64 KiB UTF-8 total, 16 semantic colors, 8 typography roles, 24 sources and 24 unresolved decisions, with individually bounded text. Preserve the existing whole-brand revision rather than adding a second independently advancing counter. Pass a captured draft/profile/revision snapshot through BrandKit → BrandStudio → BrandIdentityGenerator → exportIdentityKit; include its key in the current post-await export ownership check. Mark unsaved profile exports as drafts. Keep fixed export filenames, literal escaped source references, and identical decisions across DESIGN.md, JSON and guideline chapters.

The current recipe-derived guidelines include proposed type sizes and signature rules. Authored profile decisions must replace the corresponding proposals or clearly label them as unresolved suggestions; do not export conflicting instructions. The existing cross-project “Copy facts as draft” action should omit the profile unless the user explicitly chooses to copy the complete identity system.

The next broader phase can add client approval history, channel-specific generation and checks, job orchestration and delivery tracking. Each needs an end-to-end verified slice through the existing reviewed execution system. A profile document alone does not establish working agency automation.
