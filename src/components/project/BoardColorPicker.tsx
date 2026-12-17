import { useEffect, useId, useRef, useState, type PointerEvent } from "react"
import { ChevronsUpDown, Pipette } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ColorChip } from "@/components/ui/color-picker"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { hexToPicker, pickerToHex, tailwindPalette, type PickerHSV } from "@/lib/color-picker"
import "@/styles/board-color-picker.css"

// ReUI's area / hue / fields / swatches pattern, with a draft scoped to one board.
// Only an accepted Apply is a board edit. The board format has no alpha channel.
const opaque = /^#[0-9a-f]{6}$/i
const favorites = tailwindPalette.slice(0, 16).map(family => family.shades[500])
const limit = (amount: number) => Math.min(100, Math.max(0, amount))
const recentKey = (projectId: string) => "friday.brand-studio.recent-colors:" + projectId
function readRecent(projectId: string): string[] {
  try {
    const values: unknown = JSON.parse(localStorage.getItem(recentKey(projectId)) || "[]")
    if (Array.isArray(values)) return values.filter((entry): entry is string => typeof entry === "string" && opaque.test(entry)).slice(0, 16).map(entry => entry.toLowerCase())
  } catch { /* Storage is optional. */ }
  return []
}

type ScreenSampler = new () => { open(options: { signal: AbortSignal }): Promise<{ sRGBHex: string }> }
type Props = { projectId: string; label?: string; value: string; disabled: boolean; onApply: (color: string) => boolean }

export function BoardColorPicker({ projectId, label = "Board base color", value, disabled, onApply }: Props) {
  const [open, setOpen] = useState(false)
  const [recent, setRecent] = useState(() => readRecent(projectId))
  useEffect(() => {
    if (disabled) setOpen(false)
  }, [disabled])
  const current = opaque.test(value) ? [value.toLowerCase()] : []
  const swatches = [...new Set([...current, ...recent])].slice(0, 16)
  const apply = (next: string) => {
    if (disabled || !onApply(next)) return false
    const colors = [...new Set([next, ...swatches])].slice(0, 16)
    setRecent(colors)
    try { localStorage.setItem(recentKey(projectId), JSON.stringify(colors)) } catch { /* Retain in this session. */ }
    setOpen(false)
    return true
  }
  return <Popover open={open && !disabled} onOpenChange={next => {
    if (next) setRecent(readRecent(projectId))
    setOpen(next)
  }}>
    <PopoverTrigger asChild>
      <button type="button" className="board-color-trigger" aria-label={"Choose " + label.toLowerCase()} title={current.length ? label + " · " + value : label} disabled={disabled}>
        {current.length ? <ColorChip value={value} /> : <Pipette aria-hidden="true" size={16} />}
      </button>
    </PopoverTrigger>
    <PopoverContent className="board-color-picker" aria-label={label} side="left" align="center" sticky="always" sideOffset={8} collisionPadding={12}
      onKeyDown={event => event.stopPropagation()}>
      <ColorDraft key={value} value={value} recent={swatches} onApply={apply} onCancel={() => setOpen(false)} />
    </PopoverContent>
  </Popover>
}

