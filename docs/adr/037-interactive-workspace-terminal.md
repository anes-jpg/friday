# ADR 037 — Reviewed interactive workspace terminal

Date: 11 November 2026. Status: accepted for the user-requested workspace tools.

The existing command dock executes one reviewed command and cannot retain a shell, answer prompts, or run terminal interfaces. Use `portable-pty = 0.9.0` (MIT, native Windows ConPTY) and `@xterm/xterm = 6.0.0` (MIT, VT terminal renderer). Exact package identities and versions were checked against crates.io/npm and their APIs against upstream documentation before installation. Existing pipes and a hand-written escape parser would lose real terminal behavior.

Their unmodified copyright and permission notices are bundled in `public/licenses/xterm-MIT.txt` and `public/licenses/portable-pty-MIT.txt`, copied from the installed packages.

A new `project.terminal` Red action previews the captured project folder and explicitly authorizes interactive PowerShell input for that session. No shell starts from direct IPC. Subsequent input is accepted only for an existing reviewed session whose saved project still has the same canonical root. The shell starts with no profile. Sessions are never restarted automatically after an app restart.

At most four live sessions retain at most 256 KiB of output each; input and terminal dimensions are bounded. A Windows job owns the shell and descendants; stopping, Stop All, invalidated project ownership and app exit terminate that job. Output remains data and xterm has no hyperlink/open-file or clipboard-write integration. The renderer uses the existing semantic palette and loads lazily with the terminal dock. No fit/WebGL addon or other terminal dependency is added.

Named workspace snapshots retain project identity, pane geometry, tab placement/selection and skills. Restoring a snapshot only rearranges tabs still present in memory and never restores stale file contents over current drafts. Snapshots persist through the existing versioned workbench storage and failed persistence remains visible.
