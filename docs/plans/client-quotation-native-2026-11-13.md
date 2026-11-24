# Client quotation native slice — 13 November 2026

Goal: prepare immutable, explicitly client-linked DZD quotations from exact saved service engagements without migrating ClientLead v1.

1. Add dedicated typed create/list commands and strict snapshot validation. Derive client facts from the existing validated v1 lead and service facts from the exact saved item title/raw description inside an immediate SQLite transaction. Check project/record identity, saved client revision, source version/revisions and safe integer centimes.
2. Keep snapshots in the existing workspace table under `client-quotation`, bounded to 200 per project and 100,000 UTF-8 bytes each. List readable records with separate recovery issues; refuse creation when existing history needs recovery. Never overwrite or evict prior records.
3. Reject generic quotation deletion, exclude quotations from unsupported generic search routing, and cascade only explicit whole-project deletion. Independent lead/service deletion retains quotation facts. Existing generic save already refuses unknown kinds.
4. Register commands and add in-memory native regressions for exact source/revision/ownership, immutable retained history, corrupt records, UTF-8 bounds and integer arithmetic. Root coordinates the native compile/test run; no competing build or installation.

Risks and limits: no invoice, acceptance, payment, communication or publication state is created. Older application binaries ignore this new kind and retain their prior deletion behavior; a downgrade cannot guarantee the new whole-project quotation cascade or generic-delete guard. SQLite backups include the new records. Generic workspace imports/snapshots intentionally omit quotations; dedicated list/export reads them.

Locked DTO/API: `scratch/quotation-snapshots-2026-11-13/contract.md`. No dependency or SQL schema migration is required. This source slice is newer than the preserved installed delivery.

## Verified native checkpoint

Implemented `src-tauri/src/client_quotations.rs`, module/command registration in `lib.rs`, minimal crate visibility for the existing strict ClientLead parser/identity fields, and quotation deletion/cascade/search guards in `memory/workspace.rs`. Generic workspace hydration now skips unsupported kinds before parsing their JSON; a deeply nested corrupt quotation cannot block normal project loading. Dedicated quotation listing keeps readable exports and separately reports retained corrupt/duplicate/over-capacity rows. Creation fails closed in that state.

Root ran the supported `src-tauri/test-native.ps1` helper with the Common Controls v6 manifest. The native owner subsequently read all actual logs:

- `client_quotations::tests`: **15 passed**, zero failures, 5.28s; compilation 2m 01s. Evidence: `scratch/quotation-snapshots-2026-11-13/native-tests.log`.
- `client_acquisition::tests`: **4 passed**, zero failures, 0.03s. Evidence: `native-client-regressions.log` in that folder.
- `memory::workspace::tests`: **1 passed**, zero failures, 0.02s. Evidence: `native-workspace-regressions.log` in that folder.
- New-module Rustfmt and scoped `git diff --check` passed; only Git's existing LF/CRLF warning appeared. Independent storage/source audit reported no native production blocker; `scratch/quotation-snapshots-2026-11-13/audit.md` records its scope.

Tests exercise exact source/title/raw-JSON checkpoints without revision increments; saved client/project/record identity; malformed source/client retention; source removal versus project cascade; generic immutable guards; safe centimes including the exact JS-safe ceiling and cumulative overflow; duplicate UUID case handling; ECMAScript trim/BOM and padded title parity; UTF-16/UTF-8 bounds; 200/201-record capacity; and readable exports beside deeply nested damaged rows.

Native source identity after verification:

| File | SHA-256 |
| --- | --- |
| `client_quotations.rs` | `DA3C562FD942E5FC9FF380FB0F25A59B62309E78153C77C56EE750ED1808CCE0` |
| `client_acquisition.rs` | `ADC7BCD54087FBB09234EFE78DD82B2D548805347F8BE520923FF2BEB20AA433` |
| `lib.rs` | `842B6EA8C6B82DA1D9BFF480FD420D12B0ADA07A638DDD99E1998EF5820832C9` |
| `memory/workspace.rs` | `A21AE42B2CD288656381B885A39645D188F52867F86F635D95964191AEB71713` |

Application sources stay frozen for root's remaining UI/browser/full audit and future coherent packaging. This checkpoint proves native command/storage tests; it does not claim a new package, installation or live client quotation was created. No private data, installed payload, owned running Friday process, dependency or frozen release artifact was changed by the native slice. Root owns canonical continuity/release updates.
