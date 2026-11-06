# Continue FRIDAY with another AI

Latest checkpoint (6 November): added real timers and Windows now-playing support using UI MCP source. The user corrected the placement: separate **Timers** and **Music** buttons now live in the window/title bar and open floating popovers without changing workspace dimensions. Music has an explicit idle/player panel, not just a hidden note. Native timers persist in SQLite; browser preview has local timers and cannot read Windows playback. Native compile, 10 timer/router tests, 262 frontend tests before the final placement adjustment and 16 focused tests afterward passed. See the current-state ledger for final browser/build evidence and limitations. The user's saved Full motion preference remains supported. Windows EXE/installers have not been rebuilt.

Give your next coding assistant access to **this entire checkout**, including uncommitted and untracked source files. A fresh clone currently misses substantial work. The handoff instructions themselves need no paid service, Codex account, or particular model.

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
