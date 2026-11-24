import { useEffect, useId, useRef, useState } from "react"
import { Plus, Trash2 } from "lucide-react"
import { z } from "zod"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Field, FieldLabel } from "@/components/ui/field"
import { extensionCommandsSchema, parseExtensionCommands, type ExtensionPackage } from "@/lib/extensions"
import "@/styles/desktop-apps.css"

type Commands = ExtensionPackage["commands"]
interface CommandRow { id: number; name: string; tool: string; args: string }
interface CommandDraft { text: string; rows: CommandRow[]; error: string; fieldErrors: Record<string, string>; mode: "fields" | "json"; fieldsAvailable: boolean }
const drafts = new WeakMap<Commands, CommandDraft>()

export function pluginCommandDraftError(commands: Commands): string {
  return drafts.get(commands)?.error || ""
}

function fieldErrors(rows: CommandRow[]): Record<string, string> {
  const errors: Record<string, string> = {}
  for (const row of rows) {
    let args: unknown = {}
    try { args = JSON.parse(row.args) }
    catch { errors[`${row.id}-args`] = "Arguments must be a JSON object." }
    const result = extensionCommandsSchema.safeParse([{ name: row.name, tool: row.tool, args }])
    if (!result.success) for (const issue of result.error.issues) {
      const field = issue.path[1]
      if (field === "name" || field === "tool" || field === "args") errors[`${row.id}-${field}`] = issue.message
    }
  }
  return errors
}

function explainError(failure: unknown): string {
  if (failure instanceof z.ZodError) return failure.issues.slice(0, 4).map(issue => {
    const [index, ...field] = issue.path
    return `${typeof index === "number" ? `Command ${index + 1}` : "Commands"}${field.length ? ` · ${field.join(".")}` : ""}: ${issue.message}`
  }).join(" ")
  return failure instanceof Error ? failure.message : String(failure)
}

function initialDraft(commands: Commands): CommandDraft {
  return drafts.get(commands) ?? {
    text: JSON.stringify(commands, null, 2),
    rows: commands.map((command, id) => ({ id, name: command.name, tool: command.tool, args: JSON.stringify(command.args, null, 2) })),
    error: "", fieldErrors: {}, mode: "fields", fieldsAvailable: true,
  }
}

function rowText(rows: CommandRow[]): string {
  return `[${rows.map(row => `{"name":${JSON.stringify(row.name)},"tool":${JSON.stringify(row.tool)},"args":${row.args}}`).join(",")}]`
}