function ColorDraft({ value, recent, onApply, onCancel }: Pick<Props, "value" | "onApply"> & { recent: string[]; onCancel: () => void }) {
  const id = useId()
  const [color, setColor] = useState(() => hexToPicker(opaque.test(value) ? value : "#000000"))
  const [hex, setHex] = useState(value)
  const [incomplete, setIncomplete] = useState<Partial<Record<"saturation" | "brightness", string>>>({})
  const [error, setError] = useState("")
  const [collection, setCollection] = useState(recent.length > 1 ? "recent" : "spectrum")
  const activeSample = useRef<AbortController | null>(null)
  const cursor = useRef<SVGSVGElement>(null)
  const EyeDropper = typeof window === "undefined" ? undefined : (window as Window & { EyeDropper?: ScreenSampler }).EyeDropper
  useEffect(() => () => activeSample.current?.abort(), [])
  const invalidHex = !opaque.test(hex)
  const invalid = invalidHex || incomplete.saturation !== undefined || incomplete.brightness !== undefined
  const selected = pickerToHex(color)
  const edit = (next: PickerHSV, pending: typeof incomplete = {}) => {
    setIncomplete(pending)
    setColor(next)
    setHex(pickerToHex(next))
    setError("")
  }
  const typeHex = (next: string) => {
    setError("")
    setIncomplete({})
    setHex(next)
    if (opaque.test(next)) setColor(hexToPicker(next, color.hue))
  }
  const apply = () => {
    if (!invalid && !onApply(selected)) setError("Couldn’t apply this color. Check the current draft and try again.")
  }
  const sample = async () => {
    if (!EyeDropper || activeSample.current) return
    const controller = new AbortController()
    activeSample.current = controller
    try {
      const result = await new EyeDropper().open({ signal: controller.signal })
      if (!controller.signal.aborted) typeHex(result.sRGBHex.toLowerCase())
    } catch (failure) {
      if (!controller.signal.aborted && !(failure instanceof DOMException && failure.name === "AbortError")) setError("Screen sampling is unavailable. Choose a color in the panel.")
    } finally { activeSample.current = null }
  }
  const point = (event: PointerEvent<SVGSVGElement>) => {
    const rect = cursor.current?.getBoundingClientRect()
    if (!rect?.width || !rect.height) return
    edit({ ...color, saturation: limit(100 * (event.clientX - rect.left) / rect.width), brightness: limit(100 * (rect.bottom - event.clientY) / rect.height) })
  }
  return <>
    <div className="board-color-area">
      <svg width="100%" height="100%" aria-hidden="true" onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        point(event)
      }} onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) point(event) }}>
        <defs>
          <linearGradient id={id + "-sat"}><stop stopColor="white" /><stop offset="1" stopColor={pickerToHex({ ...color, saturation: 100, brightness: 100 })} /></linearGradient>
          <linearGradient id={id + "-value"} x2="0" y2="1"><stop stopColor="black" stopOpacity="0" /><stop offset="1" stopColor="black" /></linearGradient>
        </defs>
        <rect width="100%" height="100%" fill={"url(#" + id + "-sat)"} />
        <rect width="100%" height="100%" fill={"url(#" + id + "-value)"} />
      </svg>
      <svg ref={cursor} className="board-color-cursor" aria-hidden="true">
        <circle cx={color.saturation + "%"} cy={100 - color.brightness + "%"} r="7" stroke="white" strokeWidth="3" fill={selected} />
      </svg>
    </div>
    <div className="board-color-sliders">
      {EyeDropper && <Button type="button" size="icon" variant="ghost" aria-label="Sample screen color" title="Sample screen color" onClick={() => void sample()}><Pipette /></Button>}
      <div className="board-color-tracks">
        <input type="range" aria-label="Hue" aria-valuetext={Math.round(color.hue) + " degrees"} min="0" max="360" value={Math.round(color.hue)} onChange={event => edit({ ...color, hue: event.target.valueAsNumber })} />
        <div className="board-color-brightness">
          <svg aria-hidden="true" width="100%" height="100%">
            <defs><linearGradient id={id + "-light"}><stop stopColor="black" /><stop offset="1" stopColor={pickerToHex({ ...color, brightness: 100 })} /></linearGradient></defs>
            <rect width="100%" height="100%" fill={"url(#" + id + "-light)"} />
          </svg>
          <input type="range" aria-label="Brightness" aria-valuetext={Math.round(color.brightness) + "%"} min="0" max="100" value={Math.round(color.brightness)} onChange={event => edit({ ...color, brightness: event.target.valueAsNumber })} />
        </div>
      </div>
    </div>
    <div className="board-color-fields">
      <label><ColorChip value={selected} /><input aria-label="Hex color" value={hex} spellCheck={false} autoComplete="off" aria-invalid={invalidHex} aria-describedby={invalidHex ? id + "-error" : undefined}
        onChange={event => typeHex(event.target.value)} onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); apply() } }} /></label>
      {(["saturation", "brightness"] as const).map(channel => {
        const label = channel === "saturation" ? "Saturation" : "Brightness"
        const invalidPercent = incomplete[channel] !== undefined
        return <label key={channel} title={label + " (%)"}>{label[0]}<input aria-label={label + " percent"} type="number" min="0" max="100" required
          aria-invalid={invalidPercent} aria-describedby={invalidPercent ? id + "-error" : undefined} value={incomplete[channel] ?? Math.round(color[channel])}
          onChange={event => {
            const field = event.currentTarget
            if (!field.validity.valid) {
              setIncomplete({ ...incomplete, [channel]: field.value })
              return
            }
            edit({ ...color, [channel]: field.valueAsNumber }, { ...incomplete, [channel]: undefined })
          }} />%</label>
      })}
    </div>
    {(invalid || error) && <p role="alert" id={id + "-error"}>{invalidHex ? "Enter six hex digits after #, such as #46798c." : invalid ? "Enter a whole percentage from 0 to 100." : error}</p>}
    <label className="board-color-collection">
      <select aria-label="Swatch collection" value={collection} onChange={event => setCollection(event.target.value)}>
        <option value="recent">Recent project colors</option><option value="spectrum">Spectrum</option>
      </select><ChevronsUpDown size={16} aria-hidden="true" />
    </label>
    <div className="board-color-swatches">
      {(collection === "recent" ? recent : favorites).map(swatch => <button key={swatch} type="button" title={swatch} aria-label={"Choose " + swatch} aria-pressed={!invalid && selected === swatch} onClick={() => typeHex(swatch)}><ColorChip value={swatch} /></button>)}
    </div>
    <div className="board-color-actions">
      <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
      <Button type="button" variant="primary" disabled={invalid} onClick={apply}>Apply</Button>
    </div>
  </>
}
