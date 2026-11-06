# ADR 025: Portable FRIDAY development continuity

Date: 2026-10-30. Status: accepted for the user-requested cross-assistant handoff.

## Decision

Keep the canonical `SKILL.md` package under `skills/friday-continuity`, with a short root `FRIDAY_HANDOFF.md` bootstrap and an entry in `AGENTS.md`. Domain references separate stable architecture/operating constraints from the dated current-state ledger. Any harness can read the Markdown directly; optional OpenAI UI metadata does not control the core workflow.

Provide a Python-standard-library status helper and local source/skill packaging script. Reuse the release source allowlist and credential screening, include untracked source, and verify archive member hashes. The archives contain no model weights, environment caches, personal databases or credentials. They are source checkpoints, not installation bundles or test certificates.

No FRIDAY application dependency is added. The official external skill validator requires PyYAML, which is absent from the available Python environments. If needed, install it only into `scratch/skill-validation` for that validation invocation; do not add it to application requirements or lockfiles. The portable skill and its helpers require no PyYAML or paid service.

## Consequences

Future assistants must keep the ledger and relevant domain references current and confirm source/test evidence instead of trusting old counts. A source archive preserves uncommitted code but still requires documented external native resources/toolchains. Publication, installation and private data migration remain separate user-authorized actions.
