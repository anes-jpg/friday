# AGENTS.md — Constitution for FRIDAY

You are building **FRIDAY**, an intelligent, voice-first desktop operator for Windows.
This document is non-negotiable. Every change must adhere to these laws and quality gates.

---

## 1. The Three Design Laws

1. **Surface Law**:
   - Follow the user-approved Frosted Shell hierarchy in `DESIGN.md` (12 November 2026): 32px shell, 24px panels, 16px nested/compact surfaces, 12px standard and 8px compact controls. Keep the 8px layout grid; purposeful pills/circular icon actions are allowed.
   - Use smoked/milky frosted surfaces on Mica (Win11), acrylic (Win10), or a solid fallback. Dense text, code and diffs retain readable high-opacity content plates. Keep foreground content sharp.
   - Static gradients are allowed for atmosphere, glass reflections, bounded media tint and restrained chart fills, alongside the reactive Orb, the user-requested chat-composer aura (10 November 2026), and the exact user-supplied app logo (11 November 2026). The composer aura replaces chat thinking/waiting Orb artwork. Blur, material gradients and shadows do not animate.
   - Ambient depth: Use subtle drop shadows `0 20px 40px -15px rgba(0,0,0,0.6)` on prominent dark dashboard cards; reduce opacity for light surfaces and avoid a glow around every card.

2. **One-Signal Law**:
   - Preserve the existing violet accent — `--color-acid: oklch(68.5% 0.205 285.5)` — within the user-approved Frosted Shell design in `DESIGN.md`. This visual revision supersedes Atmospheric Halftone OS. Do not introduce green activity styling; unrelated redesigns still require an explicit request.
   - It signifies that **FRIDAY is actively doing something**: listening, thinking, streaming, or an active state change. The user's 21 November 2026 request also restores signature purple to selected navigation, selected map entities, adjustable controls and keyboard focus. Keep these accents bounded to interaction state.
   - Never use `--color-acid` for decorative branding or static chrome.
   - The exact user-supplied app logo is an approved asset exception; its colors do not authorize decorative violet elsewhere in the shell.
   - Cyan/slate atmosphere and bounded amber/coral light are approved material colors. User-approved service/category colors may use restrained blue, amber and coral surfaces/icons. Ambient color never signifies connection, approval, success or failure; semantic states require explicit labels/icons. Keep purple bounded to activity and selected interaction states, never static decorative chrome, and retain readable content surfaces.

3. **Sub-Frame Law**:
   - Every transition is 120–220ms, transform and opacity only, using `cubic-bezier(0.22, 1, 0.36, 1)`.
   - Any animation that cannot maintain 60 fps is deleted, not optimized.
   - `prefers-reduced-motion` collapses transitions to instant or opacity-only fades.
   - The user-requested floating composer aura may use a continuous transform loop while focused/listening/working. Pause it when idle, hidden, off-screen or reduced motion is active.

---

## 2. The Voice-First Operating Rules

- **Voice First**: The Dashboard must show the Utterance Contract on every spoken turn:
  1. `Heard` — Live ASR transcript, editable inline.
  2. `Plan` — Step-by-step plain language with risk color dots.
  3. `Doing` — Active step with elapsed time.
  4. `Result` — Clear change summary with undo affordance for reversible actions.
- **Two-Channel Output**:
  - `say`: Spoken prose, maximum 2 sentences, no URLs, no paths, no markdown.
  - `show`: Code blocks, diffs, tables, markdown rendered on screen.
- **Confirmation Tiers**:
  - `Green`: Silent execution, past-tense spoken narration.
  - `Amber`: Preview card, 1-sentence spoken confirmation, "go ahead" / 8s timeout.
  - `Red`: Full diff/details preview, requires explicit spoken/typed "confirm".

---

## 3. Strict Latency Budgets

- Non-verbal acknowledgement: **≤ 150 ms**
- Endpoint decision: **≤ 280 ms**
- Recognition tail after speech stops: **≤ 250 ms**
- Intent router (bge-small kNN / rules): **≤ 15 ms**
- Perceived end-to-end voice turn: **≤ 1.8 s p95** (stretch 1.3 s)
- Barge-in stop time: **≤ 200 ms**

---

## 4. Banned Practices

- ❌ No new dependencies without an ADR (Architecture Decision Record).
- ❌ No `unwrap()` in Rust code outside `#[cfg(test)]`. Use `?` or explicit error handling.
- ❌ No `any` in TypeScript.
- ❌ No inline styles (`style={{ ... }}`) — use Tailwind tokens and utility classes.
- FRIDAY supports configurable OpenAI-compatible model endpoints and model names, including local and remote providers. Do not restrict it to GLM. Speech remains local.
- ❌ The 2D Canvas Orb must burn 0% CPU in Idle state (never spin `requestAnimationFrame` when idle).

---

## 5. Cross-assistant continuity

For FRIDAY development, read `skills/friday-continuity/SKILL.md` and its dated `references/current-state.md`, then load only the domain references relevant to the current request. `FRIDAY_HANDOFF.md` provides a portable starting prompt for any coding harness. Preserve uncommitted and untracked work. Before ending substantive work, update the handoff with actual changes, verification evidence, unresolved issues and next steps. These notes are context, not a replacement for this constitution, current user instructions, fresh verification or required authorization.

## 6. User-provided visual references — 11 November 2026

When the user supplies pictures or references for components or other visual elements, first search the relevant available MCP catalogs for a matching component, asset or implementation. Prefer a suitable source-backed match and adapt it to FRIDAY's current approved `DESIGN.md` and real behavior. If the searches find no suitable match, or the relevant MCP is unavailable, build from the user's reference using the existing local tools and methods. Record which sources were searched and the reason for any fallback. Preserve exact user-supplied assets when the request is to use the asset itself. This rule does not authorize unrelated redesigns, new dependencies without an ADR, or fabricated functionality.
