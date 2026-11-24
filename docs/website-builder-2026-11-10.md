# Guided website creation — 10 November 2026

Open a project's **Builder** tab, or choose **Build website** from a business listing. New business projects default to guided Better T Stack setup. Previously selected Portable, React and Dioramas recipes remain available through **Portable & existing recipes**.

## Setup

1. Choose a business website, client portal, operations dashboard or content preset. The small layout sketches illustrate the intended use; they are not generated pages.
2. Save the website name, goal, language, visual direction, content sections and selected project sources. Drafts survive closing Builder and restarting FRIDAY.
3. Review the stack and choose a new child folder name and installed package manager. FRIDAY uses the official pinned Better T Stack 3.49.0 generator. npm/pnpm/Bun must already be available as selected; creating the project does not install its application dependencies.
4. Review the native action and type **confirm**. Creation downloads and executes generator tooling. It refuses an existing destination and retains staged output on failure. A successful native receipt can be attached to the original project without changing the selected workspace. Attachment failures can be retried without rerunning generation.

| Preset | Generated foundation |
| --- | --- |
| Business website | Next.js, no database or sign-in |
| Client portal | Next.js, SQLite, Drizzle, oRPC, Better Auth |
| Operations dashboard | TanStack Router, Hono/Node, SQLite, Drizzle, oRPC, Better Auth |
| Content & stories | Astro, no backend |

All configurations explicitly disable deployment, payments, cloud database provisioning, Git initialization and application dependency installation during generation. Dashboard generation makes a disclosed, narrow change to the pinned Hono template so its server accepts PORT/HOST and defaults to loopback. The receipt records the source change. See [ADR 034](adr/034-official-better-tstack.md).

## Complete the local website

After attachment, **Build website content** sends the saved brief and quoted sources into the normal project request review. It carries the original folder and project identity; a changed folder requires fresh review. The foundation alone is not a finished business website.

The available reviewed actions are **Install dependencies**, **Set up local database** when the generated receipt contains `db:push`, **Run type checks**, **Build website**, and **Start local preview**. Apply the local schema before using account/data flows in a database preset. Actions show actual exit codes and bounded output. A failed or uncertain action is never silently replayed.

Managed preview uses installed framework commands and verifies that its owned local processes serve their expected loopback ports. A dashboard starts its backend and frontend together; portal and dashboard sign-in origins match the actual preview URLs. Readiness establishes HTTP/process availability, not successful account creation or schema setup. The embedded frame is isolated for visual inspection; use **Open local website** for sign-in and browser storage. Desktop/mobile controls resize the preview. Stop preview ends its owned process tree.

## Evidence and limits

The [builder plan and fixture evidence](plans/better-tstack-builder-2026-11-10.md) records controller and desktop/narrow UI checks. The [combined verification record](product-workflows-verification-2026-11-10.md) records native checks, final tests and build state.

The real official generator smoke request was rejected before execution by automatic approval review with a review-service failure. Mock receipts, installed-package inspection and local process fixtures do not prove actual generation, dependency installation, database setup or generated-framework builds. Those real checks remain pending through a working approval path. Live OAuth service sign-in, physical speech and clean-machine validation are also separate.

These changes are source changes. The existing installed Windows app and release installers predate them.
