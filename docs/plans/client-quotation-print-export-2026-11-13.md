# Printable quotation HTML — read-only plan, 13 November 2026

Status: planning only while the verified follow-up ownership release is frozen and packaging. No application source, tests, scripts, dependencies, build inputs or private data were changed by this investigation. Root decides whether to implement after the current coherent delivery and before the overnight cutoff of 06:00 UTC.

The useful next slice is a self-contained HTML download from an existing immutable prepared quotation. A French or Arabic client can open the saved file in a browser and print a readable A4 document. Existing English snapshots should work through the same fixed labels. Markdown remains available. The export records no sending, agreement, tax, discount, invoice or received payment.

## Brief, references and fallback

This is a local commercial document for an Algerian freelancer and their client. Its job is to make the captured scope, literal terms and exact DZD amounts easy to review on paper. The app action stays inside the existing ClientQuotations saved-snapshot view; the app keeps its approved Frosted Shell. The printed document uses a white readable content plane, without glass effects, atmospheric colors, new branding or external assets.

Read the installed Refero skill at `C:/Users/anesx/.codex/plugins/cache/refero/refero/1.0.3/skills/refero-design/SKILL.md`, its bundled typography and craft-details references, `DESIGN.md`, the existing quotation UI plan, current export implementation and actual browser verifier.

Live Refero style searches were attempted with these three queries:

- `editorial financial document white canvas restrained typography`
- `Stripe invoicing precise financial document typography`
- `professional services proposal document understated table`

All returned `isError:true`, `NO_SUBSCRIPTION`: the subscription is not active or has expired. No subscription, install, paid call or fabricated style reference was introduced. The documented fallback is the existing approved quotation preview and bundled craft guidance: neutral work-document typography, stable weights, readable secondary text and 1.4–1.5 line height for short paragraphs.

