# Friday Air Light — research and revised plan

9 November 2026. The user rejected the first creative-dashboard directions and the warm glass revision as looking AI-generated. The current request is a light version of FRIDAY with many welcoming side widgets. This document supersedes the earlier visual plan. The original FRIDAY remains untouched.

## Evidence reviewed before implementation

- User's **HALO LAB / Dribbble** reference: central assistant, light navigation, separate useful right column, restrained welcome. Adopt the hierarchy, not its fictional brand/content or decorative AI star.
- User's **soft-blue Today planner** reference: clear day strip and readable agenda with one emphasized item. Adopt the readable schedule and meaningful state.
- [Fluent 2 layout](https://fluent2.microsoft.design/layout), read live: proximity should group information without excessive boxes; white space establishes priority; dense content needs rest areas; reflow or re-architect at narrow widths; web touch targets 44×44. Use a stable central task area and independently scrollable widgets.
- [Fluent 2 typography](https://fluent2.microsoft.design/typography), read live: native fonts build familiarity; 14/20 body, 12/16 captions, 16/22 subtitles, 32/40 main titles; sentence case; normal text needs 4.5:1 contrast. Replace tiny caps and decorative copy with this hierarchy.
- Actual FRIDAY sources, read only: `src/surfaces/console/TodayView.tsx`, `src/components/work/QuickCapture.tsx`, `src/components/work/CheckpointEditor.tsx`, `src/components/work/RoutineEditor.tsx`, `src/lib/work-navigation.ts`, `src/lib/workbench.ts`, and `src/components/activities/LiveActivities.tsx`. Tasks, capture, resume, files, routines, timers and media are already FRIDAY concepts. The demo uses its own sample records, never the user's live state.
- Watermelon MCP: Calendar 11 and Task Widget Disclosure sources inspected. Calendar layout is useful but sample dates/actions and removed focus rings are unsuitable. Task Disclosure has inactive checkbox state, unnecessary icon dependencies and noncompliant motion. Adapt useful layout patterns using installed React/Radix/lucide rather than installing those samples.
- Earlier source research: Watermelon Demostack Dashboard, Contextual AI Bar, Voice Chat Disclosure, Command Search, shadcn/Radix dialog and tabs. Preserve tested interaction patterns; remove creative-SaaS marketing framing.

## Chosen design

Palette: soft cloud `#f6f7f9`, white `#ffffff`, ink `#282d37`, secondary text `#626b78`, violet activity `#7058ca`, butter notes `#fff5d8`, mist-blue agenda `#eef4fc`, pale sage focus `#edf4ea`. The main canvas is almost entirely neutral; individual widget tints help scanning.

Type: Segoe UI for familiar Windows controls and body, Manrope for the welcome heading, tabular native numerals for clocks. Body14, captions12, section16, welcome36–40. No slogan text, fake collaborators, perpetual animated decoration, or low-contrast tinted text.

Layout: compact left navigation, broad central FRIDAY conversation/work area, generous right widget rail. The welcome is an actual starting point with voice/text input and practical starter actions. Eight useful modules provide time/date, reminders, tasks, quick capture, focus timer, routines, open sample files, and a resume card. Widgets may be hidden/reordered through accessible controls. At narrow widths, the rail becomes an explicit Your day view instead of squeezing all content.

## Implementation and checks

1. Build a separate Light shell and central assistant inside this demo. Keep older variants accessible only as archived concepts.
2. Add functioning local widgets: task completion/creation, reminder editing, saved note, timer start/pause/reset, routine preview, file preview and resume.
3. Integrate existing demo Studio/Flows/Library screens under the light shell. No native calls or new dependencies.
4. Inspect1440×1000,1024×768,715×668 and390×844. Exercise keyboard dialogs, widget preferences, persistence, cancel/retry, and reduced motion. Typecheck/build only this demo and reverify original release provenance.

Limit: this is a UI prototype. Its assistant and workflow responses are local simulations. Visual quality cannot guarantee adoption or additional users; approval remains the user's decision.
