# Saved Notch preview integration — 3 December 2026

Goal: let the user preview the saved outside-app command island from Appearance,
with a short switch-app delay, cancellation and accurate requested-only feedback.

1. Revalidate all packet production/style baselines and candidate hashes; inspect
   the localized Settings diff and existing reveal API before applying it.
2. Integrate the reviewed v2 Settings change and four fixture/verifier files.
   Check exact resulting hashes and run the frontend type check.
3. Run the guarded verifier on a separately owned loopback Vite server, using the
   installed browser/Playwright without downloads. Inspect all twelve captures;
   repair any actual behavior/layout failure and repeat affected checks.
4. Record exact source identities, results and limits. Freeze stable production
   for a later full acceptance rebuild and real outside-app Notch/shutdown checks.

Risks: a stale timer must not request a later preview or use draft preferences;
leaving Settings, saving/discarding or saved-state changes must cancel it. The
fixture must not call real providers, speech, storage commands or external sites.
The browser proves UI/request semantics only, not Windows visibility or focus.

This reuses existing quiet-action/form-row styling and revealFridayNotch; no new
dependency, command, settings shape or visual redesign is required. The packet's
independent static review is source evidence, not a substitute for runtime gates.

First runtime result: browser-v1 failed before the fixture loaded. Chrome
157.0.8103.81 blocked the owned Vite loopback WebSocket with
ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS; the strict guard retained all three
console errors and the source manifest had no drift. Installed Playwright 1.64.1
maps `local-network-access` in coreBundle.js and documents origin-scoped
grantPermissions in its types. The verifier now grants that permission only to
the validated test origin in its fresh context. All request/socket/IPC guards
remain in force; no real browser profile or production permission is changed.

Browser-v2 passed that connection boundary but a single local asset fetch reset;
the unchanged-source v3 rerun after a successful asset health GET loaded the
fixture and exposed its actual import-time `get_active_thread` call. Source:
store.ts's final module-initialization block invokes ipcGetActiveThread and
swallows failure. The fixture now mocks exactly that argument-free read once,
returns null, retains it in a separate bootstrap ledger and closes the allowance
before mounting Settings. Each reset asserts this single expected bootstrap
receipt (zero in browser mode). All later storage commands, duplicate reads and
preview commands/payloads outside the exact existing reveal event remain fatal.
No production startup behavior or guard ledger is changed to make the test pass.

Browser-v4 again failed before mount on three ECONNRESET asset transfers. The
same owned Vite PID remained live; the exact failed asset returned HTTP 200,
and independent default/Connection-close Playwright APIRequestContext bursts
each passed 24/24. The next guarded experiment sends Connection: close on each
already-admitted asset/document fetch to avoid stale reused sockets. It retains
zero retries, zero redirects and the unchanged fatal error ledger. This is an
infrastructure hypothesis to verify, not proof that the product or UI passed.

Final V5 passed: terminal session 81931, exit 0, 12 visual captures, 561 frozen inputs/no drift and zero forbidden attempts. Root inspected all desktop/narrow/short-height states via contact sheets; controls, focus, notices and save footer are legible/unclipped. Connection: close retained zero retries and redirects. Exact final hashes and claim boundaries are recorded in scratch/saved-notch-preview-browser-2026-12-03/final-source-review-v1.json. Browser UI/request acceptance is complete; rebuilt production Windows Notch and shutdown checks remain.
