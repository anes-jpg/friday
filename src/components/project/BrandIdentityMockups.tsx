import { useEffect, useId, useMemo, useState } from "react"
import { Download, Image as ImageIcon, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { downloadBlob } from "@/lib/creative/archive"
import { renderIdentityMockupPng, type IdentityMockup, type IdentityMockupFace, type IdentityRecipe } from "@/lib/brand-identity-kit"
import { projectMockupMeshPoint } from "@/lib/brand-mockup-perspective"
import type { IdentityReviewTarget } from "@/lib/brand-identity-preflight"
import { BrandIdentityCanvas, type IdentityTextSession } from "./BrandIdentityCanvas"

export function BrandMockupSurfacePicker({ faces, selectedId, label, disabled, onSelect }: { faces: IdentityMockupFace[]; selectedId: string; label: string; disabled: boolean; onSelect: (id: string) => void }) {
  return <div className="identity-face-tabs" role="group" aria-label={label}>
    {faces.length > 4 ? <label className="identity-face-select">Surface<select aria-label={label} value={selectedId} disabled={disabled} onChange={event => onSelect(event.target.value)}>{faces.map((face, index) => <option key={face.id} value={face.id}>{index + 1}. {face.title}{face.limitedPrintArea ? " · Limited print space" : ""}</option>)}</select></label>
      : faces.map((face, index) => <button type="button" key={face.id} aria-pressed={face.id === selectedId} disabled={disabled} onClick={() => onSelect(face.id)}><span aria-hidden="true">{index + 1}. </span>{face.title}</button>)}
  </div>
}

function surfaceOutline(face: IdentityMockupFace): string {
  const mesh = face.mesh
  const points = mesh ? Array.from({ length: 64 }, (_, index) => {
    const edge = Math.floor(index / 16), position = (index % 16) / 16
    const [horizontal, vertical] = edge === 0 ? [position, 0] : edge === 1 ? [1, position] : edge === 2 ? [1 - position, 1] : [0, 1 - position]
    return projectMockupMeshPoint(mesh, horizontal, vertical)
  }) : face.quad
  return points.map(point => point.map(value => Number(value.toFixed(2))).join(",")).join(" ")
}

export function BrandIdentityMockups({ textSession, items, recipe, disabled, reviewTarget, onSelectionChange, onExport, onRecipeChange }: { textSession: IdentityTextSession; items: IdentityMockup[]; reviewTarget?: IdentityReviewTarget; recipe: IdentityRecipe; disabled: boolean; onSelectionChange?: () => void; onExport: (item: IdentityMockup) => void; onRecipeChange: (recipe: IdentityRecipe, historyGroup?: string) => boolean | void }) {
  const id = useId()
  const [query, setQuery] = useState("")
  const [outline, setOutline] = useState(false)
  const [selectedId, setSelectedId] = useState<IdentityMockup["id"]>(items[0]?.id || "signboard")
  const [preview, setPreview] = useState<{ key: string; url: string }>()
  const [faceId, setFaceId] = useState("")
  const canSwitch = textSession.canSwitch
  const [error, setError] = useState("")
  const requested = reviewTarget && items.find(item => item.faces.some(surface => surface.canvasId === reviewTarget.canvasId))
  const selected = requested || items.find(item => item.id === selectedId) || items[0]
  const face = selected?.faces.find(item => requested ? item.canvasId === reviewTarget?.canvasId : item.id === faceId) || selected?.faces[0]
  const search = query.trim().toLocaleLowerCase()
  const filtered = items.filter(item => [item.title, item.category || "", ...item.faces.map(surface => surface.title)].join(" ").toLocaleLowerCase().includes(search))
  const chooseScene = (item: IdentityMockup) => {
    if (disabled || !canSwitch()) return
    onSelectionChange?.()
    setSelectedId(item.id)
    setFaceId("")
  }
  useEffect(() => {
    if (requested && face) {
      setSelectedId(requested.id)
      setFaceId(face.id)
      setQuery("")
    }
  }, [requested?.id, reviewTarget?.canvasId, reviewTarget?.elementId])
  const fingerprint = useMemo(() => selected ? JSON.stringify([selected.id, selected.faces.map(face => [face.id, face.svg]), selected.imagePath]) : "", [selected])

  useEffect(() => {
    if (!selected) return
    const operation = new AbortController()
    let url = ""
    setPreview(undefined)
    setError("")
    void renderIdentityMockupPng(selected, operation.signal).then(blob => {
      if (operation.signal.aborted) return
      url = URL.createObjectURL(blob)
      setPreview({ key: fingerprint, url })
    }).catch(failure => { if (!operation.signal.aborted) { setPreview(undefined); setError(failure instanceof Error ? failure.message : String(failure)) } })
    return () => { operation.abort(); if (url) URL.revokeObjectURL(url) }
  }, [fingerprint])

  if (!selected) return null
  const stem = selected.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
  return <section className="identity-photographic-gallery" aria-label="Supplied premium mockup applications" aria-busy={!error && preview?.key !== fingerprint}>
    <header className="identity-photographic-heading"><div><h4>See the identity in real scenes.</h4><p>Choose a scene, then a surface to edit. Export the photograph as PNG or keep the selected artwork as SVG.</p></div><span><ImageIcon size={15} />{items.length} scenes · {items.reduce((sum, item) => sum + item.faces.length, 0)} surfaces</span></header>
    <div className="identity-photographic-layout">
      <div className="identity-photographic-preview">
        <div className="identity-preview-toolbar"><span><span className="identity-preview-dot" />{selected.title} / {selected.width} × {selected.height}</span><Button type="button" variant="outline" size="sm" disabled={disabled || textSession.active || preview?.key !== fingerprint} onClick={() => onExport(selected)}><Download size={14} />Export scene PNG</Button></div>
        <div className="identity-photographic-frame">{preview?.key === fingerprint ? <><img src={preview.url} alt={`${selected.title} with ${selected.faces.length} editable brand surfaces`} />{outline && face && <svg className="identity-surface-outline" viewBox={`0 0 ${selected.width} ${selected.height}`} aria-hidden="true"><polygon className="identity-surface-outline-contrast" points={surfaceOutline(face)} /><polygon points={surfaceOutline(face)} /></svg>}</> : <p role={error ? "alert" : "status"}>{error || "Rendering the supplied photograph and this identity…"}</p>}</div>
        <p className="identity-artwork-caption">The original photograph, scene lighting and object texture are preserved. The artwork is perspective-mapped onto the supplied surfaces.</p>
        {face && <section className="identity-face-editor" aria-label="Edit mockup surface">
          <div className="identity-surface-heading"><strong>Editable surface artwork</strong><button type="button" aria-pressed={outline} onClick={() => setOutline(!outline)}>Surface outline</button></div>
          <BrandMockupSurfacePicker faces={selected.faces} selectedId={face.id} label="Mockup surfaces" disabled={disabled || textSession.active} onSelect={value => { if (canSwitch()) { onSelectionChange?.(); setFaceId(value) } }} />
          <div className="identity-editable-faces"><div><span>{selected.faces.indexOf(face) + 1} of {selected.faces.length} · {face.width} × {face.height} SVG</span><Button type="button" variant="ghost" size="sm" disabled={disabled || textSession.active} onClick={() => downloadBlob(new Blob([face.svg], { type: "image/svg+xml;charset=utf-8" }), `${stem}-${face.id}.svg`)}><Download size={14} />Export selected SVG</Button></div></div>
          {face.limitedPrintArea && <p className="identity-artwork-caption" role="note"><strong>Limited print space.</strong> Part of this surface is obstructed. Keep essential artwork in the visible area and inspect the scene before export.</p>}
          {outline && <p className="identity-artwork-caption">Outline: surface {selected.faces.indexOf(face) + 1}, {face.title}. Preview guide only; exports contain the artwork.</p>}
          <BrandIdentityCanvas textSession={textSession} surface key={face.canvasId} reviewTarget={reviewTarget} document={{ ...face, id: face.canvasId }} recipe={recipe} disabled={disabled} onRecipeChange={onRecipeChange} />
        </section>}
      </div>
      <div className="identity-photographic-browser">
        <label className="identity-scene-search" htmlFor={`${id}-search`}>Find a scene<Input id={`${id}-search`} type="search" icon={<Search size={14} />} placeholder="Scene or surface name" value={query} aria-controls={`${id}-scenes`} onChange={event => setQuery(event.target.value)} /></label>
        <p className="identity-artwork-caption" role="status">{filtered.length} of {items.length} scenes{search && !filtered.some(item => item.id === selected.id) ? " · Current scene stays open" : ""}</p>
        <div id={`${id}-scenes`} className="identity-photographic-scenes" role="group" aria-label="Supplied photographic scenes">
          {filtered.map(item => <button type="button" key={item.id} aria-pressed={selected.id === item.id} disabled={disabled} onClick={() => chooseScene(item)}>
            <span className="identity-photographic-scene-mark" aria-hidden="true"><ImageIcon size={19} /></span><span><strong>{item.title}</strong><small>{item.faces.length} {item.faces.length === 1 ? "surface" : "surfaces"}{item.faces.some(surface => surface.limitedPrintArea) ? " · Limited print space" : ""}</small></span>
          </button>)}
          {!filtered.length && <div className="identity-scene-empty"><p>No scenes match “{query.trim()}”. Try another scene or surface name.</p><Button type="button" variant="outline" size="sm" onClick={() => setQuery("")}>Clear search</Button></div>}
        </div>
        <details className="identity-photographic-terms"><summary>Source and license details</summary><div><p><strong>{selected.sourceArchive}</strong><br />{selected.sourceLayer}</p><p>{selected.license} The original archive and license file are not included in exported kits.</p><small>{selected.licenseFile}</small></div></details>
      </div>
    </div>
  </section>
}
