# Assistant view sources and behavior

The Friday Air Assistant is a local interface demo, isolated from the original FRIDAY application. Its four response paths use prewritten sample content; it does not send provider requests, record audio, or invoke native APIs.

The user’s selected visual lead is the supplied `Chatbot UI - AI Web Assistant.jpg`: cream glass above a sculpted background, charcoal assistant messages, white user bubbles, and ochre controls. After the initial pale direction was rejected, the Assistant was reshaped around that reference with layered glass controls, a charcoal welcome card and conversation surface, paper-style artifact covers, and readable 13–16px body/control text. The supplied `Главная _ X.jpg` informed the broader shell’s contrast and dock direction; it is not embedded by this view. Both references were visually inspected before the revision.

## Component source consulted and adapted

Discovered through the Watermelon UI MCP on 9 November 2026, then fetched with `get_component` and read before implementation:

- [Contextual AI Bar](https://ui.watermelon.sh/animated-components/contextual-ai-bar), registry entry [`contextual-ai-bar`](https://registry.watermelon.sh/r/contextual-ai-bar.json), source `components/watermelon/contextual-ai-bar.tsx`. Adapted its grouped tools/input/send layout into the floating composer, with contextual attachment disclosure and an integrated sample voice control. The implementation uses the existing React and Lucide dependencies, the demo’s shared buttons, semantic form controls, scoped CSS, and 180ms transform/opacity transitions. Upstream spring/layout/blur animation and its changing-width input were not carried over.
- [Voice Chat Disclosure](https://ui.watermelon.sh/animated-components/voice-chat-disclosure), registry entry [`voice-chat-disclosure`](https://registry.watermelon.sh/r/voice-chat-disclosure.json), source `components/watermelon/voice-chat-disclosure.tsx`. Adapted the explicit disclosure, explanatory helper text, and primary voice action into the “About this demo” panel and editable sample utterance. Remote avatars, active voice indicators, animation loops, additional icon packages, inline styles and untyped icon renderers were not carried over.

The component registry supplied source without a license header. No project-wide license is inferred by this attribution. The view is a scoped adaptation of the interaction patterns, rather than a vendored copy of either component.

## Local interactions

- Suggestions fill the editable composer; Enter sends, Shift+Enter adds a line, and IME composition does not accidentally submit.
- The voice button inserts a clearly labelled sample utterance for editing before submission. It never accesses the microphone.
- Submitted turns show a three-step plan, active Doing step and elapsed seconds, then a Result artifact. Timers are active only during the simulated task and are cleared on completion, cancellation, new chat, and unmount.
- Stop task retains a cancelled turn; Retry starts a fresh run. The request guard prevents duplicate simultaneous tasks.
- Sample context can be attached or removed. Artifacts open in a native modal dialog with Escape/close support and browser focus restoration.
- Draft text can be copied or downloaded. Pinning is local to this chat session and is reflected on its desk preview.
- Generated drafts can be undone from their Result and restored in place. Task state changes are announced through a polite live region without announcing every elapsed second.
- “Find your projects” uses the demo’s page-navigation callback.

## Verification

Aggregate TypeScript, build, and browser verification are coordinated by the parent task after all Friday Air view files and shared scaffolding are present. This document records implementation scope, not a claim that those checks have already passed.
