# ADR 036 — Motion AI Kit development tooling

Date: 11 November 2026
Status: accepted by the user's explicit `npx motion-ai` request

Use the official MIT `motion-ai` 14.2.0 CLI from motiondivision/ai-kit to install its project-local Motion skill and configure the `https://mcp.motion.dev` and `https://mcp.motion.dev/plus` development servers for Codex. The installer was run for Project scope and Codex only. Its npm integrity is `sha512-GZDbAm87DU27BQKF23uvz1uctHN47T9xrz6cg+4hRdGrRQGF2EQhYPBmiik6fjxMWp9s3kd49u7GPfuBAIzt2g==`.

This adds development guidance and MCP configuration, not an application runtime dependency. Keep the existing installed Motion version and lockfile. No Motion+ package, account sign-in, credential, gated example source or audit methodology is required for the implementation. Hosted tools require reconnection before they appear in this running agent session; the installed best-practices are available immediately.

FRIDAY's constitution and current user requirements govern where toolkit examples differ: short finite tweens, transform/opacity only, reduced motion and no idle decorative rendering. Preserve existing project-local skills and Codex configuration.
