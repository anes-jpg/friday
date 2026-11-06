# Continue FRIDAY with another AI

Latest checkpoint (6 November): the timer/music overhaul was committed as `c69cd71`. This checkpoint adds **Library → Extensions**, a Watermelon-derived marketplace for skills, command plugins and real HTTP/stdio MCP connections. It includes official-registry search/pagination, saved credentials, tool discovery and Red-reviewed calls. Verification: 268 frontend tests, 5 native MCP/approval tests, browser installation/connection/motion checks and a live 24→48-listing registry check passed. Final frontend build passed (35.52s). Read the current-state ledger and `docs/extensions-marketplace.md` for transport/auth limits and setup. The user requested a commit of all remaining project source plus a README update; inherited Android/Python experiments are included as a checkpoint, not newly certified functionality. Imported chat attachments and generated personal memory stay ignored. Windows EXE/installers have not been rebuilt; `dist/` is current.

Give your next coding assistant access to **this entire checkout**, including uncommitted and untracked source files. A fresh clone still needs the ignored speech wrappers, model assets and local runtime prerequisites. The handoff instructions themselves need no paid service, Codex account, or particular model.

Paste this into any coding harness with file and terminal access:

> Continue developing FRIDAY in this repository. Read AGENTS.md, then skills/friday-continuity/SKILL.md. Follow its startup instructions, inspect the actual working tree, and read only the references needed for my request. Preserve existing work and provider choice. Use the dated handoff as context, not proof that current checks pass. Before stopping, update the handoff with changes, evidence, and exact remaining work. My next request is: [describe what you want].

The [continuity skill](skills/friday-continuity/SKILL.md) is the main entrypoint. Its [current state](skills/friday-continuity/references/current-state.md) records the latest changes, verification and remaining work, including the 5 November memory, learned-routine and live-browser implementation. The [feature verification note](docs/useful-native-features-2026-11-05.md) distinguishes verified source from the older installed release. The [command guide](skills/friday-continuity/references/commands.md) gives the development and verification commands.

For harnesses supporting the `SKILL.md` format, copy the **whole** `skills/friday-continuity` folder into that harness's skill directory and invoke `friday-continuity`. Otherwise just ask the assistant to read the file. The canonical copy stays in this repository; update it here so future assistants inherit improvements.

The skill contains guidance, not the application code, local model weights, Python environments, credentials, or your personal database. Keep the checkout and those local prerequisites when moving computers. Do not put provider secrets or personal data into the skill or an uploaded archive. See [continuity and recovery](skills/friday-continuity/references/continuity.md).

Optional local status report (Python standard library and Git only):

```powershell
python skills/friday-continuity/scripts/handoff_status.py --root .
```

If `python` resolves to the Windows Store alias, use an installed interpreter explicitly (for example the existing `.companion-venv/Scripts/python.exe`). To create verified local skill and working-source archives, run `scripts/package-friday-handoff.py` with that interpreter. It writes to `scratch/friday-handoff/` and never uploads.

No assistant is guaranteed to handle every task equally well. The purpose of this package is to preserve the knowledge and evidence needed to continue, without depending on this conversation.
