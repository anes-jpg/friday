# ADR 024: Workspace panes and declarative extensions

Status: accepted for this implementation, 30 October 2026.

The console needs files and AI work to remain available while navigating project screens. A single versioned workbench session owns file tabs, pane placement, draft text, pinned tabs, recently closed tabs, selected skills, and layout preferences. Native file writes and commands use the existing run/approval/receipt boundary. Browser imports are copies with a download action; they never claim to write the original local file.

The right dock shows real plans, tool results, context, draft comparisons, and run-backed command sessions. These sessions retain command output through conversation history; this release does not implement an interactive PTY. File reading is bounded to 16 MB, text editing to 1 MB, and browser imports to 1 MB. Storage failures leave drafts in memory and display a warning. PDF objects are restricted to blob URLs and checked for a PDF header; the CSP continues to prohibit arbitrary object origins.

Extensions are declarative instruction packages, optionally with reviewed commands using tools already registered in FRIDAY. They cannot add arbitrary JavaScript, native binaries, installation scripts, or MCP transports. Installing and replacing an extension leaves it disabled. The user separately selects enabled instructions for the next request. The native runtime resolves selected IDs against durable installed records and refuses disabled or missing packages. Package declarations do not grant tool permissions or skip confirmations.

Native installations use the existing SQLite settings store with revision checks. Repository imports read bounded UTF-8 files from raw.githubusercontent.com without following redirects. Local imports support SKILL.md and self-contained friday-plugin.json manifests. Catalogs are arrays of the same manifests. Imported source claims are unverified; the bundled catalog identifies its provenance explicitly. Existing model connection and credential settings remain the connection manager for model access.

No dependencies were added. The shell reuses installed shadcn controls and existing CSS tokens. OpenUI receives an input-size/depth gate and a local React error boundary. Incomplete generated input retains the last complete view and always leaves source inspection available.

Example plugin manifest:

```json
{
  "id": "project-status",
  "kind": "plugin",
  "name": "Project status",
  "version": "1.0.0",
  "description": "Review the selected project's Git state.",
  "instructions": "Explain the actual Git status without inventing changes.",
  "source": "local",
  "enabled": false,
  "commands": [
    { "name": "Git status", "tool": "project.command", "args": { "command": "git status --short" } }
  ]
}
```

The importer records the actual import source and forces enabled to false. Unknown manifest fields are rejected. Command definitions and argument schemas are checked by the native tool registry before persistence.
