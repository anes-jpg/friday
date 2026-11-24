# Research evidence repair — 12 November 2026

Goal: preserve observed source evidence for research and shopping answers, including source links and pictures, without inventing listings, prices or locations.

1. Trace native and Python capture envelopes through `model_evidence`; reproduce fields that disappear with focused fixtures.
2. Add bounded page metadata extraction and model normalization for actual title, document URL, canonical link, images and linked destinations. Keep provenance on each item and preserve the original document URL.
3. Wire metadata into the native HTTP extraction/snapshot paths; verify source and unsafe-scheme rejection, nested legacy capture compatibility, limits and navigation filtering.
4. Record checks and remaining live-provider/phone boundaries. Parent owns provider prompts and frontend OpenUI repairs.

Observed causes before changes:

- Native `web.extract` returns text and `<img alt src>` pictures only. It does not preserve page title, canonical link or linked destinations; the image scan misses social metadata and lazy images without alt text.
- `BrowserSnapshot` contains URL/title/text/action controls only. Its action tree is intentionally excluded from model research evidence.
- Python `web_extract` wraps structured extraction in an `extracted` JSON string; `model_evidence` currently ignores it.
- Python `web_browse` collapses structured extraction to Markdown or the autonomous browser's final recap. The recap is not an observed listing receipt and cannot prove prices, pictures, availability or seller location.
- The separate live `browser.read` DOM path supports visible same-origin frames and immutable reviewed actions. This repair leaves its private/frame/action boundaries intact.

Reference/API evidence: Context7 `/servo/rust-url` documents `Url::join` relative/scheme-relative resolution; installed Cargo lock contains url 2.5.8 through reqwest 0.12. Existing repository `daily_work::validate_url` and browser URL checks establish HTTP(S), no credentials. No new dependency is planned. No UI design is introduced here; parent coordinates the supplied-reference/catalog and OpenUI work.

Implemented in this native evidence slice:

- `src-tauri/src/tools/web_content.rs`: preserves structured legacy `extracted`/`result` JSON envelopes; adds safe HTTP(S) URL normalization; retains actual title/document URL/canonical declaration and source-attributed pictures/links. Recap-only browse output is explicitly unverified.
- Page extraction now observes social images, lazy/responsive image sources, main/article links, HTML addresses and a bounded JSON-LD Product/Offer/PostalAddress/GeoCoordinates whitelist. Credential-bearing, file, data and script URLs are excluded. The document URL stays primary; a canonical declaration never replaces it. Coordinates require a valid latitude/longitude pair.
- Search snippets remain tied to their own result after invalid or duplicate links are discarded; the earlier global snippet zip could misattribute a price to another URL.
- `src-tauri/src/agent/browser.rs`: HTTP `BrowserSnapshot` has optional/defaulted canonical/images/links/locations/products fields; old snapshots still deserialize. Action controls and the separate live/private same-origin DOM capture remain unchanged.
- `src-tauri/src/tools/mod.rs`: the native `web.extract` HTTP success path uses the shared metadata extraction alongside readable page content. Original tool receipts remain available; model evidence drops arbitrary extra metadata and action trees.

Bounds: metadata scans at most 2 MB / 10,000 opening tags; JSON-LD payload at most128 KB with depth6 and bounded entity arrays. Captures retain at most8 images,12 links and4 products/locations. Model context keeps4 images/8 links,6 search results,12,000 content characters and capped titles/labels/URLs; nested search-result media is smaller. Only existing serde_json and reqwest/url APIs are used. No dependency, account access, outgoing message, purchase or provider call was added.

Fresh verification:

- `powershell -NoProfile -File src-tauri/test-native.ps1 -Filter web_content::tests`: red baseline **7 passed /2 failed**, proving lost nested captures and unsafe/missing images. Log: `scratch/research-evidence-red-2026-11-12.log`.
- Enrichment baseline **12/12 passed**; final focused run **14/14 passed** in0.03s after native compilation44.74s. Includes an actual local HTTP `web.extract` execution and receipt→model-context assertions for title, canonical link, picture attribution, buy destination, address and navigation exclusion. Log: `scratch/research-evidence-final-native-2026-11-12.log`. A test-only Vec string conversion compile error in the first final attempt was corrected before this passing run.
- Compiled manifest-activated native runner `evidence_tests`: **1/1 passed**, HTTP snapshot evidence plus old-snapshot compatibility. Log: `scratch/research-snapshot-final-2026-11-12.log`.
- `cargo check --manifest-path src-tauri/Cargo.toml --bin friday`: exit0 in12.17s. Log: `scratch/research-evidence-cargo-check-2026-11-12.log`.
- Scoped `git diff --check`: exit0; existing LF/CRLF warning only.

Remaining pipeline work owned by parent: preserve structured observations through the Python browse bridge, require relevant listing/manufacturer page reads for image/buy/location research, and repair the user-visible OpenUI/photo/link rendering. Native search alone returns indexed snippets; it cannot prove page images or current seller availability. No hardcoded Sony answer or fabricated listing was introduced. No real public seller site, paid model turn, installed desktop app or physical phone was tested by this slice. The actual phone query must be repeated after the full pipeline is rebuilt and installed; source tests do not update the installed executable.
