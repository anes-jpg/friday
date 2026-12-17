# FRIDAY HQ

**15 December 2026 · Console and Home**

FRIDAY opens onto work you can resume. Choose a folder, open a file or tool, or give an instruction from the same screen. Active requests bring progress and review controls into view. An idle workspace leaves that space for files.

This direction replaces the Home layouts from 13 December. The [reference map and implementation plan](docs/plans/hq-folder-workspace-2026-12-14.md) identifies the source for each surface and both rejected layouts.

## The window

A black edge joins the icon rail to the inset working canvas in both themes. Keep the supplied FRIDAY logo at the top, followed by Home, Talk, Apps, Monitor and Library. Microphone mute and Settings sit at the foot. The selected destination has a circular seat, a violet glyph and a curved notch where the rail meets the canvas.

The title bar holds Find anything (Ctrl+K), the shared action shelf and window controls. Keep Timers, Music, Widgets, Snapshots and AI work in that shelf. Routes within a group use a local strip or the compact views menu. Keep route and document strips independent so selecting a document or resizing a split pane brings the active tab into view without moving the page.

## Home

The work area is a lightly dotted canvas. Its scrollable region holds the workspace browser and a single contextual inspector. The composer has its own space below that region. Keep Home free of a second permanent navigator, prompt suggestions, an empty queue board, repeated widgets and large workflow cards.

- **Workspaces** leads the compact HQ breadcrumb. Put saved-work search, grid/list selection and New project alongside it. The gallery includes Personal and real projects. Expanding the heading reveals additional folders. Keep the selected folder visible when collapsing the gallery.
- **Folders** use layered SVG artwork with sharp paper inserts above a translucent pocket. Tint the pocket from the project choice or category. A check and pressed state indicate selection. Show the project name and the combined count of project items and open documents. Mark archived or unavailable selections explicitly.
- **Workspace tools** shows the selected name, saved directive when present and Open project or Browse projects. Brand Studio, Website builder, Email composer and Delivery are compact actions. In Personal, these actions start project creation. Carry the chosen tool through setup and name it on the final button. Explore all tools opens the map.
- **Recent** spans all workspaces. Show up to three recent documents followed by up to six completed requests, answers or saved results. **Files** and **Snapshots** follow the selected workspace. File rows show saved or draft state and reopen the owning document. Snapshot actions go through the snapshot manager. History opens run history.
- **Current instruction** and recovery prompts appear between folders and the library when needed. Show In progress for queued, running or awaiting-confirmation work and report unavailable history explicitly. Keep unfinished work out of completed results.

## Project setup

Keep the live folder preview, workspace name and destination together beside the steps. At narrow widths keep the steps and actions within reach while the fields scroll. Show errors and discard choices beside the actions. Keep entered details and starting tasks intact for retry.

Save the project, its starting tasks and selection together. Open the requested tool only after the save succeeds and the same setup and workspace still own the navigation. Canceling setup from a Personal tool returns Home. A plain New project opens the overview after saving.

## Composer and voice

Use one compact two-row form, centered at the bottom of Home. A solid editor keeps the text sharp. Confine warm light and faint characters to the upper left and cool light to the lower right. Inside the same boundary, place the text field above commands, workspace, answer length, Voice and Send or Stop.

The plus button and `/` open the same command list. The arrow keys move selection, Enter or Tab chooses an option, and Escape dismisses it. Keep Concise and Detailed in a radio menu. The workspace selector and folder gallery share a selection. Hold that selection during submission, listening and active work. Retain drafts when switching contexts.

Keep one visible glyph in each action as soon as its label changes, even when a response completes during the transition. The icon can scale into place over 160ms. With reduced motion, change it instantly. Keep the disabled Send glyph visible during dictation.

Every spoken turn keeps **Heard → Plan → Doing → Result**. Show the transcript with inline editing when allowed, steps with explicit risk and status, current action with elapsed time, and the result with review and supported undo. Keep the original project, thread, provider, source and task context attached to each request. A new Home request starts without unrelated editor sources or tasks. Verify the original receipt before undo. Preserve the spoken and visual channels and all confirmation tiers in [AGENTS.md](AGENTS.md).

## Geometry and responsive layout

Use an 8px layout grid. Subtract the inset from the outer radius to keep nested edges concentric. A 32px shell with an 8px frame gives the canvas a 24px radius. A 24px panel with 8px of inset gives the next surface 16px. Standard controls use 12px and compact controls use 8px. Allow circles for icon actions and pills for grouped composer controls. Keep a single visible boundary per surface and use dividers between rows.

| Available space | Layout |
| --- | --- |
| Desktop | The rail is 64px wide with 44px targets. The desk spans up to 1384px, the inspector spans 264–320px and the composer is up to 552px wide. |
| Gallery width | Show four columns from 648px, three from 432px, otherwise two. List view always uses one column. |
| Home pane at 980px or less | Compact the heading and metadata and use a 240px inspector. |
| Home pane at 780px or less | Place tools below the browser. At 480px or less, stack the inspector contents and use icon buttons where labels no longer fit. |
| Window at 640px or less | Use a 52px rail, 40px targets, a 4px frame and 20px outer / 16px inner corners. Move the action shelf to a second row. |

Size the desk, gallery and editor from their actual pane widths. Preserve visible keyboard focus, accessible names for icon controls, bidirectional project names and access to the last row in a short window.

## Related workspaces

| Surface | Interaction and hierarchy |
| --- | --- |
| Brand Studio | Keep Board, Identity, Applications and Palette together with contextual tools above the artwork. Pair the stage with a resizable properties panel. Stack properties below the work at 800px or less. Show the appropriate inspector for the active mode. |
| Design profile | Place Core profile, Tokens and Evidence above the long form. Pair each semantic color value with a swatch that opens the Studio picker. Apply changes the draft and Cancel leaves it alone. Show incomplete hex values inline and reopen Tokens on recovery. Allow a blank value for an unresolved choice. |
| Settings | Use a searchable category index that becomes a horizontal strip in narrow panes. Appearance has selectable Light and Dark previews. Keep the app draft save bar distinct from Daily workflow’s independent Save action and Harness preferences. |
| Automations | Pair a translucent dated agenda and dark month grid inside one landscape panel. Show only enabled automations with a known next run, grouped by local day. An agenda row focuses its saved automation. Keep the full list, paused records and Harness schedules accessible separately. |
| Task analytics | Pair the interactive daily run chart with a quieter workload summary and project links. Let users filter by project and inspect 7 or 30 days. Distinguish unavailable history, loading and a recorded period with no runs. |

## Material, type and motion

Use the installed Manrope family, tabular numbers for dates, counts and timing, and the existing icon set. The shared shell uses neutral near-black or light gray. Reserve translucency for bounded layers such as folder pockets and the agenda. Use high-opacity plates for editing, code, reviews and diffs. Prominent dark surfaces may use `0 20px 40px -15px rgba(0,0,0,0.6)`. Reduce shadow strength in light mode and leave rows flat.

Keep `--color-acid` at `oklch(68.5% 0.205 285.5)` for activity, selection, adjustable controls and keyboard focus. Keep category colors, the blue chart tint and the two composer lights local to those surfaces. State needs words or an icon in addition to color. Preserve the exact app logo.

Use 120–220ms transform or opacity transitions with `cubic-bezier(0.22, 1, 0.36, 1)`. Keep blur, material gradients and shadows static. Honor reduced motion. Run composer motion only while focused, listening or working and visible on screen. Keep the idle Orb stopped.