export function PluginCommandsEditor({ commands, onChange, onError }: {
  commands: ExtensionPackage["commands"]
  onChange: (commands: ExtensionPackage["commands"]) => void
  onError: (error: string) => void
}) {
  const [draft, setDraft] = useState(() => initialDraft(commands))
  const nextRow = useRef(Math.max(0, ...draft.rows.map(row => row.id + 1)))
  const previousCommands = useRef(commands)
  const emittedCommands = useRef<Commands | null>(null)
  const id = useId()
  useEffect(() => {
    if (previousCommands.current !== commands && emittedCommands.current !== commands) {
      const next = initialDraft(commands)
      nextRow.current = Math.max(nextRow.current, ...next.rows.map(row => row.id + 1))
      setDraft(next)
    }
    previousCommands.current = commands
  }, [commands])
  useEffect(() => { onError(draft.error) }, [draft.error, onError])

  const publish = (next: CommandDraft) => {
    let parsed: Commands | null = null
    try { parsed = parseExtensionCommands(next.text); next = { ...next, error: "", fieldErrors: {} } }
    catch (failure) { next = { ...next, error: explainError(failure), fieldErrors: fieldErrors(next.rows) } }
    drafts.set(commands, next); setDraft(next); onError(next.error)
    if (parsed) { emittedCommands.current = parsed; drafts.set(parsed, next); onChange(parsed) }
  }
  const changeRows = (rows: CommandRow[]) => publish({ ...draft, rows, text: rowText(rows), fieldsAvailable: true })
  const changeJSON = (text: string) => {
    let rows = draft.rows; let fieldsAvailable = false
    try {
      rows = parseExtensionCommands(text).map(command => ({ id: nextRow.current++, name: command.name, tool: command.tool, args: JSON.stringify(command.args, null, 2) }))
      fieldsAvailable = true
    } catch { /* Keep the last field draft while invalid JSON is repaired. */ }
    publish({ ...draft, text, rows, fieldsAvailable })
  }
  const setMode = (mode: CommandDraft["mode"]) => {
    const next = { ...draft, mode }; drafts.set(commands, next); setDraft(next)
  }
  const formatJSON = () => {
    try { changeJSON(JSON.stringify(parseExtensionCommands(draft.text), null, 2)) }
    catch (failure) { publish({ ...draft, error: explainError(failure) }) }
  }
  const invalid = (row: CommandRow, field: string) => Boolean(draft.fieldErrors[`${row.id}-${field}`])
  const description = (row: CommandRow, field: string) => `${id}-help${invalid(row, field) ? ` ${id}-error` : ""}`

  return <section className="plugin-command-editor" aria-label="Plugin commands">
    <div className="plugin-command-heading"><div><h3>Reviewed commands</h3><p className="market-footnote">Give each action a clear name, choose its FRIDAY tool and supply the exact arguments.</p></div><span className="instrument-label">{draft.error ? "Draft" : `${draft.rows.length} / 24`}</span></div>
    <div className="plugin-command-toolbar"><div role="group" aria-label="Command editor view"><Button size="sm" variant={draft.mode === "fields" ? "secondary" : "ghost"} aria-pressed={draft.mode === "fields"} disabled={!draft.fieldsAvailable} onClick={() => setMode("fields")}>Command fields</Button><Button size="sm" variant={draft.mode === "json" ? "secondary" : "ghost"} aria-pressed={draft.mode === "json"} onClick={() => setMode("json")}>JSON</Button></div>{draft.mode === "json" && <Button size="sm" variant="ghost" disabled={Boolean(draft.error)} onClick={formatJSON}>Format JSON</Button>}</div>
    {draft.mode === "fields" ? <>
      {!draft.rows.length && <p className="plugin-command-empty">Add a command to create a named action. Instruction-only plugins can leave this empty.</p>}
      <div className="plugin-command-rows">{draft.rows.map((row, index) => <article key={row.id} className="plugin-command-row">
        <div className="plugin-command-row-heading"><h4>Command {index + 1}</h4><Button size="icon-sm" variant="ghost" aria-label={`Remove command ${index + 1}`} onClick={() => changeRows(draft.rows.filter(candidate => candidate.id !== row.id))}><Trash2 size={14}/></Button></div>
        <div className="plugin-command-fields"><Field data-invalid={invalid(row, "name")}><FieldLabel htmlFor={`${id}-name-${row.id}`}>Command {index + 1} name</FieldLabel><Input id={`${id}-name-${row.id}`} value={row.name} placeholder="A clear action name" autoComplete="off" maxLength={160} aria-invalid={invalid(row, "name")} aria-describedby={description(row, "name")} onChange={event => changeRows(draft.rows.map(candidate => candidate.id === row.id ? { ...candidate, name: event.target.value } : candidate))}/></Field><Field data-invalid={invalid(row, "tool")}><FieldLabel htmlFor={`${id}-tool-${row.id}`}>Command {index + 1} tool</FieldLabel><Input id={`${id}-tool-${row.id}`} value={row.tool} placeholder="e.g. app.list" autoComplete="off" spellCheck={false} aria-invalid={invalid(row, "tool")} aria-describedby={description(row, "tool")} onChange={event => changeRows(draft.rows.map(candidate => candidate.id === row.id ? { ...candidate, tool: event.target.value } : candidate))}/></Field></div>
        <Field data-invalid={invalid(row, "args")}><FieldLabel htmlFor={`${id}-args-${row.id}`}>Command {index + 1} arguments</FieldLabel><Textarea id={`${id}-args-${row.id}`} rows={3} className="plugin-command-code" value={row.args} autoComplete="off" spellCheck={false} aria-invalid={invalid(row, "args")} aria-describedby={description(row, "args")} onChange={event => changeRows(draft.rows.map(candidate => candidate.id === row.id ? { ...candidate, args: event.target.value } : candidate))}/></Field>
      </article>)}</div>
      <Button size="sm" variant="outline" disabled={draft.rows.length >= 24} onClick={() => changeRows([...draft.rows, { id: nextRow.current++, name: "", tool: "", args: "{}" }])}><Plus size={14}/>Add command</Button>
    </> : <Field data-invalid={Boolean(draft.error)}><FieldLabel htmlFor={`${id}-json`}>Reviewed commands</FieldLabel><Textarea id={`${id}-json`} rows={10} className="plugin-command-code" value={draft.text} aria-invalid={Boolean(draft.error)} aria-describedby={`${id}-help${draft.error ? ` ${id}-error` : ""}`} autoComplete="off" spellCheck={false} onChange={event => changeJSON(event.target.value)}/>{!draft.fieldsAvailable && <p className="market-footnote">Fix the JSON to return to command fields. Your text remains here while you switch between Edit and Preview.</p>}</Field>}
    <p id={`${id}-help`} className="market-footnote">Windows validates exact tool names and schemas on save. Installed plugins stay disabled until enabled; running a command follows its normal review tier.</p>
    {draft.error && <p id={`${id}-error`} role="alert" className="wb-error">{draft.error}</p>}
  </section>
}
