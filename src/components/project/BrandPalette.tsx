import { useId, useRef, useState } from "react"
import { Palette, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ColorChip, ColorPicker } from "@/components/ui/color-picker"
import { paletteColors, parseColor, updatePalette, type PaletteColor } from "@/lib/color-picker"

export function BrandPalette({ value, onChange, disabled = false }: { value: string; onChange: (value: string) => void; disabled?: boolean }) {
  const id = useId()
  const colors = paletteColors(value)
  const [open, setOpen] = useState(false)
  const [color, setColor] = useState("#000000")
  const [target, setTarget] = useState<PaletteColor>()
  const [captured, setCaptured] = useState(value)
  const [error, setError] = useState("")
  const [valid, setValid] = useState(true)
  const opener = useRef<HTMLButtonElement | null>(null)
  const start = (item?: PaletteColor, button?: HTMLButtonElement) => {
    if (disabled) return
    if (button) opener.current = button
    setTarget(item); setCaptured(value); setColor(item?.value || "#000000"); setError(""); setOpen(true)
  }
  const apply = () => {
    if (disabled) return
    try {
      if (captured !== value) throw new Error("The palette changed. Reopen the picker to edit the latest colors.")
      onChange(updatePalette(value, color, target))
      setOpen(false)
    } catch (failure) { setError(String(failure instanceof Error ? failure.message : failure)) }
  }
  return <div className="brand-palette">
    <label htmlFor={id}>Brand colors<Input id={id} maxLength={500} value={value} disabled={disabled} onChange={event => onChange(event.target.value)} placeholder="Names, hex values and their roles…" /></label>
    <Popover open={open && !disabled} onOpenChange={setOpen}>
      <div className="brand-palette-colors">
        {colors.map(item => <PopoverTrigger asChild key={item.start}><Button type="button" variant="outline" size="sm" disabled={disabled} aria-label={"Edit brand color " + item.raw} onClick={event => start(item, event.currentTarget)}><ColorChip value={item.value} /><code>{item.raw}</code></Button></PopoverTrigger>)}
        <PopoverTrigger asChild><Button type="button" variant="outline" size="sm" disabled={disabled} onClick={event => start(undefined, event.currentTarget)}><Plus data-icon="inline-start" />Add color</Button></PopoverTrigger>
      </div>
      <PopoverContent align="start" side="bottom" collisionPadding={16} aria-label={target ? "Edit brand color" : "Add brand color"} className="color-picker-popover" onCloseAutoFocus={event => { if (opener.current?.isConnected) { event.preventDefault(); opener.current.focus() } }}>
        <ColorPicker value={color} onValueChange={setColor} onValidityChange={setValid} recentColors={colors.map(item => item.value)} recentLabel="This brand" disabled={disabled} />
        <div className="brand-palette-actions"><Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>Cancel</Button><Button type="button" size="sm" disabled={disabled || !valid || !parseColor(color) || captured !== value} onClick={apply}><Palette data-icon="inline-start" />{target ? "Replace color" : "Add to palette"}</Button></div>
        {(error || captured !== value) && <p role="alert" className="color-picker-error">{error || "The palette changed. Close and reopen the picker."}</p>}
      </PopoverContent>
    </Popover>
  </div>
}
