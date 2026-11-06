import { useEffect, useRef, useState } from "react"
import { Download, Puzzle, RefreshCw, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription } from "@/components/ui/empty"
import { useExtensions, parseExtension, parseCatalog, extensionSchema, type ExtensionPackage } from "@/lib/extensions"
import { extensionCatalog } from "@/lib/extension-catalog"
import { useWorkbench } from "@/lib/workbench"
import { useProjects } from "@/lib/projects"
import { useFriday } from "@/lib/store"
import { invokeCommand, isDesktop } from "@/lib/ipc"
import { requestFileAction } from "@/lib/workbench-files"

export function SkillsTab() {
  const { packages, ready, busy, error } = useExtensions()
  const selectedSkills = useWorkbench(s => s.selectedSkills)
  const [view, setView] = useState("installed")
  const [filter, setFilter] = useState("all")
  const [query, setQuery] = useState("")
  const [source, setSource] = useState("")
  const [notice, setNotice] = useState("")
  const [loading, setLoading] = useState(false)
  const [catalog, setCatalog] = useState(extensionCatalog)
  const [preview, setPreview] = useState<ExtensionPackage | null>(null)
  const [editing, setEditing] = useState(false)
  const [removing, setRemoving] = useState<ExtensionPackage | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  useEffect(() => { void useExtensions.getState().hydrate() }, [])
  useEffect(() => {
    useFriday.setState({ skills: packages.map(p => ({ id: p.id, name: p.name, description: p.description, version: p.version, enabled: p.enabled, permissions: [...new Set(p.commands.map(c => c.tool))], triggers: [], installed_at: "" })) })
  }, [packages])
  const report = async (action: () => Promise<void>) => { setNotice(""); try { await action() } catch (failure) { setNotice(String(failure)) } }
  const loadSource = async (asCatalog = false, savedSource = source) => {
    setLoading(true); setNotice("")
    try {
      if (!isDesktop) throw new Error("Repository and folder imports require Windows. Choose a local manifest or SKILL.md file in this preview.")
      const text = await invokeCommand<string>("extension_read_source", { source: savedSource.trim() })
      if (asCatalog) { setCatalog([...extensionCatalog, ...parseCatalog(text, savedSource).filter(p => !extensionCatalog.some(b => b.id === p.id))]); setView("marketplace") }
      else { setPreview(parseExtension(text, savedSource)); setEditing(false) }
    } catch (failure) { setNotice(String(failure)) }
    finally { setLoading(false) }
  }
  const install = async () => {
    if (!preview) return
    await report(async () => {
      const parsed = extensionSchema.parse({ ...preview, enabled: false })
      await useExtensions.getState().save([...packages.filter(p => p.id !== parsed.id), parsed])
      useWorkbench.getState().selectSkill(parsed.id, false)
      setPreview(null); setView("installed"); setNotice(`${parsed.name} saved. Enable it when you are ready to use it.`)
    })
  }
  const rows = (view === "installed" ? packages : catalog).filter(p => (filter === "all" || p.kind === filter) && `${p.name} ${p.description} ${p.source}`.toLowerCase().includes(query.toLowerCase()))
  return <div className="extension-workspace">
    <header className="extension-heading"><div><span className="instrument-label">Workspace extensions</span><h1>Skills & plugins</h1><p>Install instructions and reviewed tool workflows. Choose what FRIDAY uses in your next request.</p></div><Button variant="outline" disabled={busy} onClick={() => void useExtensions.getState().hydrate()}><RefreshCw />Reload</Button></header>
    <div className="extension-filters"><Tabs value={view} onValueChange={setView}><TabsList><TabsTrigger value="installed">Installed ({packages.length})</TabsTrigger><TabsTrigger value="marketplace">Marketplace</TabsTrigger></TabsList></Tabs><Tabs value={filter} onValueChange={setFilter}><TabsList><TabsTrigger value="all">All</TabsTrigger><TabsTrigger value="skill">Skills</TabsTrigger><TabsTrigger value="plugin">Plugins</TabsTrigger></TabsList></Tabs><Input aria-label="Search skills and plugins" placeholder="Search extensions…" value={query} onChange={event => setQuery(event.target.value)} /></div>
    <section className="extension-import"><FieldGroup><Field><FieldLabel htmlFor="extension-source">Install from folder or repository</FieldLabel><Input id="extension-source" placeholder="Folder path or raw.githubusercontent.com URL" value={source} onChange={event => setSource(event.target.value)} /></Field></FieldGroup><div><Button variant="outline" disabled={loading || !source.trim()} onClick={() => void loadSource()}>{loading ? "Reading source…" : "Preview source"}</Button><Button variant="ghost" disabled={loading || !source.trim()} onClick={() => void loadSource(true)}>Load catalog</Button><Button variant="ghost" onClick={() => fileInput.current?.click()}><Download />Import file</Button><Button variant="ghost" onClick={() => { setPreview({ id: "my-skill", name: "My skill", kind: "skill", version: "1.0.0", description: "", instructions: "", source: "Created in FRIDAY", enabled: false, commands: [] }); setEditing(true) }}>Create skill</Button></div><p>Import SKILL.md or a FRIDAY plugin manifest. Plugins contain instructions and commands that use the normal approval flow.</p></section>
    <input type="file" accept=".md,.json" ref={fileInput} className="sr-only" aria-label="Import extension file" onChange={event => { const file = event.target.files?.[0]; if (file) void report(async () => { if (file.size > 1_000_000) throw new Error("Import supports files up to 1 MB."); setPreview(parseExtension(await file.text(), `Imported file: ${file.name}`)); setEditing(false) }); event.target.value = "" }} />
    {(notice || error) && <p className="settings-notice" role="status">{notice || error}</p>}
    {!ready && !error && <p role="status">Loading installed extensions…</p>}
    {view === "marketplace" && <p className="extension-catalog-note">Bundled FRIDAY catalog. Load a repository catalog to browse additional manifests. Publisher claims in imported sources are unverified.</p>}
    <div className="extension-grid">{rows.map(p => {
      const installed = packages.find(item => item.id === p.id)
      return <article key={p.id} className="extension-card"><header>{p.kind === "plugin" ? <Puzzle size={20} /> : <Sparkles size={20} />}<div><h2>{p.name}</h2><small>{p.kind} · {p.version}</small></div></header><p>{p.description}</p><small className="extension-source">{p.source}</small>{p.commands.length > 0 && <p>{p.commands.length} reviewed commands · {p.commands.map(c => c.tool).join(", ")}</p>}<div className="extension-actions"><Button variant="outline" size="sm" onClick={() => { setPreview(p); setEditing(false) }}>{view === "installed" ? "Details & edit" : installed ? "Review update" : "Preview install"}</Button>
        {view === "installed" && <><Button variant="ghost" size="sm" disabled={busy} onClick={() => void report(async () => { await useExtensions.getState().save(packages.map(item => item.id === p.id ? { ...item, enabled: !item.enabled } : item)); if (p.enabled) useWorkbench.getState().selectSkill(p.id, false) })}>{p.enabled ? "Disable" : "Enable"}</Button><Button variant="ghost" size="sm" disabled={!p.enabled || (selectedSkills.length >= 8 && !selectedSkills.includes(p.id))} aria-pressed={selectedSkills.includes(p.id)} onClick={() => useWorkbench.getState().selectSkill(p.id, !selectedSkills.includes(p.id))}>{selectedSkills.includes(p.id) ? "Selected for request" : "Use in next request"}</Button><Button variant="ghost" size="sm" onClick={() => setRemoving(p)}>Uninstall</Button></>}
      </div>{view === "installed" && p.enabled && p.commands.map(command => <Button key={command.name} variant="outline" size="sm" disabled={!isDesktop} onClick={() => void report(() => requestFileAction(command.name, command.tool, command.args, useProjects.getState().activeId || undefined))}>{command.name}</Button>)}</article>
    })}</div>
    {!rows.length && <Empty><EmptyHeader><EmptyTitle>{query ? "No matching extensions" : "No extensions installed"}</EmptyTitle><EmptyDescription>Browse the marketplace, import a skill, or create your own instructions.</EmptyDescription></EmptyHeader></Empty>}
    <Button variant="ghost" onClick={() => useFriday.getState().setTab("settings")}>Manage model connections and credentials</Button>
    <Dialog open={Boolean(preview)} onOpenChange={open => { if (!open) setPreview(null) }}><DialogContent className="extension-preview-dialog"><DialogHeader><DialogTitle>{preview?.name || "Extension details"}</DialogTitle><DialogDescription>Review the instructions and commands before installation. Installation and updates leave the package disabled.</DialogDescription></DialogHeader>{preview && <>
      <p className="extension-source">{preview.source} · {preview.version}</p>
      {editing ? <FieldGroup><Field><FieldLabel htmlFor="extension-name">Name</FieldLabel><Input id="extension-name" value={preview.name} onChange={event => setPreview({ ...preview, name: event.target.value })} /></Field><Field><FieldLabel htmlFor="extension-id">ID</FieldLabel><Input id="extension-id" value={preview.id} onChange={event => setPreview({ ...preview, id: event.target.value })} /></Field><Field><FieldLabel htmlFor="extension-instructions">Instructions</FieldLabel><Textarea id="extension-instructions" rows={12} value={preview.instructions} onChange={event => setPreview({ ...preview, instructions: event.target.value })} /></Field></FieldGroup> : <pre className="extension-instructions">{preview.instructions}</pre>}
      {!!preview.commands.length && <details open><summary>Commands requiring review</summary><pre>{JSON.stringify(preview.commands, null, 2)}</pre></details>}
      {editing && preview.kind === "plugin" && <p>To change command arguments, edit the original JSON manifest and import it again. Tool names and arguments are validated by Windows before the replacement is saved.</p>}
      <div className="extension-actions"><Button variant="outline" onClick={() => setEditing(!editing)}>{editing ? "Preview instructions" : "Edit instructions"}</Button>{preview.source.startsWith("https://") && <Button variant="ghost" disabled={loading} onClick={() => void loadSource(false, preview.source)}>Check source for update</Button>}<Button disabled={busy || !ready} onClick={() => void install()}>{busy ? "Saving…" : packages.some(p => p.id === preview.id) ? "Save replacement" : "Install"}</Button></div>
      {notice && <p role="alert" className="wb-error">{notice}</p>}
    </>}</DialogContent></Dialog>
    <Dialog open={Boolean(removing)} onOpenChange={open => { if (!open) setRemoving(null) }}><DialogContent><DialogHeader><DialogTitle>Uninstall {removing?.name}?</DialogTitle><DialogDescription>This removes the installed copy. Its original import source remains unchanged.</DialogDescription></DialogHeader><Button variant="outline" disabled={busy} onClick={() => void report(async () => { if (!removing) return; await useExtensions.getState().save(packages.filter(p => p.id !== removing.id)); useWorkbench.getState().selectSkill(removing.id, false); setRemoving(null) })}>Uninstall</Button></DialogContent></Dialog>
  </div>
}

export default SkillsTab
