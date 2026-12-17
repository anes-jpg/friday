# Third-party notices

The vendored pure recurrence implementation includes these exact pinned packages:

| Package | Version | Declared license | Complete notice directory |
| --- | --- | --- | --- |
| `@deepseek-ai/dsh-schedule` (pure extracted bodies only) | `0.2.2-rc.2` | MIT | `licenses/dsh-schedule-0.2.2-rc.2/` |
| `@deepseek-ai/dsh-util-time` | `0.2.2-rc.2` | MIT | `licenses/dsh-util-time-0.2.2-rc.2/` |
| `@js-temporal/polyfill` | `0.5.1` | ISC | `licenses/polyfill-0.5.1/` |
| `rrule` | `2.8.1` | BSD-3-Clause | `licenses/rrule-2.8.1/` |
| `jsbi` | `4.3.2` | Apache-2.0 | `licenses/jsbi-4.3.2/` |
| `tslib` | `2.8.1` | 0BSD | `licenses/tslib-2.8.1/` |

Each notice file is reproduced byte-for-byte. The first five directories came from exact official pinned npm package archives whose runtime file hashes matched the previously audited cache. Their archive URLs, byte counts, hashes and per-notice hashes appear in `source-manifest.json`. `tslib` notices came from the existing exact-version local package cache. Total response bodies for the license-only lookup were **1,249,835 bytes** against a 2,000,000-byte cap. No dependency installation was performed. No complete-notice gaps remain in this closure.

`node_modules/` contains only the runtime entry files and original metadata needed by this package. Development tooling, source maps, declarations, the upstream Harness executable and all non-pure schedule services are excluded. The owned extraction shim is not an upstream public/deep-import contract. See ADR 051 and `source-manifest.json` for the exact extraction boundaries.
