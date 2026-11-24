# Conversation usability improvements — 12 November 2026

Goal: make retained conversations and recorded tool results easy to find and review without changing execution or auto-follow ownership.

1. Add a searchable message finder beside the existing minimap/narrow jump selector. Search actual say/show/content and recorded tool names, retain exact message IDs, use the existing Dialog/Command keyboard and focus behavior, and bound initial visible results. Check searches beyond excerpts, keyboard selection, empty results, thread changes and immediate navigation.
2. Replace per-scroll linear message geometry reads with a cached ordered node list and binary lookup. Keep passive scrolling and immediate jump semantics. Check a long conversation, current-message selection and append after navigation in both motion modes.
3. Show truthful grouped tool status counts and let the reader filter/search recorded tools/results. Check failures, refusals, interruptions, cancellations and a result beyond the displayed summary; every result retains its original action ID and payload.
4. Run focused unit and rendered desktop/narrow checks in both themes. Parent owns combined full-suite/build/native checks and final continuity.

## Reference lock and decisions

Primary target: existing Atmospheric Halftone OS and the user's supplied MessageScroller/ToolUsed references. Preserve neutral surfaces, the instrument minimap, local typography, 16px containers/8px controls, real status labels and violet only for active work. No new animation, dependency, fabricated timings/actions or raw HTML rendering.

MCP research: 21st search returned Message Scroller36527,29255,29242 and related existing transcript patterns. Watermelon search compared Navigation-4 with Combobox8; Combobox8 source was retrieved through get_component. Borrow its search-first list, secondary detail and exact selection pattern, adapted through FRIDAY's existing Radix Dialog and cmdk Command. Reject the sample users, remote avatars, green status colors, rounded pills and transition-colors. Existing MessageScroller and ToolUsed adaptations remain the base, so no paid 21st source retrieval is needed. Refero styles search returned NO_SUBSCRIPTION; use the existing DESIGN/source references and Refero craft focus/form guidance as documented fallback.

| Decision | Source | Role | Why |
|---|---|---|---|
| Search dialog leaves the transcript unchanged | Watermelon Combobox8 and existing Dialog/Command | Focused selection | Find an old turn without filtering away the conversation |
| Excerpts use retained say/show/content and exact IDs | MessageScroller and actual Message model | Navigation evidence | Short spoken text must not hide long shown content |
| Tool filters show distinct statuses | Existing ToolUsed/ToolCallCard and native ToolStatus | Recorded action state | Interrupted or refused work must stay visible without inventing success |
| Neutral selected search/filter surfaces | AGENTS/DESIGN | Static review chrome | Violet remains active-work signal |

Risks: a portal can restore focus to a hidden opener; stale thread search state must not select another conversation; result filtering must not mutate payloads or hide incomplete statuses behind a success label. Parent source files and approval/native execution are outside this task.
