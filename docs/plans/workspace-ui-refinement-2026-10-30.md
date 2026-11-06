# Workspace UI corrections

The user's screenshots show an oversized clipped welcome view, a large uppercase command menu, a misleading companion startup error and black installer text over dark artwork.

1. Adapt Watermelon's `dropdown-menu-5`, `command-search-base`, `ui/card`, `card-3` action rows and `alert-1` compositions. Reuse installed Radix/cmdk and lucide icons; retain neutral surfaces and violet only for live state. No dependencies added.
2. Size chat content against its own pane, use compact starter cards, remove an empty file tab strip and group layout commands in a menu. Keep the composer reachable at narrow widths and normal desktop scale.
3. Show companion status, pairing and error details in separate cards. Provide explicit package repair using existing requirements in an isolated app-data environment; report actual startup diagnostics instead of attributing every failure to missing packages.
4. Keep stock WiX text regions light. Preserve the dedicated dark custom wizard's white text and separate artwork. Test packaging failure behavior and inspect regenerated artwork.
5. Verify TypeScript, native file-write and companion regressions, full frontend tests, workspace interactions and screenshots at compact and full widths.

Sources: https://ui.watermelon.sh/components/dropdown-menu, https://ui.watermelon.sh/components/alerts, and bundled Ultimate Frontend Watermelon `components/watermelon-ui/command-search-base.tsx`, `components/ui/card.tsx`, `components/base-variants/card/card-3.tsx`. The adaptations use FRIDAY actions and data rather than the sample content.