Watermelon was searched for `invoice printable document line items quotation`, then `data table invoice document` restricted to components/blocks. The first search had no suitable printable document. The second returned DataTable 1–3 and 5. Full dependency-free [DataTable 1 source](https://registry.watermelon.sh/r/data-table-1.json) was retrieved; source path is `src/data/contents/components/data-table/variant-1.tsx`, preview [DataTable](https://ui.watermelon.sh/components/data-table). Carry only its semantic column headings, clear row separators and aligned currency columns. Reject its USD formatter, invoice/payment statuses, checkboxes, blue selection states, fixed responsive widths and animation. No component is installed.

The primary reference is actual `QuotationContent` in `src/components/project/ClientQuotations.tsx`, supported by the existing `scratch/quotation-snapshots-2026-11-13/ui-plan.md`. The print document carries its client/contact block, translated four-column table, stronger total and literal terms. The catalogue contributes table hierarchy only; the user/root brief determines paper, safe text, local export and immutability.

## Existing source contract

- `clientQuotationSchema` in `src/lib/client-quotations.ts` is strict ClientQuotation v1. It checks complete immutable identity/revisions, en/fr/ar language, DZD currency, unique 1–40 line IDs, integer quantities/unit centimes, exact total and a 100,000 UTF-8-byte snapshot bound.
- `clientQuotationTotal` uses BigInt multiplication/addition before safe-number conversion. `formatDzd` in `src/lib/service-workspace.ts` formats integer centimes, using the exact fraction and existing French-Algerian grouping. Reuse both policies; do not multiply decimal DZD values or use a new currency formatter.
- `quotationLabels` already supplies French, Arabic and English headings, missing-terms text and the explicit preparation-only note. Language changes translate headings only; supplied client/title/item/terms text is retained.
- `clientQuotationMarkdown`, `clientQuotationFilename` and `downloadClientQuotation` are the current pure Markdown/template/Blob download path. Filename sanitation preserves language plus the first eight quotation-ID characters and always ends in `.md`.
- The existing saved view exports `selected`, an exact saved ClientQuotation from the owned history list. Project history remains usable after a client or source service is removed. Its key isolates the project/client/history owner. Readable old snapshots remain exportable when unrelated records need recovery; new preparation may still be blocked.
- `scripts/verify-client-quotations.mjs` uses actual ClientAcquisition/ClientQuotations components, existing Playwright/Chromium, and real UTF-8 downloads. Its native protocol simulation is distinct from native SQLite tests. `tests/fixtures/client-quotations.tsx` already provides literal markup text, French/Arabic snapshots, same-name services, history removal and dirty-draft scenarios.

## Minimal implementation after authorization

| File | Proposed change |
| --- | --- |
| New `src/lib/client-quotation-print.ts` | Pure HTML renderer, fixed embedded document stylesheet, safe filename and Blob download helper |
| `src/components/project/ClientQuotations.tsx` | One existing outline Download action beside Markdown, available only for the selected saved snapshot; short print instruction through the existing notice |
| New `tests/client-quotation-print.test.ts` | Focused real safety/arithmetic/literal-text/filename/immutability checks |
| `scripts/verify-client-quotations.mjs` | Add real HTML download/open/print checks and artifact capture without weakening existing checks |
| `tests/fixtures/client-quotations.tsx`, only if required | Add a bounded synthetic long-quotation print case; preserve all existing fixtures |

Keep current quotation schema, persistence, native commands, ClientLead v1, service records, Markdown output and app CSS unchanged. No native command or dependency is required. Use the same browser/WebView download pattern already exercised for Markdown; do not introduce a file-write endpoint or bypass reviewed native execution.

Proposed new APIs, not currently present:

- `clientQuotationHtml(value: ClientQuotation): string`: validate through `clientQuotationSchema`, then return the complete document solely from that parsed snapshot and fixed labels. It takes no current client/service/project, does no lookup and performs no write.
- `clientQuotationHtmlFilename(value: ClientQuotation): string`: validate the snapshot and reuse the existing sanitized Markdown basename with the final extension replaced by `.html`. Avoid a second naming policy.
- `downloadClientQuotationHtml(value: ClientQuotation): void`: create UTF-8 `text/html;charset=utf-8` Blob, click/remove the temporary anchor and revoke its object URL in the existing cleanup pattern. Capture the selected snapshot in the synchronous click handler. Preserve the existing error/notice owner and draft state on failure.

The button label can be `Download printable HTML`. Its success notice should describe the export request and explain: open the saved file in a browser and choose Print. It must not claim a physical print, sent quotation, native file read-back or generated PDF. The HTML document itself has no buttons or toolbar requiring script.

## Safety and exact content

Generate a full `<!doctype html>` document with UTF-8 charset, validated snapshot language and fixed `rtl`/`ltr` direction. Embed one fixed stylesheet in a style element, with no style attributes. This is standalone document CSS, not JSX inline styles or a theme migration.

Escape every supplied string for HTML text (`&`, `<`, `>`, double quote and apostrophe). Do not interpret Markdown, recognize URLs, add anchors, use raw HTML, interpolate user strings into CSS/attributes or call a renderer that accepts markup. Static labels should be escaped consistently too. Supplied `<script>`, `</style>`, entities, quotes and malicious link text must remain readable literal text.

Include an early fixed Content-Security-Policy meta tag that denies scripts, connections, images, media, frames, objects, fonts, forms and base changes; allow only the fixed inline stylesheet. Also omit every script, event attribute, link, image, form, embed, import and CSS URL. A network-free document must remain usable with the browser offline. Do not embed the application logo or a font file.

All monetary atoms use `formatDzd` from validated integer centimes. Each line total is `Number(BigInt(quantity) * BigInt(unitCentimes))` only after the snapshot's checked safe-total validation; grand total uses saved `totalCentimes`, whose equality is already verified. Render amounts, quantities, phones, emails, timestamps and the snapshot reference inside explicit LTR bdi elements. Use auto-direction isolated text for names, title, customer text and item labels, plus plaintext bidi handling for multiline terms. User bidi characters remain literal within their own isolated field and cannot change surrounding amount direction.

Render the same meaningful captured facts as Markdown: title, client/contact, optional email/phone, customer text attribution, exact captured timestamp, service/content revisions, item/quantity/unit/line total, grand total, terms or existing missing-terms label, and the existing preparation-only note. A localized snapshot reference may show the actual quotation UUID; it is not an invented legal sequence number. Do not invent supplier address, tax identifier, signature, expiry, bank details, payment instructions, project name or a later current-client value that the snapshot did not capture.

The existing 100 KB snapshot limit bounds input. Escaping expands text but must never silently truncate it. The implementation should check its final UTF-8 output against a documented conservative bound derived from escaped snapshot text plus the fixed stylesheet, and fail before starting the download if exceeded.

## Locked printed layout

Use A4 portrait with 16 mm margins and approximately 178 mm usable content width. Screen view is the same document on a white canvas, centered with modest padding; a narrow browser view may wrap normally. No shadows, glass, static gradients or decorative violet are needed on paper. Body ink is near-black `#111`; secondary text is a solid readable gray, not low-opacity text. Separators remain thin neutral rules and still work with background printing disabled.

Use installed system fonts only, with Segoe UI/Tahoma/Arial/system fallbacks that can render Arabic. The main body is approximately 10.5–11 pt with 1.45 line height; title is approximately 18 pt, section labels 11 pt semibold, metadata/note at least 9.5 pt. Numeric cells use tabular figures. Print output must not depend on the app's Manrope font download or colored backgrounds.

The header starts with the translated document kind, then the literal service title and an uncluttered client/contact block. A quiet metadata line follows. The table has one flexible description column, a narrow quantity column and two monetary columns sized to their actual content. Use semantic `thead`, `tbody`, header scopes and readable separators. In Arabic, the first description column begins at the right; all numeric atoms remain LTR and numeric columns align consistently. Test largest legal amounts rather than choosing fixed widths that clip them.

Use print CSS to repeat table headers and avoid splitting an individual bounded line-item row across pages. Keep the grand-total block together. Terms preserve supplied line breaks and wrap long words; their container has no height cap, clipping or scrollbars. Do not apply break avoidance to an entire 6,000-character terms block: it must flow across pages. Keep terms headings with following text, with modest widows/orphans. The preparation-only note appears after terms in normal flow, without a fixed footer that overlaps content.

| Decision | Source and role | Reason |
| --- | --- | --- |
| Existing saved-view action and content order | Actual ClientQuotations and immutable export contract | Keeps exact-client/history behavior and avoids a new workflow |
| White paper, no media or remote assets | Root brief and DESIGN.md readable content-plate rule | Makes the local print document dependable offline |
| Table headings, separators, aligned monetary values | Retrieved Watermelon DataTable 1 | Supports financial scanning without importing invoice states |
| Neutral weights and readable compact type | Refero bundled typography/craft fallback | Supports long French/Arabic text on paper |
| LTR numeric atoms inside RTL page | Current QuotationContent/Markdown isolation and root brief | Keeps DZD numbers and contacts readable in Arabic |
| Normal multipage terms flow | Existing 6,000-character terms/40-line bounds and print requirement | Preserves complete supplied content |

## Verification and delivery gate

The useful unit tests are generated-document behavior, not stylesheet snapshots:

1. French/Arabic/English fixed headings and expected html lang/dir, while supplied text stays literal and multiline terms remain complete.
2. Malicious script/style/attribute/URL/entity-looking strings produce safe escaped text; document has no executable element/attribute/network/asset reference. A DOM-based browser check confirms literal text, not just absence of a substring.
3. Exact 1,200.25 DZD × 3 = 3,600.75 DZD, zero values, and the existing Number.MAX_SAFE_INTEGER centime boundary. Invalid totals/duplicate IDs/NUL/invalid snapshots refuse before a Blob is created.
4. Safe filenames, correct UTF-8 MIME and cleanup behavior on a download failure. Export never calls persistence/IPC or mutates quotation/client/service/draft stores.
5. A retained snapshot still exports the same HTML after its original client or service changes/removal; same-name saved snapshots remain distinguished by exact selected IDs. Existing Markdown output is unchanged.

Extend the actual browser verifier to save real French and Arabic `.html` files, compare their document content with the selected immutable snapshot, open them from the saved local output, and observe zero outgoing network requests and zero runtime exceptions. Inspect screen and print-media captures. Cover the maximum money width, mixed Arabic/French titles, long unbroken labels, 40 line items and 6,000-character terms; assert complete last-item/last-term text and no overflow/clipping. Verify the new export action remains reachable in the 390 px client/history pane.

Installed Playwright types confirm `page.emulateMedia({media:'print'})` and `page.pdf()` are available in the existing Chromium test tooling. A test-only PDF may be useful for checking actual pagination and repeated table headers; it is QA evidence, not a shipped PDF exporter or new app dependency. A print-media screenshot alone cannot prove page breaks. Render/inspect the QA PDF with existing local tools if available; otherwise state that pagination remains unverified and do not claim print readiness.

After source stabilizes, run `pnpm check`, the focused print and existing quotation tests, then root's broader suite and updated actual browser verifier. Read the real outputs and visually inspect French/Arabic first/final pages. No native/storage API change is proposed, so repeat native tests only for a new concern. A later Windows refresh requires its own coherent freeze/build/provenance/staging and a new verified private backup generation before installation. Preserve all preceding immutable deliveries.

This plan has no implementation, generated quotation document, print QA, package or installation claim. Browser/WebView downloads and native installed behavior remain separate evidence; external print settings/fonts/printers can affect pagination. Do not begin this slice while current application inputs are frozen.
