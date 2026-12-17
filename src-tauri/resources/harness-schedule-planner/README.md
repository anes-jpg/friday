# FRIDAY Harness recurrence planner 1.0.0

This is a data-only, one-request process for the pinned `dsh-schedule-0.2.2-rc.2` dialect. It owns no clock authority, durable state, provider, execution, approval, timer or delivery authority. Never launch the Harness SEA or instantiate upstream Schedule services to use this package. ADR 051 records the extraction and dependency decision.

## Transport

Launch the independently verified Node **22.23.5** executable directly with this directory's verified absolute `index.mjs` path. Do not use a shell, PATH fallback, `NODE_OPTIONS`, user-selected code/module paths, or Office activation state. Write one UTF-8 JSON value to stdin, close stdin, read exactly one JSON response ending in LF, then join the exited process. JSON whitespace is allowed; BOMs, duplicate object keys, reserved prototype keys, extra values and unknown request fields fail closed. No command-line arguments are accepted. Structured refusals exit 0; process/transport failures must still be handled independently. Stderr is not part of the protocol.

Every request has `protocolVersion: 1`, a trimmed non-empty `requestId` of at most 128 UTF-8 bytes and one operation:

| Operation | Remaining fields | Result |
| --- | --- | --- |
| `normalize` | `id`, `title`, `prompt`, `timing`, `nowMs` | `{record}` |
| `validate` | `record` | `{record}` |
| `preview` | `record`, integer `limit` from 1 through 100 | `{occurrences:[{at,local}],exhausted}` |
| `update` | `record`, `patch:{title?,prompt?,timing?}`, `nowMs`, boolean `resume` | `{record}` |
| `resolve` | `record`, `acceptedAtMs` | `{occurrenceAt,nextScheduledAt?,coalesced,exhausted}` |

`nowMs` and `acceptedAtMs` are explicit safe integer epoch milliseconds within UTC years 0000 through 9999. Preview includes the saved committed `scheduledAt` first. `local` uses the authoritative rule zone, includes its numeric offset, and has second precision. A descriptive update preserves the committed cursor, including an overdue cursor. A changed timing or explicit resume recomputes a strictly future cursor. An unchanged one-shot resumes its committed absolute target, never a new relative delay. Resolution refuses a decision before the committed floor, selects at most one latest due occurrence, and reports exhaustion without inventing a successor. For a saved impossible Cron calendar, the committed target remains due and its successor is exhausted.

Timing objects contain exactly `kind` and its matching selector:

```json
{"kind":"after","after_seconds":90}
{"kind":"at","at":"2026-12-03T09:00:00Z"}
{"kind":"at","at":{"date":"2026-12-03","time":"09:00:00","time_zone":"Africa/Lagos"}}
{"kind":"every","every_seconds":60}
{"kind":"daily","daily":{"time":"09:00:00","time_zone":"Africa/Lagos"}}
{"kind":"weekly","weekly":{"time":"09:00:00","time_zone":"Africa/Lagos","weekdays":[1,3,5]}}
{"kind":"cron","cron":{"expression":"0 9 * * 1-5","time_zone":"Africa/Lagos"}}
{"kind":"rrule","rrule":"DTSTART:20261203T090000Z\nRRULE:FREQ=DAILY;COUNT=3"}
```

One response always has `protocolVersion`, `requestId`, `plannerIdentity: "friday-harness-schedule-planner/1.0.0"`, `dialect: "dsh-schedule-0.2.2-rc.2"` and either `ok:true,result` or `ok:false,error:{category,code,message}`. An undecodable/invalid request identity is returned as `""`. Error categories are `protocol`, `input`, `corrupt_record` and `internal`. Known upstream input codes are retained; messages are fixed, bounded text and never include stacks, file paths or supplied prompt/expression text. A failure is never an exhausted success.

## Bounds and host obligations

The request cap is **131072 bytes**, response cap **262144 bytes**, nesting depth **12**, combined value/key count **4096**, prompt **32768 UTF-8 bytes**, expression **8192 UTF-8 bytes**, ID/request ID **128 UTF-8 bytes**, zone **128 UTF-8 bytes**, preview **100 occurrences**. Titles follow the upstream trimmed 120-character bound. Validating a record does not re-resolve or rewrite its committed target.

The native host must independently pin and hash the runtime and the complete `inventory.json`, hold verified executable/resource handles, clear unsafe inherited runtime variables, enforce memory/startup/total-time/output/concurrency bounds, and kill **and join** on timeout, Stop, cancellation, malformed/extra output or failure. JavaScript limits are not OS isolation. A planner failure must leave the durable cursor unchanged. Verify all response identity/version fields and actual exit status before interpreting `result`. Do not admit or execute a prompt merely because normalization/resolution succeeded.

No Node binary is copied into this package. Verified bytes may be shared through a content-addressed cache, but scheduling must verify them independently and must work without Office enablement. Native/durable scheduling acceptance, packaging and application tests are separate from this package's offline tests.

## Provenance and maintenance

`source-manifest.json` records the audited SEA/module hashes, unmodified pure extraction ranges and exact dependency hashes. Only the owned adapter import/export shim, transport, validation, response shape and impossible-calendar proof are FRIDAY additions. Upstream dependency bytes remain unchanged. The Cron optimization runs only after upstream parsing/canonicalization: if either day field starts with `*`, both day predicates apply, and an empty selected month/day intersection proves exhaustion. Both restricted day fields use OR, so an impossible day-of-month alone proves nothing. February permits 29. No timeout is mapped to exhaustion.

`THIRD_PARTY_NOTICES.md` and `licenses/` preserve exact notices. The bounded official pinned archive lookup recovered license files only; runtime code was copied from the existing audited offline cache, not installed or replaced. Re-run `scripts/test-harness-schedule-planner.mjs` with the pinned runtime after changing owned code. Review the source/fixture manifest and update the inventory deliberately; do not silently replace upstream versions.

The unchanged Temporal 0.5.1 dependency samples `Date.now()` once during import to initialize its unused `Temporal.Now` helper. Its conversion helper also constructs a scratch `Date` before overwriting all UTC date and time fields. The test-only guard records these incidental reads rather than claiming zero clock reads: 35 representative explicit-time operations across all seven timing modes produce identical responses with both clock seeds (1970 and 2100), exercise only the audited scratch constructor, and attempt no guarded timer, network, file mutation or subprocess effects. Operation-time `Date.now()` and other implicit clock sites fail the guard. This sample-based test is not OS isolation or full native scheduling acceptance.
