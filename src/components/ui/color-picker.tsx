// Adapted from syeddhasnainn/Color Picker (21st.dev), using FRIDAY's installed primitives.
// Solid-color mode for client brand palettes; no shell theme or gradient configuration.
import { useEffect, useId, useState, type ComponentProps } from "react"
import { Search, Palette } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "./button"
import { Input } from "./input"
import { Popover, PopoverContent, PopoverTrigger } from "./popover"
import { SHADES, tailwindPalette, baseColors, paletteName, parseColor, withAlpha } from "@/lib/color-picker"
import "@/styles/color-picker.css"

export interface ColorPickerProps extends Omit<ComponentProps<"div">, "defaultValue" | "onChange"> {
  value?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
  onValueCommit?: (value: string) => void
  onValidityChange?: (valid: boolean) => void
  recentColors?: string[]
  recentLabel?: string
  disabled?: boolean
}
export interface ColorPickerPopoverProps extends ColorPickerProps {
  label?: string
  align?: "start" | "center" | "end"
  side?: "top" | "bottom" | "left" | "right"
}
export function ColorChip({ value, className }: { value: string; className?: string }) {
  const color = parseColor(value)
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={cn("color-picker-chip", className)}>
    <rect width="24" height="24" rx="4" fill={color?.hex || "none"} fillOpacity={color?.alpha || 0} />
  </svg>
}
function Swatch({ name, hex, selected, disabled, onPick }: { name: string; hex: string; selected: boolean; disabled: boolean; onPick: (value: string) => void }) {
  return <button type="button" className="color-picker-swatch" aria-label={name} aria-pressed={selected} title={name + " · " + hex} disabled={disabled} onClick={() => onPick(hex)}>
    <ColorChip value={hex} />
    {selected && <span className="color-picker-selected" aria-hidden="true" />}
  </button>
}
export function ColorPicker({ value: controlled, defaultValue = "", onValueChange, onValueCommit, onValidityChange, recentColors = [], recentLabel = "Recent", disabled = false, className, ...props }: ColorPickerProps) {
  const [internal, setInternal] = useState(defaultValue)
  const value = controlled ?? internal
  const parsed = parseColor(value)
  const [hex, setHex] = useState(parsed?.hex || "")
  const [opacity, setOpacity] = useState(String(Math.round((parsed?.alpha ?? 1) * 100)))
  const [query, setQuery] = useState("")
  const [error, setError] = useState("")
  const id = useId()
  const opacityNumber = opacity.trim() === "" ? NaN : Number(opacity)
  const valid = Boolean(parseColor(hex)) && Number.isFinite(opacityNumber) && opacityNumber >= 0 && opacityNumber <= 100 && !error
  useEffect(() => { onValidityChange?.(valid) }, [valid, onValidityChange])
  useEffect(() => {
    const color = parseColor(value)
    setHex(color?.hex || "")
    setOpacity(String(Math.round((color?.alpha ?? 1) * 100)))
    setError("")
  }, [value])
  const pick = (next: string) => {
    if (disabled) return
    if (controlled === undefined) setInternal(next)
    setError("")
    onValueChange?.(next)
    onValueCommit?.(next)
  }
  const pickHex = (next: string) => pick(withAlpha(next, parsed?.alpha ?? 1))
  const commitHex = () => {
    const color = parseColor(hex)
    if (!color) { setError("Use a hex color, rgb value or palette name such as blue-500."); return }
    const hasAlpha = /^#(?:[0-9a-f]{4}|[0-9a-f]{8})$/i.test(hex.trim()) || /^rgba\(/i.test(hex.trim())
    pick(withAlpha(color.hex, hasAlpha ? color.alpha : parsed?.alpha ?? 1))
  }
  const commitOpacity = () => {
    const amount = opacity.trim() === "" ? NaN : Number(opacity)
    if (!parsed || !Number.isFinite(amount) || amount < 0 || amount > 100) { setError("Opacity must be between 0 and 100."); return }
    pick(withAlpha(parsed.hex, amount / 100))
  }
  const recent = [...new Set(recentColors.map(item => { const c = parseColor(item); return c ? withAlpha(c.hex, c.alpha) : null }).filter((item): item is string => item !== null))]
  const families = tailwindPalette.filter(item => item.name.includes(query.trim().toLowerCase()))
  return <div {...props} data-slot="color-picker" className={cn("color-picker", className)}>
    <header className="color-picker-heading"><span>Color palette</span><small>Client brand colors</small></header>
    <div className="color-picker-values">
      <ColorChip value={value} />
      <label htmlFor={id + "-hex"}>Hex<Input id={id + "-hex"} value={hex} disabled={disabled} maxLength={80} spellCheck={false} aria-invalid={Boolean(error)} aria-describedby={error ? id + "-error" : undefined} onChange={event => setHex(event.target.value)} onBlur={commitHex} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); commitHex() } }} placeholder="#2b7fff…" /></label>
      <label htmlFor={id + "-opacity"}>Opacity %<Input id={id + "-opacity"} value={opacity} disabled={disabled || !parsed} type="number" min={0} max={100} onChange={event => setOpacity(event.target.value)} onBlur={commitOpacity} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); commitOpacity() } }} /></label>
    </div>
    {error && <p role="alert" id={id + "-error"} className="color-picker-error">{error}</p>}
    <div className="color-picker-search">
      {baseColors.map(item => <Swatch key={item.name} {...{ name: item.name, hex: item.hex, disabled, onPick: pickHex }} selected={parsed?.hex === item.hex} />)}
      <label htmlFor={id + "-search"}><Search aria-hidden="true" /><Input id={id + "-search"} aria-label="Search color families" value={query} disabled={disabled} onChange={event => setQuery(event.target.value)} placeholder="Search colors…" /></label>
    </div>
    <div className="color-picker-grid" aria-label="Color families">
      {families.map(family => <div className="color-picker-family" key={family.name}><span>{family.name}</span><div>{SHADES.map(shade => <Swatch key={shade} name={family.name + "-" + shade} hex={family.shades[shade]} selected={parsed?.hex === family.shades[shade]} disabled={disabled} onPick={pickHex} />)}</div></div>)}
      {!families.length && <p className="color-picker-empty" role="status">No colors match “{query}”.</p>}
    </div>
    {recent.length > 0 && <div className="color-picker-recent"><span>{recentLabel}</span><div>{recent.map(hex => <Swatch key={hex} name={hex} {...{ hex, disabled, onPick: pick }} selected={value.toLowerCase() === hex} />)}</div></div>}
    <footer className="color-picker-readout"><span>{paletteName(parsed?.hex) || (parsed ? "Custom" : "Choose a color")}</span><code>{parsed ? withAlpha(parsed.hex, parsed.alpha) : "—"}</code></footer>
  </div>
}
export function ColorPickerPopover({ label = "Color", align = "start", side = "bottom", disabled = false, ...props }: ColorPickerPopoverProps) {
  const [internal, setInternal] = useState(props.defaultValue || "")
  const value = props.value ?? internal
  return <Popover><PopoverTrigger asChild><Button type="button" variant="outline" disabled={disabled}><ColorChip value={value} /><Palette data-icon="inline-start" />{label}</Button></PopoverTrigger><PopoverContent aria-label={label + " palette"} align={align} side={side} collisionPadding={16} className="color-picker-popover"><ColorPicker {...props} value={value} disabled={disabled} onValueChange={next => { if (props.value === undefined) setInternal(next); props.onValueChange?.(next) }} /></PopoverContent></Popover>
}
export default ColorPicker
