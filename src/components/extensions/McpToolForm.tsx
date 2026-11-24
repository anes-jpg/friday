import { useState } from "react"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { mcpFormFields, updateMcpArgument } from "@/lib/mcp-tool-form"

export function McpToolForm({ schema, value, onChange }: { schema: Record<string, unknown>; value: string; onChange: (value: string) => void }) {
  const [raw, setRaw] = useState(false)
  const [error, setError] = useState("")
  const fields = mcpFormFields(schema)
  let object: Record<string, unknown> | null = null
  try { const parsed: unknown = JSON.parse(value); if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) object = parsed as Record<string, unknown> } catch { /* Keep malformed input editable in JSON. */ }
  const change = (field: NonNullable<typeof fields>[number], next: string) => { try { onChange(updateMcpArgument(value, field, next)); setError("") } catch (e) { setError(String(e)) } }
  return <div className="mcp-argument-editor">
    {fields && <div className="mcp-editor-mode"><span>Fields from this tool’s input schema</span><button type="button" onClick={() => {setRaw(current => !current); setError("")}}>{raw ? "Use form" : "Edit JSON"}</button></div>}
    {!fields && <p className="mcp-schema-note">This tool uses a complex schema. Edit its exact arguments as JSON; the server validates them after review.</p>}
    {fields && !raw && object ? <div className="mcp-schema-fields">{fields.map(field => {
      const current = object?.[field.name]
      const text = current === undefined ? "" : String(current)
      return <label key={field.name}><span>{field.label}{field.required && <small>Required</small>}</span>
        {field.choices ? <select value={text} aria-label={field.label} onChange={event => change(field, event.target.value)}><option value="">Choose a value</option>{field.choices.map(choice => <option value={String(choice)} key={`${typeof choice}:${String(choice)}`}>{String(choice)}</option>)}</select>
        : field.type === "boolean" ? <select value={text} aria-label={field.label} onChange={event => change(field, event.target.value)}><option value="">{field.required ? "Choose a value" : "Not supplied"}</option><option value="true">True</option><option value="false">False</option></select>
        : field.type === "string" ? <Textarea rows={field.description.length > 80 || text.includes("\n") || text.length > 100 ? 4 : 2} aria-label={field.label} value={text} maxLength={field.maxLength} onChange={event => change(field, event.target.value)} />
        : <Input type="number" step={field.type === "integer" ? 1 : "any"} aria-label={field.label} value={text} min={field.minimum} max={field.maximum} onChange={event => change(field, event.target.value)} />}
        {field.description && <small>{field.description}</small>}
      </label>
    })}</div> : <label>Tool arguments · JSON object<Textarea aria-label="Tool arguments · JSON object" rows={7} value={value} onChange={event => onChange(event.target.value)} spellCheck={false}/></label>}
    {error && <p role="alert" className="wb-error">{error}</p>}
  </div>
}
