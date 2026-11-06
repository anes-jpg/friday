# Continue FRIDAY with another AI

Latest checkpoint (6 November): **Work → Studio** adds editable Nodes, Web, 3D, Motion and OpenCut-based Video Studio, saved creative documents/media, draft recovery, undo/redo, portable packages and chat slash commands. The user explicitly chose OpenCut as the video foundation; the adapted MIT Classic core is pinned and attributed, with cloud services/effects/masks/retiming excluded. Fresh verification: **283 frontend tests across 45 files**, **4 native creative persistence tests**, both browser editing/export regressions, and the production frontend build (38.56s). The previous default-concurrency suite timeout passes with two workers; test timeouts were unchanged. Read `docs/creative-suite.md`, ADRs 028–030 and the newest current-state entry. This checkpoint starts from marketplace commit `d713609` on `master` and includes the requested README/source commit. The existing marketplace/native MCP and timer/music work is preserved. Imported chat exports, generated personal memory and scratch evidence stay local. `dist/` is current; Windows EXE/installers and the installed app still need rebuilding.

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
