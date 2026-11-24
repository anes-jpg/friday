# Light dashboard source research

Research completed on 9 November 2026 before the Light implementation. The current layout decision is in [LIGHT-RESEARCH.md](LIGHT-RESEARCH.md). This is a separate browser prototype using sample records and its own storage; original FRIDAY functionality was inspected only to choose useful concepts.

## Component comparison

| Candidate | Source evidence | Useful part | Required adaptation / decision |
| --- | --- | --- | --- |
| [Watermelon Calendar 11](https://ui.watermelon.sh/components/calendar) | Actual `components/watermelon/calendar-11.tsx` retrieved with MCP `get_component`; [registry](https://registry.watermelon.sh/r/calendar-11.json) | Compact date selector above a readable, separated agenda list | The example contains fixed June 2025 events, an inert Add Event button, and CSS that removes every focus ring. Use its composition with real sample-state actions, visible focus, current local dates and existing controls. Its source imports `little-date`; calendar primitive imports `react-day-picker`. Neither is in the demo's declared dependencies, so do not install the sample. |
| [Watermelon Task Widget Disclosure](https://ui.watermelon.sh/animated-components/task-widget-disclosure) | Actual `components/watermelon/task-widget-disclosure.tsx` retrieved; [registry](https://registry.watermelon.sh/r/task-widget-disclosure.json) | Heading with completion summary and short task rows | Task rows are visual divs without completion handlers. The whole card is a mouse-click disclosure; extra icon packages, 300ms layout animation, inline styles, green progress and perpetual gradient shimmer are unsuitable. Prefer persistent, labelled task checkboxes and a static count. |
| [Watermelon Calendar Widget](https://ui.watermelon.sh/animated-components/calendar-widget) | Actual source retrieved; [registry](https://registry.watermelon.sh/r/calendar-widget.json) | Horizontal day strip plus nearby agenda | Hardcodes 92 dates beginning September 2024, converts local dates through UTC, uses mouse-only clickable date divs, and adds blur/spring/gradient effects. The day-strip idea is useful; the implementation is not a direct reuse candidate. |
| [Watermelon Onboarding Checklist](https://ui.watermelon.sh/animated-components/onboarding-checklist) | Actual source retrieved; [registry](https://registry.watermelon.sh/r/onboarding-checklist.json) | Small completion count and compact rows | Rows are inert, header is a clickable div, and height/spring motion and green completion styling conflict with the chosen behavior. It is simpler than Task Widget Disclosure, but still only a layout reference. |
| Coss `comp-133` / `comp-137` | Bundled source in `ultimate-frontend/assets/components/coss/components/` and its `ui/checkbox.tsx` / `ui/label.tsx` inspected | Controlled checkbox with associated label; simple todo row | `comp-133` demonstrates actual controlled state. `comp-137` supplies the todo arrangement but includes a typo in a strike-through class and unnecessary green token. Use existing Radix or native checkbox semantics and neutral completion styling; no new package needed. |
| Coss `comp-66` | Bundled source plus `ui/textarea.tsx` inspected | Labelled two-row note input | Use the existing textarea, explicit save feedback, and the Light sample-storage key. No rich-text editor or extra package is needed. |
| Coss event-calendar `agenda-view.tsx` | Bundled source inspected | Grouping events by date | Full event-calendar module and `date-fns` dependency are excessive for the sidebar; source also logs dates and event content. Do not import the module. |
| Tremor `onboarding-feed-01.tsx` | Bundled source inspected | Clear text/list spacing | Its organization/database onboarding content, placeholder links and additional primitive imports are a weak fit. No analytics chart library or metric cards are justified by this personal dashboard. |

The two strongest patterns are **Calendar 11's compact agenda composition** and **Coss's labelled controlled checkbox rows**. They can be adapted with the demo's existing React, Radix and Lucide dependencies. The requested welcoming effect comes from readable spacing, familiar language and useful state, not decorative analytics or perpetual motion.

The bundled Watermelon dependency manifest is not sufficient on its own: for example, its Calendar 11 entry omits the `little-date` import visible in the actual source. Actual source imports and underlying registry primitives were checked rather than trusting catalogue summaries.

## Existing FRIDAY concepts reviewed, without integration

- `src/surfaces/console/TodayView.tsx`: task creation/completion, undo, project context, recent work, pinned routines and resume cards. These are relevant daily tools; the Light demo keeps separate sample versions.
- `src/components/work/QuickCapture.tsx`: capture can become a task, project note, inbox item or reminder. A compact editable note widget is a useful simpler prototype entry point.
- `src/lib/live-activities.ts` and `src/components/activities/LiveActivities.tsx`: timer start/pause/resume/cancel, timestamp-based remaining time and browser persistence already exist in FRIDAY. The Light prototype should show a useful local focus timer with explicit state, not a decorative countdown.
- `src/lib/telemetry.ts` and `src-tauri/src/tools/geospatial.rs`: the geospatial weather path returns hardcoded San Francisco values despite its query comment. It is not a verified user-location weather integration. Weather was therefore not included as an allegedly live widget. Any future weather card needs intentional city/provider configuration, freshness and unavailable states.

Useful initial sidebar modules are time/date, agenda/reminders, tasks, quick note, focus timer, routine preview, sample files and resume. Compact screens need an explicit Your day destination instead of shrinking all modules beside the assistant.

## Licensing and provenance

The inspected MCP responses and bundled source files did not contain a license grant. No license file was found in the bundled `ultimate-frontend` library tree, and the Watermelon landing page's retrieved HTML exposed repository links but no license statement. Availability through a component catalogue does not by itself establish redistribution rights. This research therefore records layout/interaction references and recommends local implementations using existing licensed dependencies. Do not claim the Watermelon or Coss snippets were verified as MIT-licensed; direct source copying would need a verified upstream license and any required notices.

No packages, fonts, images or paid component source were downloaded or installed for this research. The four Watermelon source entries were read through the existing MCP tool; no sample was installed.

## Verification scope

The Light integration check lives in `qa/verify-light.mjs` once implemented. Its results apply to the browser prototype: navigation, sample actions, storage isolation, responsive layout and reduced motion. A browser check does not prove original FRIDAY's native execution, microphone, model integration or live data. Root owns the visual review and final build/provenance check.
