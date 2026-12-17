import { useEffect, useMemo, useRef, useState } from "react"
import { ArrowUpRight, ChevronDown, Film, Plus, RefreshCw, ShieldCheck, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { McpSignIn } from "@/components/extensions/McpSignIn"
import { useMcp } from "@/lib/mcp"
import { useProjects } from "@/lib/projects"
import { creativeServiceLinkIssue, useCreativeServices, type CreativeServiceEntry } from "@/lib/creative-services"
import { creativeChatEntries, creativeChatRequestStatus, resolveCreativeChatDestination, sameCreativeChatConversation, type CreativeChatBrief, type CreativeChatConversation, type CreativeChatSelection } from "@/lib/creative-chat-contract"
import { resolveCreativeExportState } from "@/lib/creative-export-state"
import { sameCreativeMcpValue, type CreativeMcpPreview } from "@/lib/creative-mcp-contract"
import { cancelTrackedOpenMotionExport, captureOpenMotionConnection, createOpenMotionProject, editOpenMotionProject, exportOpenMotionProject, inspectOpenMotionProject, inspectTrackedOpenMotionExport, observeOpenMotionProject, openMotionCloudConfig, parseOpenMotionCreatedProject, parseOpenMotionResult, type OpenMotionCall } from "@/lib/open-motion"
import { isDesktop } from "@/lib/ipc"
import { openWorkRecord } from "@/lib/work-navigation"
import "@/styles/open-motion-chat.css"

interface OpenMotionChatProps {
  conversation: CreativeChatConversation
  request?: CreativeChatBrief
  onUseContext: (text: string) => boolean | void | Promise<boolean | void>
  followUpIssue?: string | null
}

/** A conversation-owned view over the same reviewed engine used by folder studios. */
export function OpenMotionChat({ conversation, request, onUseContext, followUpIssue }: OpenMotionChatProps) {
  const projects = useProjects(state => state.projects)
  const projectsReady = useProjects(state => state.ready)
  const projectError = useProjects(state => state.loadError)
  const servers = useMcp(state => state.servers)
  const mcpBusy = useMcp(state => state.busy)
  const entries = useCreativeServices(state => state.entries)
  const links = useCreativeServices(state => state.links)
  const observations = useCreativeServices(state => state.observations)
  const serviceBusy = useCreativeServices(state => state.busy)
  const storageError = useCreativeServices(state => state.storageError)
  const saveError = useCreativeServices(state => state.saveError)
  const [expanded, setExpanded] = useState(false)
  const [selection, setSelection] = useState<CreativeChatSelection | null>(() => {
    const saved = entries.find(entry => entry.service === "motion" && sameCreativeChatConversation(entry.origin, conversation))
    return saved ? { projectId: saved.operation.projectId, expectedProjectRoot: saved.operation.expectedProjectRoot || "" } : null
  })
  const [connectionId, setConnectionId] = useState("")
  const [title, setTitle] = useState("")
  const [brief, setBrief] = useState("")
  const [sourceMessageId, setSourceMessageId] = useState<string>()
  const [briefLimited, setBriefLimited] = useState(false)
  const [externalId, setExternalId] = useState("")
  const [editFiles, setEditFiles] = useState("")
  const [createNew, setCreateNew] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [localBusy, setLocalBusy] = useState(false)
  const [review, setReview] = useState<{ entry: CreativeServiceEntry; preview: CreativeMcpPreview } | null>(null)
  const restored = useRef(new Set<string>())
  const alive = useRef(true)
  const destination = resolveCreativeChatDestination(conversation, projects, selection)
  const project = destination.project
  const ownerKey = `${conversation.kind}:${conversation.id}:${project?.id || ""}:${project?.rootPath || ""}`
  const currentOwner = useRef(ownerKey)
  currentOwner.current = ownerKey
  const context = useRef({ conversation, selection, project })
  context.current = { conversation, selection, project }
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => { setLocalBusy(false); setReview(null); setError(""); setNotice("") }, [ownerKey])
  const saved = useMemo(() => creativeChatEntries(entries, conversation, project), [entries, conversation.kind, conversation.id, project])
  const link = links.find((candidate): candidate is Extract<typeof candidate, { service: "motion" }> => candidate.service === "motion" && candidate.binding.projectId === project?.id)
  const candidates = servers.filter(server => server.config.id === link?.connection.id || server.config.source.startsWith("OpenMotion ") || server.status.tools.some(tool => tool.name === "openmotion_get_project"))
  const server = servers.find(candidate => candidate.config.id === (link?.connection.id || connectionId))
  const connected = server?.status.state === "connected" && server.status.tools.some(tool => tool.name === "openmotion_get_project")
  const linkIssue = link ? creativeServiceLinkIssue(link, project, server?.config) : null
  const busy = localBusy || Boolean(project && serviceBusy.includes(`${project.id}:motion`))
  const blocked = !isDesktop || !projectsReady || Boolean(projectError || destination.issue || storageError || saveError) || !project
  const latestExport = saved.find(entry => entry.kind === "export")
  // Another surface can inspect this same remote job. Its retained predecessor
  // must invalidate stale media even though its row is not this chat's history.
  const exportState = resolveCreativeExportState({ owner: { projectId: project?.id || "", expectedProjectRoot: project?.rootPath || "" }, link, server, exportEntry: latestExport, entries, observations })
  const latestCreate = saved.find(entry => entry.kind === "create")
  const created = useMemo(() => {
    if (!latestCreate) return { value: null, error: null }
    const observation = observations[latestCreate.operation.requestId]
    if (latestCreate.status !== "completed" || observation?.status !== "completed") return { value: null, error: null }
    try {
      if (observation.requestId !== latestCreate.operation.requestId) throw new Error("This create receipt belongs to another request.")
      return { value: parseOpenMotionCreatedProject(observation.output), error: null }
    } catch (failure) { return { value: null, error: failure instanceof Error ? failure.message : String(failure) } }
  }, [latestCreate, observations])
  const reviewedEntry = review && saved.find(entry => entry.operation.requestId === review.entry.operation.requestId)
  const reviewedObservation = review && observations[review.entry.operation.requestId]
  const reviewedServer = review && servers.find(candidate => candidate.config.id === review.entry.operation.connection.id)
  const reviewCurrent = Boolean(review && !blocked && reviewedEntry?.status === "approval" && reviewedObservation?.status === "approval" &&
    sameCreativeMcpValue(review.entry.operation, reviewedEntry.operation) && sameCreativeMcpValue(review.preview, reviewedObservation.preview) &&
    reviewedServer?.status.state === "connected" && reviewedServer.status.sessionId === review.entry.operation.sessionId &&
    sameCreativeMcpValue(reviewedServer.config, review.entry.operation.connection))

  useEffect(() => {
    if (!request || request.conversationId !== conversation.id) return
    setExpanded(true); setBrief(request.text.slice(0, 8000)); setBriefLimited(request.text.length > 8000)
    setSourceMessageId(request.sourceMessageId); setError("")
  }, [request?.id, conversation.id])
  useEffect(() => { if (expanded) void useMcp.getState().hydrate() }, [expanded])
  useEffect(() => {
    if (link || connectionId || !candidates.length) return
    setConnectionId((candidates.find(candidate => candidate.status.state === "connected") || candidates[0]).config.id)
  }, [link, connectionId, candidates])
  useEffect(() => {
    if (!expanded || !isDesktop || busy || blocked) return
    const missing = saved.slice(0, 4).filter(entry => entry.attempted && !observations[entry.operation.requestId] && !restored.current.has(entry.operation.requestId))
    for (const entry of missing) restored.current.add(entry.operation.requestId)
    void (async () => { for (const entry of missing) { try { await useCreativeServices.getState().refresh(entry.operation.requestId) } catch { /* Its explicit restore control remains available. */ } } })()
  }, [expanded, saved, observations, busy, blocked])

  function checkedProject() {
    const workspace = useProjects.getState(), captured = context.current
    if (!workspace.ready || workspace.loadError || !captured.project) throw new Error("Restore this conversation’s destination folder before preparing video work.")
    const fresh = resolveCreativeChatDestination(captured.conversation, workspace.projects, captured.selection)
    if (!fresh.project || fresh.issue || fresh.project.id !== captured.project.id || (fresh.project.rootPath || "") !== (captured.project.rootPath || "")) throw new Error(fresh.issue || "The destination folder changed. Review it before continuing.")
    return fresh.project
  }
  async function perform(action: () => Promise<unknown>) {
    const captured = ownerKey
    setLocalBusy(true); setError(""); setNotice("")
    try { await action() }
    catch (failure) { if (alive.current && currentOwner.current === captured) setError(failure instanceof Error ? failure.message : String(failure)) }
    finally { if (alive.current && currentOwner.current === captured) setLocalBusy(false) }
  }
  async function submit(kind: CreativeServiceEntry["kind"], call: OpenMotionCall, projectId: string, exactConnectionId = server?.config.id) {
    const owner = checkedProject()
    if (!exactConnectionId) throw new Error("Connect OpenMotion and discover its tools first.")
    await useCreativeServices.getState().start({ service: "motion", kind, projectId: owner.id, connectionId: exactConnectionId,
      externalProjectId: projectId, tool: call.args.tool, arguments: call.args.arguments, label: call.label,
      origin: { kind: conversation.kind, conversationId: conversation.id, ...(sourceMessageId ? { sourceMessageId } : {}) } })
  }
  async function inspect(id: string, exactConnectionId = server?.config.id) {
    const live = useMcp.getState().servers.find(candidate => candidate.config.id === exactConnectionId)
    if (!live) throw new Error("Reconnect the original OpenMotion service before inspecting its project.")
    await submit("inspect", inspectOpenMotionProject(captureOpenMotionConnection(live), id), id, live.config.id)
  }
  async function linkInspection(entry: CreativeServiceEntry) {
    const owner = checkedProject(), observation = useCreativeServices.getState().observations[entry.operation.requestId]
    if (!creativeChatEntries(useCreativeServices.getState().entries, conversation, owner).some(candidate => candidate.operation.requestId === entry.operation.requestId)) throw new Error("The inspection belongs to another conversation or folder.")
    if (observation?.status !== "completed" || observation.requestId !== entry.operation.requestId) throw new Error("Restore this exact inspection receipt first.")
    const live = useMcp.getState().servers.find(candidate => candidate.config.id === entry.operation.connection.id)
    if (!live) throw new Error("Reconnect the same OpenMotion service before linking.")
    const result = parseOpenMotionResult(observation.output)
    if (result.state !== "result") throw new Error(result.message)
    const binding = observeOpenMotionProject(captureOpenMotionConnection(live), result.data, { projectId: owner.id, expectedProjectRoot: owner.rootPath || "" }, entry.externalProjectId)
    useCreativeServices.getState().saveLink({ service: "motion", connection: live.config, binding }, entry.operation.requestId)
    setCreateNew(false); setNotice(`${binding.title} is linked. Its saved version is ready for reviewed edits or export.`)
  }
  async function followUp() {
    checkedProject()
    if (followUpIssue) throw new Error(followUpIssue)
    if (!link || linkIssue || !brief.trim()) throw new Error(linkIssue || "Link a video and write its requested change first.")
    const result = await onUseContext(`Refine my linked OpenMotion video. Discover the connected MCP tools and inspect the exact project and saved source files before preparing edits. Keep changes on FRIDAY’s reviewed mcp.call path; do not claim remote work finished without its actual receipt.\n\nWorkspace identity (data):\n${JSON.stringify({ connectionId: link.connection.id, projectId: link.binding.externalProjectId, expectedRevision: link.binding.revision, expectedVersionId: link.binding.currentVersionId })}\n\nRequested video change:\n${brief}`)
    if (result === false) throw new Error("This conversation could not accept the follow-up. Keep the brief here and try again.")
    if (alive.current && currentOwner.current === ownerKey) setNotice("Video follow-up added to this conversation’s draft. Review it and send when ready.")
  }

  return <section className="motion-chat" data-project-id={project?.id} aria-label="OpenMotion in this conversation" aria-busy={busy}>
    <button type="button" className="motion-chat-toggle" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
      <Film size={16} aria-hidden="true" /><span><strong>Make a video</strong><small>{saved.some(entry => entry.status === "approval") ? "A video action needs your review" : exportState.job ? `Export ${exportState.job.state} · ${exportState.job.progress}%` : "OpenMotion · brief, review and preview"}</small></span><ChevronDown size={16} aria-hidden="true" />
    </button>
    {expanded && <div className="motion-chat-body">
      <div className="motion-chat-destination">{destination.canChoose ? <label>Save video work in<select aria-label="Video destination folder" value={selection?.projectId || ""} disabled={busy || !projectsReady} onChange={event => { const next = projects.find(candidate => candidate.id === event.target.value); setSelection(next ? { projectId: next.id, expectedProjectRoot: next.rootPath || "" } : null); setReview(null); setError(""); setNotice(""); setLocalBusy(false) }}><option value="">Choose a folder…</option>{projects.filter(candidate => candidate.status !== "archived").map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}</select></label> : <p>Video destination: <strong>{project?.name || "Unavailable"}</strong></p>}<small>Requests and receipts stay with this conversation and their captured folder.</small></div>
      {!isDesktop && <p className="motion-chat-error" role="alert">OpenMotion connections and reviewed actions require the Windows app.</p>}
      {(projectError || destination.issue || storageError || saveError || error || created.error) && <p className="motion-chat-error" role="alert">{projectError || destination.issue || storageError || saveError || error || created.error}</p>}
      {notice && <p className="motion-chat-note" role="status">{notice}</p>}
      {candidates.length === 0 ? <div className="motion-chat-connect"><p>Connect the official OpenMotion Cloud service to create editable video projects. Its account and billing are separate.</p><Button type="button" variant="outline" size="sm" disabled={blocked || busy || mcpBusy} onClick={() => void perform(async () => { const config = openMotionCloudConfig(crypto.randomUUID()); await useMcp.getState().save(config, null); if (alive.current && currentOwner.current === ownerKey) setConnectionId(config.id); await useMcp.getState().connection(config.id, true) })}><Plus size={14} />Add OpenMotion Cloud</Button></div> : <div className="motion-chat-connection"><label>OpenMotion connection<select aria-label="OpenMotion connection" value={link?.connection.id || connectionId} disabled={Boolean(link) || busy} onChange={event => setConnectionId(event.target.value)}>{candidates.map(candidate => <option key={candidate.config.id} value={candidate.config.id}>{candidate.config.name} · {candidate.status.state}</option>)}</select></label>{!connected && server && <>{server.config.transport === "http" && <McpSignIn server={server} />}<Button type="button" variant="outline" size="sm" disabled={blocked || busy || mcpBusy} onClick={() => void perform(() => useMcp.getState().connection(server.config.id, true))}>Connect</Button></>}</div>}
      {linkIssue && <p className="motion-chat-error" role="alert">{linkIssue}</p>}
      {link && <p className="motion-chat-linked"><strong>{link.binding.title}</strong><span>Saved version {link.binding.currentVersionNumber ?? link.binding.currentVersionId}</span></p>}
      {(!link || createNew) && <label className="motion-chat-field">Video title<Input value={title} maxLength={100} placeholder={project?.name || "A title for this video"} disabled={busy} onChange={event => setTitle(event.target.value)} /></label>}
      <label className="motion-chat-field">{link && !createNew ? "What should change in this video?" : "What should the video contain?"}<Textarea value={brief} maxLength={8000} rows={3} disabled={busy} onChange={event => { setBrief(event.target.value); setBriefLimited(false) }} placeholder="Describe the story, on-screen words, visual style and pacing." /></label>
      {briefLimited && <p className="motion-chat-note">This reply is longer than OpenMotion’s brief limit. The first 8,000 characters are shown; edit and review this excerpt before preparing it.</p>}
      {link && followUpIssue && <p className="motion-chat-note" role="status">{followUpIssue}</p>}
      <div className="motion-chat-actions">{!link || createNew ? <Button type="button" size="sm" disabled={blocked || !connected || busy || !brief.trim() || briefLimited} onClick={() => void perform(async () => { if (!server) return; const call = createOpenMotionProject(captureOpenMotionConnection(server), { requestId: crypto.randomUUID(), projectType: "natural_language", title: title.trim() || project?.name.slice(0, 100), requirements: brief.trim() }); await submit("create", call, "unlinked") })}><Film size={14} />Prepare video for review</Button> : <><Button type="button" variant="outline" size="sm" disabled={blocked || !connected || Boolean(linkIssue) || busy} onClick={() => void perform(async () => { if (server) await submit("export", exportOpenMotionProject(captureOpenMotionConnection(server), link.binding, crypto.randomUUID()), link.binding.externalProjectId) })}><Film size={14} />Review MP4 export</Button><Button type="button" variant="outline" size="sm" disabled={blocked || busy || Boolean(linkIssue || followUpIssue) || !brief.trim() || briefLimited} onClick={() => void perform(followUp)}>Add video edit to chat</Button><Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setCreateNew(true)}>New video</Button></>}{createNew && link && <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setCreateNew(false)}>Keep linked video</Button>}</div>
      {created.value && latestCreate && <div className="motion-chat-created"><p><strong>{created.value.title}</strong><span>Project created. Inspect its saved version before linking or exporting.</span></p><Button type="button" variant="outline" size="sm" disabled={blocked || busy} onClick={() => void perform(() => inspect(created.value!.projectId, latestCreate.operation.connection.id))}><ShieldCheck size={14} />Inspect created project</Button></div>}
      <details className="motion-chat-details"><summary>Link an existing project or refresh its saved version</summary><label className="motion-chat-field">Exact OpenMotion project ID<Input value={externalId} onChange={event => setExternalId(event.target.value)} disabled={busy} placeholder={link?.binding.externalProjectId || "Paste the project ID"} /></label><Button type="button" size="sm" variant="outline" disabled={blocked || !connected || busy || !(externalId.trim() || link)} onClick={() => void perform(() => inspect(externalId.trim() || link!.binding.externalProjectId))}><RefreshCw size={14} />Inspect project</Button></details>
      {link && <details className="motion-chat-details"><summary>Review exact source-file edits</summary><p>Use the chat follow-up for help creating edits, or enter the exact project-relative files and replacement text here.</p><label className="motion-chat-field">Files as a JSON array<Textarea rows={5} value={editFiles} onChange={event => setEditFiles(event.target.value)} disabled={busy} spellCheck={false} placeholder={'[{"path":"src/Video.tsx","content":"..."}]'} /></label><Button type="button" size="sm" variant="outline" disabled={blocked || !connected || Boolean(linkIssue) || busy || !editFiles.trim() || briefLimited} onClick={() => void perform(async () => { if (!server) return; const files: unknown = JSON.parse(editFiles); const call = editOpenMotionProject(captureOpenMotionConnection(server), link.binding, { requestId: crypto.randomUUID(), files, ...(brief.trim() ? { requirements: brief.trim() } : {}) }); await submit("advanced", call, link.binding.externalProjectId) })}>Prepare exact edits for review</Button></details>}
      {saved.length > 0 && <ol className="motion-chat-requests" aria-label="This conversation’s video requests">{saved.slice(0, 5).map(entry => {
        const observation = observations[entry.operation.requestId]
        return <li key={entry.operation.requestId}><div><strong>{entry.operation.label}</strong><span>{creativeChatRequestStatus(entry.status)}</span>{entry.error && <p className="motion-chat-error">{entry.error}</p>}</div><div className="motion-chat-actions">{entry.status === "approval" && <Button type="button" size="sm" disabled={busy || blocked} onClick={() => { if (observation?.status === "approval") setReview(structuredClone({ entry, preview: observation.preview })); else void perform(() => useCreativeServices.getState().refresh(entry.operation.requestId)) }}><ShieldCheck size={14} />Review</Button>}{["prepared", "dispatching", "running", "approval", "cancel_requested"].includes(entry.status) && <Button type="button" variant="ghost" size="sm" disabled={busy || blocked} onClick={() => void perform(() => useCreativeServices.getState().cancel(entry.operation.requestId))}><X size={14} />Stop FRIDAY call</Button>}{(!observation || ["running", "dispatching", "uncertain"].includes(entry.status)) && <Button type="button" variant="ghost" size="sm" disabled={busy || blocked} onClick={() => void perform(() => useCreativeServices.getState().refresh(entry.operation.requestId))}><RefreshCw size={14} />Restore receipt</Button>}{entry.kind === "inspect" && entry.status === "completed" && observation?.status === "completed" && <Button type="button" variant="outline" size="sm" disabled={busy || blocked} onClick={() => void perform(() => linkInspection(entry))}>Link inspected version</Button>}</div></li>
      })}</ol>}
      {review && <section className="motion-chat-review" aria-label="Exact OpenMotion action review"><h4>Review this video action</h4><p>{review.preview.heard}</p><dl><div><dt>Folder</dt><dd>{project?.name} · {review.entry.operation.expectedProjectRoot || "Planning workspace"}</dd></div><div><dt>Connection</dt><dd>{review.entry.operation.connection.name} · {review.entry.operation.connection.id}</dd></div><div><dt>External project</dt><dd>{review.entry.externalProjectId}</dd></div></dl><ol>{review.preview.steps.map((step, index) => <li key={index}>{step.description} · {step.tier}</li>)}</ol><details><summary>Exact tool arguments and change preview</summary>{review.preview.pending_tools.map(tool => <pre key={tool.id}>{JSON.stringify({ tool: tool.function.name, arguments: tool.function.arguments }, null, 2)}</pre>)}{review.preview.diff && <pre>{review.preview.diff}</pre>}<pre>{JSON.stringify(review.entry.operation.connection, null, 2)}</pre></details>{!reviewCurrent && <p className="motion-chat-error" role="alert">This review changed or its connection is no longer current. Close it and restore the saved request.</p>}<div className="motion-chat-actions"><Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setReview(null)}>Close review</Button><Button type="button" size="sm" disabled={!reviewCurrent || busy} onClick={() => void perform(async () => { checkedProject(); await useCreativeServices.getState().confirm(review.entry.operation.requestId, review.preview, "confirm"); if (alive.current && currentOwner.current === ownerKey) setReview(null) })}>Confirm exact action</Button></div></section>}
      {latestExport && <section className="motion-chat-export" aria-label="OpenMotion export result">{exportState.job ? <p role="status"><strong>OpenMotion export: {exportState.job.state}</strong><span>{exportState.job.stage} · {exportState.job.progress}%</span></p> : <p>{exportState.error || "Remote export status is not validated yet. Restore the request receipt, then check the export."}</p>}<div className="motion-chat-actions">{exportState.tracking && <Button type="button" size="sm" variant="outline" disabled={blocked || !connected || Boolean(linkIssue) || busy} onClick={() => void perform(async () => { if (server && exportState.tracking && link) await submit("observe", inspectTrackedOpenMotionExport(captureOpenMotionConnection(server), exportState.tracking.binding, exportState.tracking.checkpoint), link.binding.externalProjectId) })}><RefreshCw size={14} />Check remote export</Button>}{exportState.job && ["queued", "running", "cancelling"].includes(exportState.job.state) && <Button type="button" size="sm" variant="ghost" disabled={blocked || !connected || Boolean(linkIssue) || busy} onClick={() => void perform(async () => { if (server && exportState.tracking && link) await submit("cancel", cancelTrackedOpenMotionExport(captureOpenMotionConnection(server), exportState.tracking.binding, exportState.tracking.checkpoint, crypto.randomUUID()), link.binding.externalProjectId) })}>Request remote cancellation</Button>}{exportState.recoverRequestIds.length > 0 && <Button type="button" size="sm" variant="outline" disabled={blocked || busy} onClick={() => void perform(async () => { for (const id of exportState.recoverRequestIds.slice(0, 8)) await useCreativeServices.getState().refresh(id) })}>Restore export receipts</Button>}</div>{exportState.artifact && <figure><video controls preload="none" src={exportState.artifact.url} aria-label={`Preview ${exportState.artifact.filename}`} /><figcaption>Validated remote export receipt · {exportState.artifact.filename} · {exportState.artifact.sizeBytes.toLocaleString()} bytes<a href={exportState.artifact.url} target="_blank" rel="noopener noreferrer">Open short-lived MP4 link <ArrowUpRight size={13} aria-hidden="true" /></a><span>Media loads when played. This file has not been downloaded to your PC.</span></figcaption></figure>}</section>}
      {busy && <p className="motion-chat-note" role="status">Preparing or checking the captured video request…</p>}
      {project && <Button type="button" variant="ghost" size="sm" onClick={() => openWorkRecord(project.id, "services")}>Open this folder’s studio and full request history <ArrowUpRight size={13} /></Button>}
    </div>}
  </section>
}
