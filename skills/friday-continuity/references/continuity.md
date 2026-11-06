# Preserve continuity across assistants

## What the next assistant actually needs

1. The working checkout, including uncommitted and untracked source. On 30 October, `master` at `b85297e` was only a baseline; many implemented changes were not committed. A clone of that commit is not equivalent to this workspace.
2. Root `AGENTS.md`, `DESIGN.md`, `FRIDAY_HANDOFF.md` and the whole `skills/friday-continuity` directory.
3. The current-state ledger, relevant plans/ADRs, actual test evidence and artifact status.
4. Toolchain/local prerequisites or a clear list of what must be provisioned. Git intentionally excludes model weights, vendor sources, environment caches and build outputs in this checkout.
5. User approval/context for external actions. A predecessor's plan or skill is not authorization to publish, spend money, send messages, install software or expose a gateway.

The model/harness can be changed independently of FRIDAY's configured provider. Do not change application provider settings just because the development assistant changes.

## Low-context startup

Read `SKILL.md` + `current-state.md` first. Use `architecture.md` to locate the affected area, then load one domain guide and the necessary command section. Search specific symbols and callers instead of loading the entire repository or every historic plan. Avoid repeated full builds and paid test prompts for routine work. A basic assistant with file reads, edits, Git and a terminal can use all essential guidance here.

If no skill loader exists, paste the prompt in `FRIDAY_HANDOFF.md`. If the harness supports skills, copy the entire skill directory into its documented skill location; do not copy just `SKILL.md` and lose the references/scripts. The canonical maintained copy remains under `skills/friday-continuity` in the repo. Optional UI metadata in `agents/openai.yaml` can be ignored by other harnesses.

## Update the ledger before stopping

Update `references/current-state.md` after substantive changes or an interruption. Include:

- Date, current user objective and priority changes.
- Current branch/HEAD and relevant uncommitted work; distinguish inherited work from your edits.
- Implemented behavior with exact paths, design decisions and boundaries.
- Checks actually run, exit/result counts, the tested scenario, and warnings. A prior passing count is historical until rerun on changed code.
- Failed or unverified scenarios, their concrete evidence, and whether they block completion.
- Running commands/ports/artifacts and how to resume or inspect them. Tool session IDs are temporary hints for the same harness session, not portable process identifiers.
- The next one to three concrete actions, without restarting already completed work.
- Whether artifacts contain the latest sources, and whether installation/publication happened.

Change domain references when architecture or commands change. Keep the stable entrypoint compact. Do not accumulate full chat transcripts, generic instructions or old implementation plans as mandatory context. Remove superseded advice only after confirming it is no longer relevant.

## Inventory and backup

The bundled `scripts/handoff_status.py` is read-only by default and has no third-party Python dependency. It records Git identity, changed-path metadata, selected file hashes and command availability; it does not read secret values or run application commands. With `--output`, it writes the report to a chosen path **inside the repo**. It is evidence about files, not a source backup and not a test runner.

Before moving machines, copy the actual checkout using a trusted local backup mechanism or make reviewed Git commits when requested. Preserve needed ignored source dependencies (notably the local sherpa wrapper) separately. Do not rely on a patch alone: ordinary diffs omit untracked source. Do not run `git clean`, `reset --hard` or a blanket stash/drop to tidy the handoff.

Keep secrets out of a shared source archive: `.env` files, provider keys, personal databases, recordings, local pairing/network config, credential-store exports, signing keys and `local.properties`. A source-only bundle should have an explicit allowlist and integrity manifest. Do not sweep the whole home directory or copy environment values into notes.

Personal FRIDAY data is separate from code. SQLite data, WebView/browser draft storage and saved credentials need their own deliberate migration plan. Save/download dirty drafts. Back up SQLite coherently, not just one file while WAL writes are active. Re-enter credentials through the destination's supported credential store rather than embedding them in a skill.

## Recovery rules

- Missing external component/docs tool: use local adapted components/source and report the missing capability if it matters.
- Missing native toolchain/models on Linux/cloud: perform the available frontend/Python work and clearly defer Windows/hardware proof; do not fake it.
- Interrupted build: check process state and file timestamps/hashes; a package left by a failed build is not a valid current artifact.
- Stale installed app: verify the executable path and version/build. A new `dist/` does not update the installed binary.
- A failing test or loader: isolate environmental versus product failure using the existing helpers. Do not weaken tests or delete real data.
- Conflicting old docs: use current user intent, root requirements, source and fresh evidence. Update the obsolete note as part of relevant work.
