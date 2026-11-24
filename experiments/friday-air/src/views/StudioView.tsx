import { useEffect, useId, useRef, useState } from "react"
import { Popover, Tabs } from "radix-ui"
import { ArrowLeft, ArrowRight, Captions, Check, ChevronDown, Download, Eye, EyeOff, Film, ImagePlus, Layers3, Maximize2, Music2, Pause, Play, Plus, Scissors, SkipBack, Trash2, Type, Undo2, Volume2, VolumeX } from "lucide-react"
import type { ViewProps } from "../types"
import "./StudioView.css"

type SceneKind = "coast" | "dunes" | "arches" | "pool" | "imported"
type Aspect = "landscape" | "portrait" | "square"
type CaptionPosition = "bottom" | "center" | "top"
interface MediaAsset { id: string; name: string; kind: SceneKind; duration: number; color: string; image?: string }
interface Clip { id: string; assetId: string; duration: number; caption: string; kicker: string; captionPosition: CaptionPosition }
interface FilmDraft { title: string; aspect: Aspect; clips: Clip[]; captions: boolean; music: boolean }
const initialAssets: MediaAsset[] = [
  { id: "coast", name: "The quiet coast", kind: "coast", duration: 6, color: "sea" },
  { id: "arches", name: "Through the arches", kind: "arches", duration: 5, color: "clay" },
  { id: "dunes", name: "A little further", kind: "dunes", duration: 7, color: "sand" },
  { id: "pool", name: "An afternoon, still", kind: "pool", duration: 4, color: "pool" },
]
const initialDraft: FilmDraft = {
  title: "Elsewhere — a summer journal", aspect: "landscape", captions: true, music: true,
  clips: [
    { id: "clip-coast", assetId: "coast", duration: 6, caption: "A little closer\nto quiet.", kicker: "ELSEWHERE / SUMMER JOURNAL", captionPosition: "bottom" },
    { id: "clip-arches", assetId: "arches", duration: 5, caption: "Take the long way.", kicker: "CHAPTER 02", captionPosition: "bottom" },
    { id: "clip-dunes", assetId: "dunes", duration: 7, caption: "Nothing to rush.", kicker: "CHAPTER 03", captionPosition: "center" },
    { id: "clip-pool", assetId: "pool", duration: 4, caption: "Stay a little longer.", kicker: "UNTIL NEXT TIME", captionPosition: "bottom" },
  ],
}
const totalTime = (clips: Clip[]) => clips.reduce((sum, clip) => sum + clip.duration, 0)
const clipAt = (clips: Clip[], seconds: number) => {
  let offset = 0
  return clips.find(clip => { offset += clip.duration; return seconds < offset }) ?? clips[clips.length - 1]
}
const timecode = (seconds: number) => `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${Math.floor(seconds % 60).toString().padStart(2, "0")}`
const xml = (text: string) => text.replace(/[<>&"']/g, character => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[character] ?? character)

function Artwork({ asset, id, miniature = false }: { asset: MediaAsset; id: string; miniature?: boolean }) {
  return <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" className={`studio-artwork studio-artwork-${asset.kind}`} role="img" aria-label={asset.name}>
    <defs><pattern id={`${id}-grain`} width="13" height="13" patternUnits="userSpaceOnUse"><circle cx="2" cy="3" r=".65" fill="#ffffff" opacity=".18"/><circle cx="8" cy="9" r=".55" fill="#162f31" opacity=".1"/></pattern></defs>
    {asset.kind === "coast" && <>
      <path fill="#c8d8d0" d="M0 0h1600v900H0z"/><circle cx="1130" cy="184" r="71" fill="#f4dfbd"/>
      <path fill="#83a69b" d="M0 414 290 328 545 358 810 411 1070 330 1290 368 1600 280V900H0z"/>
      <path fill="#aec7bd" d="m0 495 298-41 285 73 187-26 250-69 316 27 264-52v493H0z"/>
      <path fill="#54867f" d="M0 584q270-117 543-30t616-36 441 33v349H0z"/>
      <path fill="#d6c2a5" d="M850 900q60-163 166-205t148-105 164-19 272-79v408z"/>
      <path fill="#eee0c3" d="M950 900q67-159 154-192t143-98 173-2 180-66v358z"/>
      <path fill="#314c42" d="m1120 900 182-80 129-216 88-44 81 44v296z"/>
      <path d="m77 635 236-24m23 55 213-21m93-22 190-4M77 723l286-23m187 56 294-32" fill="none" stroke="#b1d0c0" strokeWidth="3" opacity=".38"/>
      <path d="m1240 711 13-23 19 23zm151-40 12-20 12 20z" fill="#263e36"/>
    </>}
    {asset.kind === "dunes" && <>
      <path fill="#d5c9b5" d="M0 0h1600v900H0z"/><circle cx="1150" cy="200" r="81" fill="#e9d49f"/>
      <path fill="#b4a58c" d="M0 549q263-271 535-61t471-56 594-1v469H0z"/>
      <path fill="#dbc6a5" d="M0 680q287-280 606-172t504-17 490 35v374H0z"/>
      <path fill="#b88567" d="M0 886q376-249 751-213t849-155v382H0z"/>
      <path fill="#dab492" d="M560 900q266-350 534-259t506-62v321z"/>
      <path d="m729 702 3-29 6-4 5 33m-8-25 13 10" fill="none" stroke="#423f37" strokeWidth="6" strokeLinecap="round"/>
      <path d="m749 743 10-25m8 48 12-24m6 51 14-22" fill="none" stroke="#92765d" strokeWidth="3" opacity=".6"/>
    </>}
    {asset.kind === "arches" && <>
      <path fill="#c5c8b1" d="M0 0h1600v900H0z"/>
      <path fill="#bc785c" d="M0 0h1600v900H0z"/>
      <path fill="#d69b78" d="M0 0h445v900H0zm1068 0h532v900h-532z"/>
      <path fill="#dabc93" d="M342 900V408a426 426 0 0 1 852 0v492z"/>
      <path fill="#526f60" d="M438 900V422a329 329 0 0 1 658 0v478z"/>
      <path fill="#bacbbb" d="M549 900V493a218 218 0 0 1 436 0v407z"/>
      <path fill="#e1d3b3" d="M633 900V554a136 136 0 0 1 272 0v346z"/>
      <path fill="#74988a" d="M666 900V558a103 103 0 0 1 206 0v342z"/>
      <path fill="#dbc7a1" d="m0 900 650-185h225l725 185z"/>
      <path d="m652 715-235 185m462-185 269 185m-526-123h305m-440 84h602" fill="none" stroke="#ae8e71" strokeWidth="3"/>
      <path fill="#385548" d="M897 717q-57-123 9-209-8 122 22 203zm-7-1q59-102 116-83-56 10-74 86z"/>
    </>}
    {asset.kind === "pool" && <>
      <path fill="#dbd7bc" d="M0 0h1600v900H0z"/>
      <path fill="#a5b9a5" d="M0 0h1600v422H0z"/>
      <path fill="#477064" d="M0 375q378-137 745 12t855-33v184H0z"/>
      <path fill="#d2bd99" d="M0 491h1600v409H0z"/>
      <path fill="#f0e6c9" d="m449 414 985 56 166 430H112z"/>
      <path fill="#588c88" d="m487 445 897 51 142 345H242z"/>
      <path d="m504 512 788 26M464 587l865 35m-930 34 981 38m-1082 45 1140 39" stroke="#a1c7b7" strokeWidth="3" opacity=".65" fill="none"/>
      <path d="M211 483V189q-4-65 45-75" fill="none" stroke="#645e47" strokeWidth="15"/>
      <path fill="#294e40" d="M248 125q-198-75-232 58 115-68 234-41-79-141-161-105 117 26 168 94Q393-16 461 64 322 54 267 141q132-77 220 58-132-82-226-43z"/>
      <path fill="#766a54" d="m95 536 161 33-16 14-161-32z"/>
      <path fill="#f1e9cf" d="m91 480 174 35-10 45-176-36z"/>
    </>}
    {asset.kind === "imported" && <><path fill="#31463e" d="M0 0h1600v900H0z"/><image href={asset.image} x="0" y="0" width="1600" height="900" preserveAspectRatio="xMidYMid slice"/></>}
    {!miniature && <path fill={`url(#${id}-grain)`} d="M0 0h1600v900H0z"/>}
  </svg>
}

export default function StudioView({ onNotify, onNavigate }: ViewProps) {
  const [assets, setAssets] = useState(initialAssets)
  const [draft, setDraft] = useState<FilmDraft>(initialDraft)
  const [history, setHistory] = useState<FilmDraft[]>([])
  const [selectedId, setSelectedId] = useState(initialDraft.clips[0].id)
  const [playing, setPlaying] = useState(false)
  const [playhead, setPlayhead] = useState(0)
  const [exportOpen, setExportOpen] = useState(false)
  const [libraryTab, setLibraryTab] = useState("media")
  const upload = useRef<HTMLInputElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const artId = useId().replaceAll(":", "")
  const duration = totalTime(draft.clips)
  const selectedIndex = Math.max(0, draft.clips.findIndex(clip => clip.id === selectedId))
  const selected = draft.clips[selectedIndex]
  const selectedAsset = assets.find(asset => asset.id === selected.assetId) ?? assets[0]
  const visibleClip = clipAt(draft.clips, playhead)
  const visibleAsset = assets.find(asset => asset.id === visibleClip.assetId) ?? assets[0]
  const startOf = (index: number) => totalTime(draft.clips.slice(0, index))

  useEffect(() => {
    if (!playing) return
    const began = performance.now(), origin = playhead
    const timer = window.setInterval(() => {
      const next = origin + (performance.now() - began) / 1000
      setSelectedId(clipAt(draft.clips, next).id)
      if (next >= duration) { setPlayhead(duration); setPlaying(false) } else setPlayhead(next)
    }, 80)
    const stop = () => { if (document.hidden) setPlaying(false) }
    document.addEventListener("visibilitychange", stop)
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", stop) }
  // Playback owns the starting playhead until stopped or the film changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, duration, draft.clips])

  const change = (update: (current: FilmDraft) => FilmDraft) => {
    const next = update(draft)
    setPlaying(false)
    setHistory(previous => [...previous.slice(-39), structuredClone(draft)])
    setDraft(next)
    setPlayhead(current => Math.min(current, totalTime(next.clips)))
  }
  const editClip = (patch: Partial<Clip>) => change(current => ({ ...current, clips: current.clips.map(clip => clip.id === selected.id ? { ...clip, ...patch } : clip) }))
  const chooseClip = (clip: Clip, index: number) => { setSelectedId(clip.id); setPlayhead(startOf(index)); setPlaying(false) }
  const addClip = (asset: MediaAsset) => {
    if (draft.clips.length >= 8) { onNotify("This short film has room for eight scenes. Remove a scene to add another."); return }
    const clip: Clip = { id: crypto.randomUUID(), assetId: asset.id, duration: asset.duration, caption: asset.name, kicker: "A MOMENT WORTH KEEPING", captionPosition: "bottom" }
    change(current => ({ ...current, clips: [...current.clips, clip] })); setSelectedId(clip.id); setPlayhead(duration)
    onNotify(`${asset.name} added to the timeline`)
  }
  const moveClip = (direction: -1 | 1) => {
    const next = selectedIndex + direction
    if (next < 0 || next >= draft.clips.length) return
    change(current => { const clips = [...current.clips]; [clips[selectedIndex], clips[next]] = [clips[next], clips[selectedIndex]]; return { ...current, clips } })
    const reordered = [...draft.clips]
    ;[reordered[selectedIndex], reordered[next]] = [reordered[next], reordered[selectedIndex]]
    setPlayhead(totalTime(reordered.slice(0, next)))
  }
  const splitClip = () => {
    if (selected.duration < 2 || draft.clips.length >= 8) { onNotify("A scene needs at least two seconds and a free timeline slot to split."); return }
    const position = Math.max(1, Math.min(selected.duration - 1, Math.round(playhead - startOf(selectedIndex)) || Math.floor(selected.duration / 2)))
    change(current => { const clips = [...current.clips]; clips.splice(selectedIndex, 1, { ...selected, duration: position }, { ...selected, id: crypto.randomUUID(), duration: selected.duration - position }); return { ...current, clips } })
    setPlayhead(startOf(selectedIndex))
    onNotify(`Scene split at ${position} seconds. Both pieces remain editable.`)
  }
  const removeClip = () => {
    if (draft.clips.length <= 1) return
    const clips = draft.clips.filter(clip => clip.id !== selected.id)
    const nextIndex = Math.max(0, selectedIndex - 1)
    change(current => ({ ...current, clips }))
    setSelectedId(clips[nextIndex].id)
    setPlayhead(totalTime(clips.slice(0, nextIndex)))
  }
  const undo = () => {
    const prior = history.at(-1); if (!prior) return
    setDraft(prior); setHistory(history.slice(0, -1)); setSelectedId(prior.clips[0].id); setPlayhead(0); setPlaying(false)
    onNotify("Last edit undone")
  }
  const download = (data: string, type: string, name: string) => {
    const url = URL.createObjectURL(new Blob([data], { type })), link = document.createElement("a")
    link.href = url; link.download = name; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); setExportOpen(false)
  }
  const exportArtwork = () => {
    const art = frame.current?.querySelector("svg"); if (!art) return
    const copy = art.cloneNode(true) as SVGSVGElement
    copy.setAttribute("width", "1600"); copy.setAttribute("height", "900")
    if (draft.aspect === "portrait") { copy.setAttribute("viewBox", "547 0 506 900"); copy.setAttribute("width", "900"); copy.setAttribute("height", "1600") }
    if (draft.aspect === "square") { copy.setAttribute("viewBox", "350 0 900 900"); copy.setAttribute("width", "1200"); copy.setAttribute("height", "1200") }
    if (draft.captions) {
      const width = draft.aspect === "portrait" ? 506 : draft.aspect === "square" ? 900 : 1600
      const cropLeft = draft.aspect === "portrait" ? 547 : draft.aspect === "square" ? 350 : 0
      const left = cropLeft + width * .065, fontSize = width * .072, lineHeight = fontSize * 1.08
      const captionWidth = width * .87, lines: string[] = []
      const context = document.createElement("canvas").getContext("2d")
      if (context) context.font = `${fontSize}px Georgia`
      for (const paragraph of visibleClip.caption.split("\n")) {
        let line = ""
        for (const word of paragraph.split(/\s+/)) {
          const next = line ? `${line} ${word}` : word
          if (line && (context?.measureText(next).width ?? next.length * fontSize * .5) > captionWidth) { lines.push(line); line = word } else line = next
        }
        lines.push(line)
      }
      const shownLines = lines.slice(0, 3)
      const textHeight = (shownLines.length - 1) * lineHeight
      const y = visibleClip.captionPosition === "top" ? 150 + fontSize : visibleClip.captionPosition === "center" ? 450 - textHeight / 2 : 790 - textHeight
      copy.insertAdjacentHTML("beforeend", `<g fill="#fffdf1" font-family="Georgia,serif"><text x="${left}" y="${y - fontSize - width * .025}" font-family="Arial,sans-serif" font-size="${width * .018}" letter-spacing="${width * .004}">${xml(visibleClip.kicker)}</text>${shownLines.map((line, index) => `<text x="${left}" y="${y + index * lineHeight}" font-size="${fontSize}" textLength="${Math.min(captionWidth, context?.measureText(line).width ?? line.length * fontSize * .5)}" lengthAdjust="spacingAndGlyphs">${xml(line)}</text>`).join("")}</g>`)
    }
    download(new XMLSerializer().serializeToString(copy), "image/svg+xml;charset=utf-8", "elsewhere-frame.svg")
    onNotify("Current frame downloaded as an editable SVG")
  }
  const importImage = async (file?: File) => {
    if (!file) return
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 6_000_000) { onNotify("Choose a JPG, PNG or WebP image under 6 MB."); return }
    try {
      const image = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error("Image could not be read")); reader.readAsDataURL(file) })
      const asset: MediaAsset = { id: crypto.randomUUID(), name: file.name.replace(/\.[^.]+$/, ""), kind: "imported", duration: 5, color: "sea", image }
      setAssets(current => [...current, asset]); setLibraryTab("media"); onNotify(`${file.name} is ready in your media library`)
    } catch { onNotify("That image could not be opened. Try another file.") }
  }

  return <div className="studio-view">
    <section className="studio-editor" aria-label="Film editor">
      <header className="studio-editor-header"><button className="studio-icon-button studio-back-button" aria-label="Back to projects" onClick={() => onNavigate("projects")}><ArrowLeft size={18}/></button><div className="studio-project-identity"><span className="studio-project-symbol"><Film size={18}/></span><div><input aria-label="Film title" maxLength={80} value={draft.title} onChange={event => change(current => ({ ...current, title: event.target.value }))}/><span><i/>CREATIVE STUDIO <span className="studio-title-divider">·</span> {draft.clips.length} scenes</span></div></div><div className="studio-editor-actions"><button className="studio-icon-button" aria-label="Undo last studio edit" disabled={!history.length} onClick={undo}><Undo2 size={17}/></button><span className="studio-save-indicator"><span/>Session draft</span><button className="studio-icon-button studio-library-link" aria-label="Open creations library" onClick={() => onNavigate("library")}><Layers3 size={17}/></button><Popover.Root open={exportOpen} onOpenChange={setExportOpen}><Popover.Trigger asChild><button className="studio-export-button"><Download size={15}/>Export<ChevronDown size={13}/></button></Popover.Trigger><Popover.Content className="studio-export-menu" align="end" sideOffset={10} aria-label="Export your story"><strong>Take your work with you</strong><button onClick={exportArtwork}><ImagePlus size={16}/><span>Current frame<small>Editable SVG artwork</small></span></button><button onClick={() => { download(JSON.stringify({ format: "friday-air-story-v1", draft, assets }, null, 2), "application/json", "elsewhere-story.json"); onNotify("Editable story downloaded as JSON") }}><Film size={16}/><span>Story project<small>Scenes, timing and captions · JSON</small></span></button><p>Playback is a storyboard preview. Video rendering isn’t connected in this demo.</p></Popover.Content></Popover.Root></div></header>
      <div className="studio-editing-grid">
        <aside className="studio-library">
          <Tabs.Root value={libraryTab} onValueChange={setLibraryTab}><Tabs.List className="studio-library-tabs" aria-label="Studio library"><Tabs.Trigger value="media"><Film size={15}/>Media</Tabs.Trigger><Tabs.Trigger value="text"><Type size={16}/>Text</Tabs.Trigger><Tabs.Trigger value="audio"><Music2 size={15}/>Audio</Tabs.Trigger></Tabs.List>
            <Tabs.Content value="media" className="studio-library-content"><div className="studio-library-title"><span>Project media</span><span>{assets.length} assets</span></div><div className="studio-asset-grid">{assets.map((asset, index) => <button key={asset.id} className="studio-asset" onClick={() => addClip(asset)} title={`Add ${asset.name} to timeline`}><span className="studio-asset-art"><Artwork asset={asset} id={`${artId}-asset-${index}`} miniature/><span>{timecode(asset.duration)}</span><b><Plus size={15}/></b></span><strong>{asset.name}</strong><small>{asset.kind === "imported" ? "IMAGE" : "ILLUSTRATED SCENE"}</small></button>)}</div><input ref={upload} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={event => { void importImage(event.target.files?.[0]); event.target.value = "" }}/><button className="studio-import-button" onClick={() => upload.current?.click()}><ImagePlus size={19}/><span>Bring your own moments<small>Upload an image</small></span><Plus size={15}/></button><p className="studio-library-note">Click any scene to add it to your story.</p></Tabs.Content>
            <Tabs.Content value="text" className="studio-library-content"><div className="studio-library-title"><span>Make a statement</span></div>{[{ label: "The opening line", caption: "A little closer\nto quiet.", kicker: "ELSEWHERE / SUMMER JOURNAL", position: "bottom" as const }, { label: "A moment to pause", caption: "Nothing to rush.", kicker: "TAKE YOUR TIME", position: "center" as const }, { label: "The last word", caption: "See you out there.", kicker: "MADE OF LITTLE MOMENTS", position: "bottom" as const }].map(template => <button key={template.label} className="studio-text-preset" onClick={() => { editClip({ caption: template.caption, kicker: template.kicker, captionPosition: template.position }); onNotify("Caption style applied to this scene") }}><span>Aa</span><strong>{template.label}</strong><small>Editorial serif + a quiet detail</small></button>)}</Tabs.Content>
            <Tabs.Content value="audio" className="studio-library-content"><div className="studio-library-title"><span>Set the mood</span></div><div className="studio-audio-art"><Music2 size={29}/><span>Sunday, slowly.</span><small>AMBIENT / 82 BPM</small></div><p className="studio-audio-description">A soft place for your story to land. The mood track is a visual placeholder in this prototype.</p><button className="studio-import-button" onClick={() => change(current => ({ ...current, music: !current.music }))}>{draft.music ? <Check size={17}/> : <Plus size={17}/>}<span>{draft.music ? "Remove mood track" : "Add mood track"}</span></button></Tabs.Content>
          </Tabs.Root>
        </aside>
        <section className="studio-preview-area" aria-label="Story preview"><div className="studio-preview-topline"><span><i/>STORY PREVIEW</span><div className="studio-aspect-control" role="group" aria-label="Preview aspect ratio">{([{ id: "landscape", label: "16:9" }, { id: "portrait", label: "9:16" }, { id: "square", label: "1:1" }] as const).map(aspect => <button key={aspect.id} aria-pressed={draft.aspect === aspect.id} onClick={() => change(current => ({ ...current, aspect: aspect.id }))}>{aspect.label}</button>)}</div></div>
          <div className="studio-stage"><div className="studio-preview-frame" data-aspect={draft.aspect} ref={frame}><Artwork asset={visibleAsset} id={`${artId}-main`}/>{draft.captions && <div className={`studio-scene-caption studio-caption-${visibleClip.captionPosition}`}><span>{visibleClip.kicker}</span><h2>{visibleClip.caption}</h2></div>}<div className="studio-frame-mark">FRIDAY AIR <span>STUDIO</span></div></div></div>
          <div className="studio-transport"><span className="studio-current-scene">{String(draft.clips.indexOf(visibleClip) + 1).padStart(2, "0")} <i>/</i> {String(draft.clips.length).padStart(2, "0")}<small>{visibleAsset.name}</small></span><div className="studio-play-controls"><button className="studio-icon-button" aria-label="Return to beginning" onClick={() => { setPlayhead(0); setSelectedId(draft.clips[0].id); setPlaying(false) }}><SkipBack size={16}/></button><button className="studio-play-button" aria-label={playing ? "Pause story preview" : "Play story preview"} onClick={() => { if (playhead >= duration) setPlayhead(0); setPlaying(!playing) }}>{playing ? <Pause size={17} fill="currentColor"/> : <Play size={17} fill="currentColor"/>}</button><span>{timecode(playhead)}<small> / {timecode(duration)}</small></span></div><button className="studio-icon-button studio-focus-scene" aria-label="Focus selected scene" onClick={() => { setPlayhead(startOf(selectedIndex)); setPlaying(false); onNotify(`Focused on ${selectedAsset.name}`) }}><Maximize2 size={16}/></button></div>
        </section>
        <aside className="studio-inspector">
          <header><span>Scene {String(selectedIndex + 1).padStart(2, "0")}</span><span className="studio-selected-chip">Selected</span></header>
          <div className="studio-inspector-asset"><Artwork asset={selectedAsset} id={`${artId}-inspector`} miniature/><div><strong>{selectedAsset.name}</strong><small>{selected.duration}s · {selectedAsset.kind === "imported" ? "Your image" : "Illustrated scene"}</small></div></div>
          <Tabs.Root defaultValue="captions" className="studio-inspector-panels">
            <Tabs.List className="studio-inspector-tabs" aria-label="Scene properties"><Tabs.Trigger value="captions"><Type size={14}/>Typography</Tabs.Trigger><Tabs.Trigger value="scene"><Scissors size={14}/>Scene</Tabs.Trigger></Tabs.List>
            <Tabs.Content value="captions">
              <section><div className="studio-setting-heading"><Captions size={15}/><h3>Caption</h3><button className="studio-icon-button" aria-label={draft.captions ? "Hide captions" : "Show captions"} onClick={() => change(current => ({ ...current, captions: !current.captions }))}>{draft.captions ? <Eye size={14}/> : <EyeOff size={14}/>}</button></div><label className="studio-field">Small detail<input aria-label="Small detail" value={selected.kicker} maxLength={55} onChange={event => editClip({ kicker: event.target.value })}/></label><label className="studio-field">Main caption<textarea aria-label="Main caption" rows={3} value={selected.caption} maxLength={120} onChange={event => editClip({ caption: event.target.value })}/></label><label className="studio-field">Placement<select aria-label="Placement" value={selected.captionPosition} onChange={event => editClip({ captionPosition: event.target.value as CaptionPosition })}><option value="bottom">Bottom left</option><option value="center">Middle left</option><option value="top">Top left</option></select></label><div className="studio-type-specimen"><span>Ag</span><div><strong>Editorial serif</strong><small>Georgia · Regular</small></div></div></section>
            </Tabs.Content>
            <Tabs.Content value="scene">
              <section><div className="studio-setting-heading"><Scissors size={15}/><h3>Timing & order</h3></div><div className="studio-duration-control"><span>Scene duration</span><div><button aria-label="Shorten selected scene" disabled={selected.duration <= 1} onClick={() => editClip({ duration: selected.duration - 1 })}>−</button><output>{selected.duration}.0s</output><button aria-label="Lengthen selected scene" disabled={selected.duration >= 12} onClick={() => editClip({ duration: selected.duration + 1 })}>+</button></div></div><div className="studio-order-controls"><button disabled={selectedIndex === 0} onClick={() => moveClip(-1)}><ArrowLeft size={14}/>Earlier</button><button disabled={selectedIndex === draft.clips.length - 1} onClick={() => moveClip(1)}>Later<ArrowRight size={14}/></button></div><button className="studio-split-button" onClick={splitClip}><Scissors size={14}/>Split scene</button><p className="studio-scene-guidance">Shape the rhythm. Each scene can run from 1 to 12 seconds.</p></section><button className="studio-delete-scene" disabled={draft.clips.length <= 1} onClick={removeClip}><Trash2 size={13}/>Remove scene</button>
            </Tabs.Content>
          </Tabs.Root>
        </aside>
      </div>
      <section className="studio-timeline" aria-label="Story timeline"><header><div><Layers3 size={16}/><strong>Your story</strong><span>{draft.clips.length} scenes · {duration} seconds</span></div><div><button className="studio-icon-button" aria-label="Split selected timeline clip" onClick={splitClip}><Scissors size={15}/></button><button className="studio-icon-button" aria-label="Undo timeline edit" disabled={!history.length} onClick={undo}><Undo2 size={15}/></button><span className="studio-timeline-scale">Fit to story</span></div></header><div className="studio-timeline-body"><div className="studio-track-labels"><span/><span><Film size={14}/>Scenes<Layers3 size={12}/></span><span><Type size={14}/>Captions<button aria-label={draft.captions ? "Hide timeline captions" : "Show timeline captions"} onClick={() => change(current => ({ ...current, captions: !current.captions }))}>{draft.captions ? <Eye size={12}/> : <EyeOff size={12}/>}</button></span><span><Music2 size={14}/>Mood<button aria-label={draft.music ? "Remove mood track" : "Enable mood track"} onClick={() => change(current => ({ ...current, music: !current.music }))}>{draft.music ? <Volume2 size={12}/> : <VolumeX size={12}/>}</button></span></div><div className="studio-track-area"><div className="studio-timeline-ruler">{Array.from({ length: 7 }, (_, index) => <span key={index}>{timecode(duration * index / 6)}</span>)}</div><label className="studio-scrubber"><span className="studio-visually-hidden">Scrub story preview</span><input aria-label="Scrub story preview" type="range" min={0} max={duration} step={.1} value={Math.min(playhead, duration)} onChange={event => { const value = Number(event.target.value); let start = 0; const clip = draft.clips.find(item => { start += item.duration; return value < start }) ?? draft.clips[draft.clips.length - 1]; setPlayhead(value); setSelectedId(clip.id); setPlaying(false) }}/></label><div className="studio-scene-track">{draft.clips.map((clip, index) => { const asset = assets.find(item => item.id === clip.assetId) ?? assets[0]; return <button key={clip.id} data-duration={clip.duration} className={`studio-timeline-clip studio-clip-${asset.color} ${selected.id === clip.id ? "is-selected" : ""}`} aria-label={`Select scene ${index + 1}: ${asset.name}`} aria-pressed={selected.id === clip.id} onClick={() => chooseClip(clip, index)}><span className="studio-clip-thumb"><Artwork asset={asset} id={`${artId}-clip-${index}`} miniature/></span><span><strong>{asset.name}</strong><small>{clip.duration}.0s</small></span></button> })}</div><div className={`studio-caption-track ${!draft.captions ? "is-muted" : ""}`}>{draft.clips.map((clip, index) => <button key={clip.id} data-duration={clip.duration} onClick={() => chooseClip(clip, index)} title={`Edit caption: ${clip.caption}`}><Type size={11}/><span>{clip.caption.replaceAll("\n", " ")}</span></button>)}</div><button className={`studio-audio-track ${!draft.music ? "is-muted" : ""}`} aria-label={draft.music ? "Remove visual mood track" : "Restore visual mood track"} onClick={() => change(current => ({ ...current, music: !current.music }))}><Music2 size={12}/><strong>Sunday, slowly.</strong><svg viewBox="0 0 720 28" preserveAspectRatio="none" aria-hidden>{Array.from({ length: 100 }, (_, index) => { const height = 3 + ((index * 17 + 11) % 23); return <line key={index} x1={index * 7.2 + 3} y1={14 - height / 2} x2={index * 7.2 + 3} y2={14 + height / 2}/> })}</svg><span>Visual mood track</span></button><svg className="studio-playhead" viewBox="0 0 1000 170" preserveAspectRatio="none" aria-hidden><line x1={Math.min(playhead / duration, 1) * 1000} x2={Math.min(playhead / duration, 1) * 1000} y1="20" y2="168"/><path d={`M${Math.min(playhead / duration, 1) * 1000 - 5} 4h10v9l-5 7-5-7z`}/></svg></div></div><footer><span><Play size={11}/> Use the preview controls to play your story</span><span>Storyboard preview <i/> {draft.aspect === "portrait" ? "1080 × 1920" : draft.aspect === "square" ? "1080 × 1080" : "1920 × 1080"}</span></footer></section>
    </section>
  </div>
}
