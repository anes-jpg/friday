# Windows apps and plugin authoring improvements — 12 November 2026

Goal: make real Windows inventory and declarative plugin commands easier to find, review and edit without losing draft state.

1. Keep installed-app and window discovery independent when one response fails validation. Check partial success, useful errors and the existing Windows-only boundary.
2. Add installed/open-window views, deterministic sorting and bounded Show more. Keep exact AppID/HWND/PID arguments, avoid repeated submissions and show the actual foreground state. Check discovery/search/refresh/review at desktop and narrow widths.
3. Add labelled command fields with optional JSON, add/remove/format controls and draft retention across editor remounts. Keep invalid drafts blocking installation and native exact-schema validation. Check invalid fields/JSON, mode switching, removal and retained instructions.
4. Run focused tests, typecheck and rendered fixture checks; parent owns combined build and continuity.

## Reference lock and decisions

DESIGN.md's Atmospheric Halftone OS remains dominant: neutral readable surfaces, 16px containers/8px controls, existing typography, violet only for activity/focus and restrained transform/opacity motion.

Refero style search for editorial monochrome productivity settings returned NO_SUBSCRIPTION. Its bundled craft-details.md informs labelled fields, focus, code spellcheck and local errors. Watermelon MCP found Combobox8, DataTable12, DataTable4 and Popover10; DataTable4 source was retrieved. Adapt its filter-bar and visible-row logic using current FRIDAY primitives; reject sample products, price/rating controls, images, green availability and table dependencies. 21st's command-builder search returned BentoBuilder29818, AssistantComposer38323, BuildersCommunityHero27233 and PlateEditor19351; none matches declarative command authoring. Use existing Input/Textarea/Button/Field for that local adaptation, preserving raw arguments as data.

No dependency, native implementation, real app opening/focus, private account or release/install action is included. All inherited work remains preserved.
