import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react"
import { Maximize2, Minimize2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { IdentityReviewTarget } from "@/lib/brand-identity-preflight"
import { identitySvgDataUrl, type IdentityRecipe } from "@/lib/brand-identity-kit"
import { hasIdentityTextContent, identityCanvasElementBounds, identityCanvasElementTransform, identityCanvasReturnPosition, patchIdentityCanvasElement, resetIdentityCanvasElement, type IdentityCanvasElement, type IdentityCanvasPatch } from "@/lib/brand-identity-canvas"
import "@/styles/brand-identity-canvas.css"

interface CanvasDocument {
  id: string
  title: string
  svg: string
  width: number
  height: number
  elements: IdentityCanvasElement[]
}
export function useIdentityTextSession(onBusyChange: (active: boolean) => void) {
  const [editor, setEditor] = useState<HTMLTextAreaElement | null>(null)
  const register = useCallback((element: HTMLTextAreaElement | null) => {
    setEditor(element)
    onBusyChange(Boolean(element))
  }, [onBusyChange])
  const canSwitch = () => {
    editor?.focus()
    return !editor
  }
  return { active: Boolean(editor), register, canSwitch }
}

export type IdentityTextSession = ReturnType<typeof useIdentityTextSession>

interface Props {
  textSession: IdentityTextSession
  document: CanvasDocument
  recipe: IdentityRecipe
  disabled: boolean
  enlarged?: boolean
  surface?: boolean
  reviewTarget?: IdentityReviewTarget
  onRecipeChange: (recipe: IdentityRecipe, historyGroup?: string) => boolean | void
}
interface Gesture {
  id: string
  pointer: number
  x: number
  y: number
  mode: "move" | "scale"
  recipeKey: string
  original: IdentityCanvasPatch
  patch: IdentityCanvasPatch
  capture: SVGElement
}
const bound = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const rounded = (value: number) => Math.round(value * 100) / 100

/** Generated SVG stays an image. Only trusted template geometry is interactive. */
export function BrandIdentityCanvas({ document: canvas, recipe, disabled: locked, textSession, enlarged, surface, reviewTarget, onRecipeChange }: Props) {
  const [detail, setDetail] = useState(false)
  const [activeId, setSelectedId] = useState("")
  const [textEdit, setTextEdit] = useState<{ id: string; value: string; recipeKey: string }>()
  const [preview, setPreview] = useState<{ id: string; patch: IdentityCanvasPatch }>()
  const [feedback, setFeedback] = useState("")
  const [renderedWidth, setRenderedWidth] = useState(0)
  const layerSelect = useRef<HTMLSelectElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const disabled = locked || (textSession.active && !textEdit)
  const registerText = useCallback((element: HTMLTextAreaElement | null) => {
    textSession.register(element)
    element?.focus()
    element?.select()
  }, [textSession.register])
  const gesture = useRef<Gesture | undefined>(undefined)
  const recipeKey = JSON.stringify(recipe)
  const current = useRef({ recipe, recipeKey, disabled, canvasId: canvas.id })
  current.current = { recipe, recipeKey, disabled, canvasId: canvas.id }
  const requestedId = reviewTarget?.canvasId === canvas.id && !textEdit && !disabled ? reviewTarget.elementId : undefined
  const selectedId = requestedId ?? activeId
  const selected = canvas.elements.find(element => element.id === selectedId)
  const edits = recipe.canvasEdits?.[canvas.id] || {}
  const selectedPatch = selected ? edits[selected.id] || {} : {}
  const effectivePatch = selected && preview?.id === selected.id ? preview.patch : selectedPatch
  const bounds = selected && identityCanvasElementBounds(selected, effectivePatch)
  const zoomed = surface ? detail && !textEdit : enlarged
  const returnPosition = selected && !selected.hidden && !selected.background && identityCanvasReturnPosition(canvas, selected, selectedPatch)

  useEffect(() => { gesture.current = undefined; setPreview(undefined); setTextEdit(undefined) }, [recipeKey, disabled, canvas.id])
  useEffect(() => {
    const element = svg.current
    if (!element) return
    const observer = new ResizeObserver(entries => setRenderedWidth(entries[0]?.contentRect.width || 0))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (!requestedId || !layerSelect.current) return
    setSelectedId(requestedId)
    setDetail(false)
    layerSelect.current.focus({ preventScroll: true })
    layerSelect.current.scrollIntoView({ block: "center", inline: "nearest" })
  }, [requestedId])
  useLayoutEffect(() => {
    if (!zoomed || gesture.current) return
    const stage = svg.current?.closest(".identity-preview-stage")
    if (!stage) return
    const frame = stage.getBoundingClientRect()
    const box = svg.current?.querySelector(".identity-canvas-selection > rect")?.getBoundingClientRect()
    stage.scrollLeft = box ? stage.scrollLeft + box.left - frame.left + (box.width - stage.clientWidth) / 2 : (stage.scrollWidth - stage.clientWidth) / 2
    stage.scrollTop = box ? stage.scrollTop + box.top - frame.top + (box.height - stage.clientHeight) / 2 : (stage.scrollHeight - stage.clientHeight) / 2
  }, [zoomed, selectedId])
  const cancel = () => { gesture.current = undefined; setPreview(undefined); setTextEdit(undefined) }
  const publish = (next: IdentityRecipe, group = "") => {
    if (current.current.disabled) return false
    try {
      if (onRecipeChange(next, group) === false) { setFeedback("This edit was not applied. Your current draft was kept."); return false }
      setFeedback(""); return true
    } catch (failure) { setFeedback(failure instanceof Error ? failure.message : String(failure)); return false }
  }
  const patch = (element: IdentityCanvasElement, value: IdentityCanvasPatch, action?: string) => {
    if (disabled) return
    return publish(patchIdentityCanvasElement(recipe, canvas.id, element.id, value), action ? `identity canvas:${canvas.id}:${element.id}:${action}` : "")
  }
  const editText = (element: IdentityCanvasElement) => {
    if (disabled || element.kind !== "text" || element.hidden) return
    setSelectedId(element.id); setTextEdit({ id: element.id, value: element.text || "", recipeKey })
  }
  const commitText = () => {
    if (!textEdit || !selected || textEdit.id !== selected.id) return
    if (textEdit.recipeKey !== current.current.recipeKey || disabled) { cancel(); return }
    if (patch(selected, { text: textEdit.value })) setTextEdit(undefined)
  }
  const point = (event: PointerEvent<SVGElement>) => {
    const matrix = svg.current?.getScreenCTM()
    return matrix ? new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse()) : undefined
  }
  const begin = (event: PointerEvent<SVGElement>, element: IdentityCanvasElement, mode: Gesture["mode"]) => {
    if (disabled || textEdit || event.button !== 0) return
    if (element.hidden || element.background) { setSelectedId(element.id); return }
    const p = point(event)
    if (!p) return
    event.preventDefault(); event.stopPropagation(); setSelectedId(element.id)
    svg.current?.focus({ preventScroll: true }); event.currentTarget.setPointerCapture(event.pointerId)
    const original = edits[element.id] || {}
    gesture.current = { id: element.id, pointer: event.pointerId, x: p.x, y: p.y, mode, original, patch: original, recipeKey, capture: event.currentTarget }
  }
  const move = (event: PointerEvent<SVGSVGElement>) => {
    const active = gesture.current, p = point(event)
    if (!active || active.pointer !== event.pointerId || !p || disabled) return
    const element = canvas.elements.find(item => item.id === active.id)
    if (!element) return
    const dx = p.x - active.x, dy = p.y - active.y
    if (active.mode === "move") active.patch = { ...active.original, dx: rounded(bound((active.original.dx || 0) + dx, -10000, 10000)), dy: rounded(bound((active.original.dy || 0) + dy, -10000, 10000)) }
    else {
      const b = identityCanvasElementBounds(element, active.original), vx = b.width / 2, vy = b.height / 2
      active.patch = { ...active.original, scale: rounded(bound((active.original.scale ?? 1) * (1 + (vx * dx + vy * dy) / Math.max(1, vx * vx + vy * vy)), .1, 5)) }
    }
    setPreview({ id: element.id, patch: active.patch })
  }
  const end = (event: PointerEvent<SVGSVGElement>) => {
    const active = gesture.current
    if (!active || active.pointer !== event.pointerId) return
    gesture.current = undefined; setPreview(undefined)
    if (active.capture.hasPointerCapture(event.pointerId)) active.capture.releasePointerCapture(event.pointerId)
    if (active.recipeKey !== current.current.recipeKey || disabled) return
    if (JSON.stringify(active.patch) !== JSON.stringify(active.original)) publish(patchIdentityCanvasElement(recipe, canvas.id, active.id, active.patch))
  }
  const keyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (textEdit || (event.target as Element).closest("foreignObject")) return
    if (event.key === "Escape") { event.preventDefault(); cancel(); return }
    if (!selected || disabled) return
    if (event.key === "Enter") { event.preventDefault(); editText(selected); return }
    if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); patch(selected, { hidden: true }); return }
    const offset = event.shiftKey ? 10 : 1
    const delta: Record<string, [number, number]> = { ArrowLeft: [-offset, 0], ArrowRight: [offset, 0], ArrowUp: [0, -offset], ArrowDown: [0, offset] }
    if (delta[event.key] && !selected.background) {
      event.preventDefault()
      patch(selected, { dx: bound((selectedPatch.dx || 0) + delta[event.key][0], -10000, 10000), dy: bound((selectedPatch.dy || 0) + delta[event.key][1], -10000, 10000) }, "nudge")
    }
  }
  const previewSvg = useMemo(() => {
    const element = preview && canvas.elements.find(item => item.id === preview.id)
    if (!element || !preview) return canvas.svg
    return canvas.svg.replace(new RegExp(`<g data-identity-element="${element.id}"([^>]*)>`), (_match, attributes: string) => `<g data-identity-element="${element.id}"${attributes.replace(/ transform="[^"]*"/g, "")} transform="${identityCanvasElementTransform(element, preview.patch)}">`)
  }, [canvas, preview])
  const editorScale = Math.min((canvas.width - 32) / 600, (canvas.height - 32) / 240, 1 / ((renderedWidth || canvas.width) / canvas.width) * .8)
  const editorWidth = 600 * editorScale
  const editorHeight = 240 * editorScale
  const editorX = bound(bounds?.x || 16, 16, Math.max(16, canvas.width - editorWidth - 16))
  const editorY = bound(bounds?.y || 16, 16, Math.max(16, canvas.height - editorHeight - 16))
  const compactTextEditor = surface || canvas.height < 400 || (renderedWidth > 0 && renderedWidth < 500)
  const numberControl = (name: string, value: number, min: number, max: number, change: (value: number) => void) => <label><span>{name === "scale" ? "Scale %" : name}</span><input key={`${selectedId}:${name}:${value}`} aria-label={`Element ${name}`} type="number" defaultValue={value} min={min} max={max} step={1} disabled={disabled || Boolean(textEdit) || selected?.background} onBlur={event => { const next = event.target.valueAsNumber; if (Number.isFinite(next) && next >= min && next <= max && next !== value) change(next); else event.target.value = String(value) }} onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur() }} /></label>
  const textEditor = textEdit && <div className="identity-canvas-text-editor"><textarea ref={registerText} aria-label="Edit canvas text" value={textEdit.value} dir="auto" maxLength={2000} disabled={disabled} onChange={event => setTextEdit({ ...textEdit, value: event.target.value })} onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancel() } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) { event.preventDefault(); commitText() } }} /><div><button type="button" disabled={disabled} onClick={commitText}>Apply text</button><button type="button" onClick={cancel}>Cancel text</button></div></div>

  return <div className="identity-canvas-editor">
    <div className="identity-canvas-tools">
      <label className="identity-canvas-layers">Element<select ref={layerSelect} aria-label="Canvas element" value={selectedId} disabled={disabled || Boolean(textEdit)} onChange={event => { cancel(); setSelectedId(event.target.value) }}><option value="">Select on canvas…</option>{canvas.elements.map(element => <option key={element.id} value={element.id}>{element.label}{element.hidden ? " (hidden)" : ""}</option>)}</select></label>
      {selected && returnPosition && <Button type="button" variant="outline" size="md" disabled={disabled || Boolean(textEdit)} onClick={() => {
        if (patch(selected, returnPosition)) {
          setDetail(false)
          layerSelect.current?.focus({ preventScroll: true })
        }
      }}>Bring onto page</Button>}
      {surface && <Button type="button" variant="outline" size="md" disabled={disabled || Boolean(textEdit)} aria-label={zoomed ? "Fit surface" : "Enlarge surface"} onClick={() => setDetail(!detail)}>{zoomed ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}{zoomed ? "Fit" : "Enlarge"}</Button>}
      <span>{textEdit ? "Apply or cancel this text before continuing." : returnPosition ? "Off page · Bring back without changing text, color or scale." : "Click to select · Double-click text to edit"}</span>
    </div>
    <div className={`identity-preview-stage${zoomed ? " identity-preview-enlarged" : ""}`}>
      <div className={`identity-canvas${textEdit && compactTextEditor ? " identity-canvas-compact-edit" : ""}`} data-canvas-id={canvas.id}>
        <img src={identitySvgDataUrl(previewSvg)} width={canvas.width} height={canvas.height} alt={canvas.title} draggable={false} />
        <svg ref={svg} className="identity-canvas-overlay" viewBox={`0 0 ${canvas.width} ${canvas.height}`} width={canvas.width} height={canvas.height} tabIndex={0} role="group" aria-label={`Edit ${canvas.title} canvas`} onPointerMove={move} onPointerUp={end} onPointerCancel={() => { if (gesture.current) cancel() }} onLostPointerCapture={() => { if (gesture.current) cancel() }} onKeyDown={keyDown}>
          {canvas.elements.filter(element => !element.hidden).map(element => {
            const b = identityCanvasElementBounds(element, preview?.id === element.id ? preview.patch : edits[element.id])
            return <rect key={element.id} data-element-id={element.id} role="button" aria-label={`Select ${element.label}`} aria-pressed={selectedId === element.id} aria-disabled={disabled || Boolean(textEdit)} tabIndex={-1} className="identity-canvas-target" x={b.x} y={b.y} width={Math.max(8, b.width)} height={Math.max(8, b.height)} onClick={() => { if (!disabled && !textEdit) setSelectedId(element.id) }} onPointerDown={event => begin(event, element, "move")} onDoubleClick={() => { if (!textEdit) editText(element) }} />
          })}
          {selected && bounds && !returnPosition && !textEdit && <g className="identity-canvas-selection" aria-hidden="true"><rect x={bounds.x} y={bounds.y} width={bounds.width} height={bounds.height} />{!selected.hidden && !selected.background && <rect className="identity-canvas-resize" x={bound(bounds.x + bounds.width - 12, 0, canvas.width - 24)} y={bound(bounds.y + bounds.height - 12, 0, canvas.height - 24)} width={24} height={24} onPointerDown={event => begin(event, selected, "scale")} />}</g>}
          {textEdit && !compactTextEditor && <svg x={editorX} y={editorY} width={editorWidth} height={editorHeight} viewBox="0 0 600 240"><foreignObject width={600} height={240}>{textEditor}</foreignObject></svg>}
        </svg>
        {compactTextEditor && textEditor}
      </div>
    </div>
    {selected && <>
      <div className="identity-canvas-tools"><Button type="button" size="sm" variant="outline" disabled={disabled || selected.kind !== "text" || selected.hidden || Boolean(textEdit)} onClick={() => editText(selected)}>Edit selected text</Button><Button type="button" size="sm" variant="ghost" disabled={disabled || Boolean(textEdit)} onClick={() => patch(selected, { hidden: !selected.hidden })}>{selected.hidden ? "Show selected element" : "Hide selected element"}</Button><Button type="button" size="sm" variant="ghost" disabled={disabled || Boolean(textEdit) || !edits[selected.id]} onClick={() => publish(resetIdentityCanvasElement(recipe, canvas.id, selected.id))}>Reset selected element</Button></div>
      <div className="identity-canvas-properties" aria-label="Selected element properties">
        <strong>{selected.photoFit ? "Mockup photo" : selected.kind === "image" ? "Original image" : selected.kind === "artwork" ? "Artwork" : selected.kind === "shape" ? "Shape" : "Text"}</strong>
        {numberControl("X", rounded(selectedPatch.dx || 0), -10000, 10000, dx => patch(selected, { dx }, "position"))}
        {numberControl("Y", rounded(selectedPatch.dy || 0), -10000, 10000, dy => patch(selected, { dy }, "position"))}
        {numberControl("scale", Math.round((selectedPatch.scale ?? 1) * 100), 10, 500, value => patch(selected, { scale: value / 100 }, "scale"))}
        {selected.photoFit && <label className="identity-photo-framing">
          <span>Framing</span>
          <select aria-label="Photo framing" value={selected.photoFit} disabled={disabled || Boolean(textEdit)} onChange={event => patch(selected, { photoFit: event.target.value === "fit" ? "fit" : "fill" })}>
            <option value="fill">Fill frame</option>
            <option value="fit">Fit entire image</option>
          </select>
        </label>}
        {selected.fill && selected.kind !== "image" && <label><span>Color</span><input type="color" aria-label="Element color" value={selected.fill} disabled={disabled || Boolean(textEdit)} onChange={event => patch(selected, { fill: event.target.value }, "color")} /></label>}
        {selected.kind === "text" && hasIdentityTextContent(selected.text) && <span aria-label="Selected text fitting">{selected.textFit ? <>Fitted size {selected.textFit.fontSize} · Template {selected.fontSize === undefined ? "unmeasured" : rounded(selected.fontSize)} · Scale {rounded((effectivePatch.scale ?? 1) * 100)}%. Text size after scale {rounded(selected.textFit.fontSize * (effectivePatch.scale ?? 1))} canvas units.{selected.textFit.fontSize < (selected.fontSize ?? 0) * .5 ? " Reduced below half the template size; review this text." : ""}{!selected.textFit.fitsHeight ? " Text still exceeds its modeled height budget." : ""}</> : "Fitted text size is unmeasured."}</span>}
        <span>{selected.hidden ? "Hidden · choose Show to restore" : selected.background ? "Template background · color and visibility" : "Drag to move · corner to resize · arrow keys to nudge"}</span>
      </div>
    </>}
    <div className="identity-canvas-footer"><span>Edits affect this template. System controls update the whole kit. Undo is in the board toolbar.</span>{Object.keys(edits).length > 0 && <Button type="button" variant="ghost" size="sm" disabled={disabled || Boolean(textEdit)} onClick={() => publish(resetIdentityCanvasElement(recipe, canvas.id))}>Reset page edits</Button>}</div>
    {feedback && <p role="alert" className="project-error">{feedback}</p>}
  </div>
}
