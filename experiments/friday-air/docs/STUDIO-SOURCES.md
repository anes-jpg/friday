# Friday Air Studio — sources and boundaries

This is an isolated browser demonstration in `experiments/friday-air`. It does not change the FRIDAY desktop Studio, call native IPC, contact a model provider, or render a video file.

## Component source

The Media / Text / Audio library switcher adapts Watermelon UI's `tabs-1` example, retrieved through the Watermelon MCP during this implementation. The complete example source was read before adapting its muted rounded track, elevated selected tab, and compact three-item arrangement.

- Preview: https://ui.watermelon.sh/components/tabs
- Registry source: https://registry.watermelon.sh/r/tabs-1.json
- Upstream source path: `src/data/contents/components/tabs/variant-1.tsx`
- Implementation: installed `radix-ui` Tabs primitives, restyled with the Air theme tokens and local scoped CSS. Radix provides tab focus, keyboard navigation and selection semantics.

The export disclosure uses the already installed Radix Popover for keyboard focus, outside dismissal, Escape and focus return. Icons are from the already installed `lucide-react` package. No dependencies were added.

## Artwork

The four initial scenes—The quiet coast, Through the arches, A little further, and An afternoon, still—are original SVG illustrations authored for this demo. Their flat geometric coast, architecture, dune and pool compositions are local source, with a small SVG grain pattern. No stock media, remote images, external fonts or generated raster assets are fetched. The scene preview uses Georgia with a system serif fallback; chrome inherits the Air shell typography.

The inspector, timeline and cinematic preview are composed for the Studio's specific editing workflow. They do not claim to reproduce a third-party video editor.

## Functional scope

- Four initial illustrated scenes totaling 22 seconds; add scenes from the media shelf, up to eight timeline scenes.
- Read a local JPEG, PNG or WebP image under 6 MB into browser memory and add it as a scene. The image remains local and is included as a data URL in exports.
- Edit the project title, scene caption, small detail, caption position and duration (1–12 seconds).
- Select, reorder, split and remove scenes, with a 40-edit undo history. At least one scene remains.
- Preview a timed storyboard, scrub with a native keyboard-accessible range control, return to the beginning and focus a selected scene. Playback stops on document hiding and unmounting. No interval runs while paused.
- Switch between 16:9, 9:16 and 1:1 crops, toggle captions, and apply three local caption presets.
- Toggle the visual mood track. The waveform and “Sunday, slowly.” card are illustrative placeholders; there is no audio playback or audio export.
- Download the currently displayed scene as a self-contained editable SVG, or download the scene data, timing, captions and embedded assets as JSON. Video rendering and project JSON re-import are not connected.
- Navigate to Projects, Library and Assistant through the shell-provided callbacks.

Edits live in the mounted demo view's memory; the UI does not claim a durable save. Download the story JSON to retain a copy. Controls for unimplemented zoom or keyboard shortcuts are omitted. The export menu explicitly explains the storyboard/video boundary.

## Styling and verification

All authored selectors are scoped under `.studio-view`. Chrome follows the host `--surface`, `--text`, `--muted`, `--border` and companion theme tokens. Asset colors describe the artwork, not agent activity. Transitions use only transform and opacity, 180 ms with `cubic-bezier(.22,1,.36,1)`; reduced motion disables them.

Container queries move the inspector below the stage at smaller editor widths, and turn the media shelf into a horizontal grid on compact screens. The editor has visible keyboard focus and semantic labels. No JSX inline styles, TypeScript `any`, native execution or new packages are used.

Fresh integration and browser verification are recorded by the parent Air demo task after the shell is assembled; source existence alone is not evidence of successful runtime checks.
