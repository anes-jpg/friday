import { useEffect, useMemo, useRef, useState } from "react"
import { ArrowUpRight, Check, CircleAlert, Film, LoaderCircle, Palette, Plus, RefreshCw, ShieldCheck, Sparkles, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { McpSignIn } from "@/components/extensions/McpSignIn"
import { useMcp, type McpServer } from "@/lib/mcp"
import { captureOpenDesignProjectBinding, openDesignConfig, openDesignCreateProjectResult, openDesignInspectionBinding, openDesignProjectArguments, openDesignRunArguments, openDesignRunResult, openDesignStartArguments, openDesignStartResult } from "@/lib/open-design"
import { cancelTrackedOpenMotionExport, captureOpenMotionConnection, createOpenMotionProject, editOpenMotionProject, exportOpenMotionProject, inspectOpenMotionProject, inspectTrackedOpenMotionExport, observeOpenMotionProject, openMotionCloudConfig, parseOpenMotionCreatedProject, parseOpenMotionResult } from "@/lib/open-motion"
import { creativeServiceLinkIssue, useCreativeServices, type CreativeService, type CreativeServiceEntry } from "@/lib/creative-services"
import { resolveCreativeExportState } from "@/lib/creative-export-state"
import { sameCreativeMcpValue, type CreativeMcpPreview } from "@/lib/creative-mcp-contract"
import { isDesktop } from "@/lib/ipc"
import type { WorkspaceProject } from "@/lib/projects"
import "@/styles/connected-studios.css"

type Studio = "design" | "motion"

function discovered(server: McpServer, service: Studio) {
  return service === "design"
    ? server.status.tools.some(tool => tool.name === "get_project" && server.status.tools.some(candidate => candidate.name === "start_run"))
    : server.status.tools.some(tool => tool.name === "openmotion_get_project")
}

function savedStudio(server: McpServer, service: Studio, linkedId?: string) {
  if (server.config.id === linkedId || discovered(server, service)) return true
  if (service === "design") return server.config.source.startsWith("Open Design official MCP") ||
    server.config.transport === "stdio" && /[\\/]od\.mjs$/i.test(server.config.args[0] || "") && server.config.args[1] === "mcp"
  return server.config.source.startsWith("OpenMotion official Cloud MCP") ||
    server.config.source.startsWith("OpenMotion explicit local setup") ||
    server.config.transport === "http" && server.config.url === openMotionCloudConfig("studio-discovery").url
}

function readReceipt<T>(read: () => T): { value: T | null; error: string | null } {
  try { return { value: read(), error: null } }
  catch (failure) { return { value: null, error: String(failure instanceof Error ? failure.message : failure).slice(0, 1000) } }
}

function describeEntry(entry: CreativeServiceEntry) {
  if (entry.status === "approval") return "Waiting for your review"
  if (entry.status === "running") return "FRIDAY request is running"
  if (entry.status === "completed") return "FRIDAY call completed · check the studio result"
  if (entry.status === "uncertain") return "Outcome uncertain · inspect before retrying"
  if (entry.status === "failed") return "Call failed · remote effects may need checking"
  if (entry.status === "cancelled") return "FRIDAY request cancelled"
  if (entry.status === "interrupted") return "FRIDAY closed during this request"
  return "Prepared"
}

export function ConnectedStudios({ project }: { project: WorkspaceProject }) {
  const { servers, ready, busy, error: mcpError } = useMcp()
  const savedLinks = useCreativeServices(state => state.links)
  const savedEntries = useCreativeServices(state => state.entries)
  const links = useMemo(() => savedLinks.filter(link => link.binding.projectId === project.id), [savedLinks, project.id])
  const entries = useMemo(() => savedEntries.filter(entry => entry.operation.projectId === project.id), [savedEntries, project.id])
  const observations = useCreativeServices(state => state.observations)
  const storeError = useCreativeServices(state => state.error)
  const storageError = useCreativeServices(state => state.storageError)
  const saveError = useCreativeServices(state => state.saveError)
  const working = useCreativeServices(state => state.busy)
  const [openDesignNode, setOpenDesignNode] = useState("")
  const [openDesignCli, setOpenDesignCli] = useState("")
  const [setupError, setSetupError] = useState("")
  const [designProjectId, setDesignProjectId] = useState("")
  const [designConnectionId, setDesignConnectionId] = useState("")
  const [motionProjectId, setMotionProjectId] = useState("")
  const [designName, setDesignName] = useState(project.name)
  const [motionTitle, setMotionTitle] = useState(project.name)
  const [designPrompt, setDesignPrompt] = useState("")
  const [motionRequirements, setMotionRequirements] = useState("")
  const [editFiles, setEditFiles] = useState('[{"path":"index.html","content":""}]')
  const [editRequirements, setEditRequirements] = useState("")
  const [editError, setEditError] = useState("")
  const [operationError, setOperationError] = useState("")
  const [notice, setNotice] = useState("")
  const [busyService, setBusyService] = useState<Studio | null>(null)
  const [review, setReview] = useState<{ entry: CreativeServiceEntry; preview: CreativeMcpPreview } | null>(null)
  const [confirming, setConfirming] = useState(false)
  const autoRestored = useRef(new Set<string>())

  useEffect(() => { void useMcp.getState().hydrate() }, [])

  const ownedDesign = links.find((link): link is Extract<typeof link, { service: "design" }> => link.service === "design")
  const ownedMotion = links.find((link): link is Extract<typeof link, { service: "motion" }> => link.service === "motion")
  const linkedDesignServer = ownedDesign && servers.find(server => server.config.id === ownedDesign.connection.id)
  const linkedMotionServer = ownedMotion && servers.find(server => server.config.id === ownedMotion.connection.id)
  const designLinkIssue = ownedDesign ? creativeServiceLinkIssue(ownedDesign, project, linkedDesignServer?.config) : null
  const motionLinkIssue = ownedMotion ? creativeServiceLinkIssue(ownedMotion, project, linkedMotionServer?.config) : null
  const designServers = useMemo(() => servers.filter(server => savedStudio(server, "design", ownedDesign?.connection.id)), [servers, ownedDesign?.connection.id])
  const motionServers = useMemo(() => servers.filter(server => savedStudio(server, "motion", ownedMotion?.connection.id)), [servers, ownedMotion?.connection.id])
  useEffect(() => {
    if (ownedDesign || !designServers.length || designServers.some(server => server.config.id === designConnectionId)) return
    setDesignConnectionId(designServers.find(server => server.status.state === "connected")?.config.id || designServers[0].config.id)
  }, [designConnectionId, designServers, ownedDesign])
  const latestDesign = entries.find(entry => entry.service === "design" && entry.kind === "generate" && entry.externalProjectId === ownedDesign?.binding.externalProjectId && entry.operation.connection.id === ownedDesign.connection.id)
  const latestDesignCreate = entries.find(entry => entry.service === "design" && entry.kind === "create")
  const latestMotionExport = entries.find(entry => entry.service === "motion" && entry.kind === "export" && entry.externalProjectId === ownedMotion?.binding.externalProjectId && entry.operation.connection.id === ownedMotion.connection.id)
  const latestMotionCreate = entries.find(entry => entry.service === "motion" && entry.kind === "create")
  const designObservation = latestDesign ? observations[latestDesign.operation.requestId] : undefined
  const motionObservation = latestMotionExport ? observations[latestMotionExport.operation.requestId] : undefined
  const designCreateObservation = latestDesignCreate ? observations[latestDesignCreate.operation.requestId] : undefined
  const motionCreateObservation = latestMotionCreate ? observations[latestMotionCreate.operation.requestId] : undefined
  const designCreated = readReceipt(() => {
      if (!latestDesignCreate || designCreateObservation?.status !== "completed") return null
      return openDesignCreateProjectResult(designCreateObservation.output)
  })
  const designCreatedProject = designCreated.value
  const motionCreated = readReceipt(() => {
      if (!latestMotionCreate || motionCreateObservation?.status !== "completed") return null
      return parseOpenMotionCreatedProject(motionCreateObservation.output)
  })
  const motionCreatedProject = motionCreated.value
  const designStart = readReceipt(() => {
      if (!ownedDesign || !latestDesign || !designObservation || designObservation.status !== "completed") return null
      const startArgs = latestDesign.operation.arguments
      const stableId = typeof startArgs.requestId === "string" ? startArgs.requestId : latestDesign.operation.requestId
      const started = openDesignStartResult(designObservation.output, ownedDesign.binding, stableId)
      return { runId: started.runId, requestId: stableId, arguments: openDesignRunArguments(ownedDesign.binding, { projectId: project.id, connectionId: ownedDesign.binding.connectionId, externalProjectId: ownedDesign.binding.externalProjectId, runId: started.runId }) }
  })
  const designStarted = designStart.value
  const latestDesignRunCheck = designStarted && entries.find(entry => entry.service === "design" && entry.kind === "observe" && entry.operation.tool === "get_run" && entry.operation.connection.id === ownedDesign?.connection.id && entry.externalProjectId === ownedDesign.binding.externalProjectId && entry.operation.arguments.runId === designStarted.runId)
  const designRunObservation = latestDesignRunCheck ? observations[latestDesignRunCheck.operation.requestId] : undefined
  const designStatus = readReceipt(() => {
      if (!ownedDesign || !latestDesign || !designStarted || designRunObservation?.status !== "completed") return null
      return openDesignRunResult(designRunObservation.output, ownedDesign.binding, designStarted.runId, designStarted.requestId)
  })
  const designRun = designLinkIssue ? null : designStatus.value
  const motionExportState = resolveCreativeExportState({ owner: { projectId: project.id, expectedProjectRoot: project.rootPath || "" },
    link: ownedMotion, server: linkedMotionServer, exportEntry: latestMotionExport, entries: savedEntries, observations })
  const motionJobStart = motionExportState.tracking
  const latestMotionExportCheck = motionExportState.latestStatusEntry
  const motionExportObservation = latestMotionExportCheck ? observations[latestMotionExportCheck.operation.requestId] : undefined
  const motionJob = motionJobStart && motionExportState.job ? { ...motionJobStart, job: motionExportState.job } : null
  const motionArtifact = motionExportState.artifact
  const exportCheckPending = latestMotionExportCheck && ["prepared", "dispatching", "running", "approval", "cancel_requested"].includes(latestMotionExportCheck.status)
  const motionReceiptError = latestMotionExport?.status === "completed" && !exportCheckPending ? motionExportState.error : null
  const receiptErrors = [designCreated.error, motionCreated.error, designStart.error, designStatus.error, motionReceiptError].filter((value): value is string => Boolean(value))
  const reviewedEntry = review && entries.find(entry => entry.operation.requestId === review.entry.operation.requestId)
  const reviewedObservation = review && observations[review.entry.operation.requestId]
  const reviewedServer = review && servers.find(server => server.config.id === review.entry.operation.connection.id)
  const reviewIsCurrent = Boolean(review && reviewedEntry?.status === "approval" && reviewedObservation?.status === "approval" &&
    review.entry.operation.projectId === project.id && (review.entry.operation.expectedProjectRoot || "") === (project.rootPath || "") &&
    reviewedServer?.status.state === "connected" && reviewedServer.status.sessionId === review.entry.operation.sessionId &&
    sameCreativeMcpValue(reviewedServer.config, review.entry.operation.connection) &&
    sameCreativeMcpValue(review.entry.operation, reviewedEntry.operation) && sameCreativeMcpValue(review.preview, reviewedObservation.preview))

  const report = async (action: () => Promise<unknown>) => {
    setSetupError("")
    try { await action(); setSetupError("") }
    catch (failure) { setSetupError(String(failure instanceof Error ? failure.message : failure)) }
  }
  const addOpenDesign = async () => {
    if (!openDesignNode.trim() || !openDesignCli.trim()) { setSetupError("Enter the installed node.exe and od.mjs paths."); return }
    await report(async () => {
      const config = openDesignConfig(crypto.randomUUID(), openDesignNode.trim(), openDesignCli.trim())
      await useMcp.getState().save(config, null)
      await useMcp.getState().connection(config.id, true)
      setDesignConnectionId(config.id)
      setSetupError("Open Design connection saved. Its desktop app must be open before tools can connect.")
    })
  }
  const addOpenMotion = async () => report(async () => {
    const config = openMotionCloudConfig(crypto.randomUUID())
    await useMcp.getState().save(config, null)
    await useMcp.getState().connection(config.id, true)
    setSetupError("OpenMotion Cloud connection saved. Sign in below, then connect it to discover its tools.")
  })
  const chooseOpenDesign = async (id: string) => report(async () => {
    const server = servers.find(row => row.config.id === id)
    if (!server || server.status.state !== "connected" || !discovered(server, "design")) throw new Error("Connect Open Design and refresh its discovered tools first.")
    setDesignConnectionId(id)
    setNotice(`Using ${server.config.name}. Inspect a project below to link it to this folder.`)
  })

  const submit = async (service: Studio, intent: { kind: CreativeServiceEntry["kind"]; externalProjectId: string; tool: string; arguments: Record<string, unknown>; label: string }, connectionId?: string) => {
    setBusyService(service); setOperationError("")
    try {
      const capturedConnectionId = connectionId || (service === "design" ? ownedDesign?.connection.id || designConnectionId : ownedMotion?.connection.id || linkedMotionServer?.config.id || motionServers.find(server => server.status.state === "connected")?.config.id || "")
      await useCreativeServices.getState().start({ service, projectId: project.id, connectionId: capturedConnectionId, ...intent })
    } catch (failure) { setOperationError(String(failure instanceof Error ? failure.message : failure)) }
    finally { setBusyService(null) }
  }
  const inspectDesignProject = async (projectId = designProjectId.trim(), connectionId = ownedDesign?.connection.id || designConnectionId) => {
    const id = projectId.trim()
    if (!id) return
    const server = servers.find(row => row.config.id === connectionId)
    if (!server || server.status.state !== "connected" || !discovered(server, "design")) { setOperationError("Connect the selected Open Design service and discover its tools first."); return }
    try {
      const binding = openDesignInspectionBinding(server.config, { projectId: project.id, expectedProjectRoot: project.rootPath || undefined }, id)
      await submit("design", { kind: "inspect", externalProjectId: id, tool: "get_project", arguments: openDesignProjectArguments(binding, { project: id }), label: "Inspect Open Design project" }, server.config.id)
    } catch (failure) { setOperationError(String(failure instanceof Error ? failure.message : failure)) }
  }
  const inspectMotionProject = async (projectId = motionProjectId.trim(), connectionId?: string) => {
    const id = projectId.trim()
    if (!id || !motionServers.length) return
    const server = servers.find(row => row.config.id === (connectionId || linkedMotionServer?.config.id)) || linkedMotionServer || motionServers.find(row => row.status.state === "connected") || motionServers[0]
    if (!server || server.status.state !== "connected") { setOperationError("Connect OpenMotion and discover its project tools first."); return }
    try {
      const call = inspectOpenMotionProject(captureOpenMotionConnection(server), id)
      setBusyService("motion")
      await useCreativeServices.getState().start({ service: "motion", projectId: project.id, connectionId: server.config.id, kind: "inspect", externalProjectId: id, tool: call.args.tool, arguments: call.args.arguments, label: call.label })
    } catch (failure) { setOperationError(String(failure instanceof Error ? failure.message : failure)) }
    finally { setBusyService(null) }
  }
  const linkCompletedInspection = async (entry: CreativeServiceEntry) => {
    try {
      const observation = observations[entry.operation.requestId]
      if (!observation || observation.status !== "completed") throw new Error("Restore the exact completed inspection receipt first.")
      const server = servers.find(row => row.config.id === entry.operation.connection.id)
      if (!server) throw new Error("Reconnect this same studio before linking it.")
      if (entry.service === "design") {
        const id = entry.externalProjectId
        const { result, binding } = captureOpenDesignProjectBinding(observation.output, server.config, { projectId: project.id, expectedProjectRoot: project.rootPath || undefined }, id)
        useCreativeServices.getState().saveLink({ service: "design", connection: server.config, binding }, entry.operation.requestId)
        setDesignProjectId(""); setNotice(`${result.name} is linked to this folder.`)
      } else {
        const parsed = parseOpenMotionResult(observation.output)
        if (parsed.state !== "result") throw new Error(parsed.message)
        const connection = captureOpenMotionConnection(server)
        const binding = observeOpenMotionProject(connection, parsed.data, { projectId: project.id, expectedProjectRoot: project.rootPath || "" }, entry.externalProjectId)
        useCreativeServices.getState().saveLink({ service: "motion", connection: server.config, binding }, entry.operation.requestId)
        setMotionProjectId(""); setNotice(`${binding.title} is linked to this folder.`)
      }
      setOperationError("")
    } catch (failure) { setOperationError(String(failure instanceof Error ? failure.message : failure)) }
  }
  const refresh = async (entry: CreativeServiceEntry) => {
    try { await useCreativeServices.getState().refresh(entry.operation.requestId); setOperationError("") }
    catch (failure) { setOperationError(String(failure instanceof Error ? failure.message : failure)) }
  }
  const openReview = (entry: CreativeServiceEntry) => {
    const observation = observations[entry.operation.requestId]
    if (observation?.status !== "approval") { setOperationError("Refresh this exact request and inspect its current review first."); return }
    setReview(structuredClone({ entry, preview: observation.preview }))
    setOperationError("")
  }
  const confirmReviewed = async () => {
    if (!review || !reviewIsCurrent || confirming) return
    setConfirming(true)
    try { await useCreativeServices.getState().confirm(review.entry.operation.requestId, review.preview, "confirm"); setReview(null); setOperationError("") }
    catch (failure) { setOperationError(String(failure instanceof Error ? failure.message : failure)) }
    finally { setConfirming(false) }
  }
  const cancelNative = async (entry: CreativeServiceEntry) => {
    try { await useCreativeServices.getState().cancel(entry.operation.requestId); setOperationError("FRIDAY request cancelled. Check the studio before deciding whether its remote work also needs cancellation.") }
    catch (failure) { setOperationError(String(failure instanceof Error ? failure.message : failure)) }
  }
  const generateDesign = async () => {
    if (!ownedDesign || !designPrompt.trim()) return
    const requestId = crypto.randomUUID()
    await submit("design", { kind: "generate", externalProjectId: ownedDesign.binding.externalProjectId, tool: "start_run", arguments: openDesignStartArguments(ownedDesign.binding, requestId, designPrompt.trim()), label: "Start Open Design generation" })
  }
  const pollDesign = async () => {
    if (!ownedDesign || !designStarted) return
    await submit("design", { kind: "observe", externalProjectId: ownedDesign.binding.externalProjectId, tool: "get_run", arguments: designStarted.arguments, label: "Check Open Design generation" }, ownedDesign.connection.id)
  }
  const cancelDesignRun = async () => {
    if (!ownedDesign || !designStarted || !linkedDesignServer || !["queued", "running"].includes(designRun?.status || "")) return
    await submit("design", { kind: "cancel", externalProjectId: ownedDesign.binding.externalProjectId, tool: "cancel_run", arguments: designStarted.arguments, label: "Request Open Design run cancellation" }, ownedDesign.connection.id)
  }
  const createMotion = async () => {
    const server = linkedMotionServer || motionServers.find(row => row.status.state === "connected")
    if (!server || !motionTitle.trim() || !motionRequirements.trim()) { setOperationError("Connect OpenMotion, then enter a project title and requirements."); return }
    try {
      const call = createOpenMotionProject(captureOpenMotionConnection(server), { requestId: crypto.randomUUID(), projectType: "natural_language", title: motionTitle.trim(), requirements: motionRequirements.trim() })
      setBusyService("motion")
      await useCreativeServices.getState().start({ service: "motion", projectId: project.id, connectionId: server.config.id, kind: "create", externalProjectId: "unlinked", tool: call.args.tool, arguments: call.args.arguments, label: call.label })
      setOperationError("")
    } catch (failure) { setOperationError(String(failure instanceof Error ? failure.message : failure)) }
    finally { setBusyService(null) }
  }
  const editMotion = async () => {
    if (!ownedMotion || !linkedMotionServer) return
    try {
      const files: unknown = JSON.parse(editFiles)
      if (!Array.isArray(files)) throw new Error("Enter a JSON array of {path, content} file changes.")
      const call = editOpenMotionProject(captureOpenMotionConnection(linkedMotionServer), ownedMotion.binding, { requestId: crypto.randomUUID(), files, requirements: editRequirements.trim() || undefined })
      await submit("motion", { kind: "advanced", externalProjectId: ownedMotion.binding.externalProjectId, tool: call.args.tool, arguments: call.args.arguments, label: call.label })
      setEditError("")
    } catch (failure) { setEditError(String(failure instanceof Error ? failure.message : failure)) }
  }
  const exportMotion = async () => {
    if (!ownedMotion || !linkedMotionServer) return
    try {
      const call = exportOpenMotionProject(captureOpenMotionConnection(linkedMotionServer), ownedMotion.binding, crypto.randomUUID())
      await submit("motion", { kind: "export", externalProjectId: ownedMotion.binding.externalProjectId, tool: call.args.tool, arguments: call.args.arguments, label: call.label })
    } catch (failure) { setOperationError(String(failure instanceof Error ? failure.message : failure)) }
  }
  const pollMotionExport = async () => {
    if (!ownedMotion || !linkedMotionServer || !motionJobStart) return
    try {
      const call = inspectTrackedOpenMotionExport(captureOpenMotionConnection(linkedMotionServer), motionJobStart.binding, motionJobStart.checkpoint)
      await submit("motion", { kind: "observe", externalProjectId: ownedMotion.binding.externalProjectId, tool: call.args.tool, arguments: call.args.arguments, label: call.label })
    } catch (failure) { setOperationError(String(failure instanceof Error ? failure.message : failure)) }
  }
  const cancelMotionExport = async () => {
    if (!ownedMotion || !linkedMotionServer || !motionJob || !["queued", "running", "cancelling"].includes(motionJob.job.state)) return
    try {
      const call = cancelTrackedOpenMotionExport(captureOpenMotionConnection(linkedMotionServer), motionJob.binding, motionJob.checkpoint, crypto.randomUUID())
      await submit("motion", { kind: "cancel", externalProjectId: ownedMotion.binding.externalProjectId, tool: call.args.tool, arguments: call.args.arguments, label: call.label })
    } catch (failure) { setOperationError(String(failure instanceof Error ? failure.message : failure)) }
  }
  const refreshMotionProject = async () => {
    if (!ownedMotion || !linkedMotionServer) return
    try {
      const call = inspectOpenMotionProject(captureOpenMotionConnection(linkedMotionServer), ownedMotion.binding.externalProjectId)
      await submit("motion", { kind: "inspect", externalProjectId: ownedMotion.binding.externalProjectId, tool: call.args.tool, arguments: call.args.arguments, label: "Refresh linked OpenMotion project" }, ownedMotion.connection.id)
    } catch (failure) { setOperationError(String(failure instanceof Error ? failure.message : failure)) }
  }
  const restoreExportReceipts = async () => {
    const requestIds = motionExportState.recoverRequestIds.slice(0, 8)
    if (!requestIds.length || busyService) return
    setBusyService("motion"); setOperationError("")
    try {
      for (const requestId of requestIds) await useCreativeServices.getState().refresh(requestId)
    } catch (failure) { setOperationError(String(failure instanceof Error ? failure.message : failure)) }
    finally { setBusyService(null) }
  }
  const createDesign = async () => {
    if (!designName.trim()) return
    const server = servers.find(row => row.config.id === (ownedDesign?.connection.id || designConnectionId))
    if (!server || server.status.state !== "connected") { setOperationError("Connect Open Design before creating a project."); return }
    await submit("design", { kind: "create", externalProjectId: "unlinked", tool: "create_project", arguments: { name: designName.trim() }, label: "Create Open Design project" }, server.config.id)
  }

  const selectedDesignServer = servers.find(server => server.config.id === (ownedDesign?.connection.id || designConnectionId))
  const exactConnectedDesign = selectedDesignServer?.status.state === "connected" && discovered(selectedDesignServer, "design") ? selectedDesignServer : undefined
  const exactConnectedMotion = servers.find(server => server.config.id === ownedMotion?.connection.id && server.status.state === "connected" && discovered(server, "motion"))
  const currentProjectEntries = entries.filter(entry => entry.service === "design" || entry.service === "motion")
  useEffect(() => {
    if (!isDesktop) return
    const pending = entries.filter(entry => !observations[entry.operation.requestId] &&
      !autoRestored.current.has(entry.operation.requestId) &&
      !working.includes(`${entry.operation.projectId}:${entry.service}`)).slice(0, 8)
    for (const entry of pending) autoRestored.current.add(entry.operation.requestId)
    void (async () => {
      for (const entry of pending) {
        try { await useCreativeServices.getState().refresh(entry.operation.requestId) }
        catch { /* Keep the saved row and its explicit retry action visible. */ }
      }
    })()
  }, [entries, observations, project.id, working])

  return <section className="connected-studios" aria-label="Connected creative studios" data-project-id={project.id}>
    <header className="connected-studios-heading">
      <div><span className="instrument-label">FOLDER STUDIOS</span><h3>Design and motion, together with the work</h3><p>Each studio project stays linked to this folder. Every external change goes through FRIDAY’s review.</p></div>
      <span className="connected-studios-folder">{project.rootPath ? "Folder bound" : "Planning workspace"}</span>
    </header>
    {!isDesktop && <div className="studio-notice"><CircleAlert size={16} />Studio connections and reviewed calls need the Windows app.</div>}
    {storageError && <p className="studio-error" role="alert">{storageError}</p>}
    {saveError && <p className="studio-error" role="alert">{saveError}</p>}
    {(setupError || mcpError || storeError) && <p className="studio-error" role="alert">{setupError || mcpError || storeError}</p>}
    {(operationError || notice) && <p className={operationError ? "studio-error" : "studio-notice"} role={operationError ? "alert" : "status"}>{operationError || notice}</p>}
    {receiptErrors.map((message, index) => <p className="studio-error" role="alert" key={`${index}:${message}`}>Studio receipt could not be validated. Its status and artifact are unavailable: {message}</p>)}

    <div className="studio-grid">
      <article className="studio-card studio-design-card">
        <div className="studio-card-top"><span className="studio-mark studio-mark-design"><Palette size={17} /></span><span className="studio-kind">OPEN DESIGN</span><span className="studio-connection-state" data-state={exactConnectedDesign ? "connected" : "offline"}>{exactConnectedDesign ? "Connected" : "Not connected"}</span></div>
        <h4>{ownedDesign ? ownedDesign.binding.externalProjectId : "A design workspace for this folder"}</h4>
        {ownedDesign ? <p>Linked project · {ownedDesign.binding.expectedProjectRoot || "No local folder root captured"}</p> : <p>Generate or refine a design in Open Design, then keep its project and review history with this folder.</p>}
        {!ownedDesign && <>
          {!designServers.length && <div className="studio-setup-fields"><label>Installed Node.js runtime<Input value={openDesignNode} onChange={event => setOpenDesignNode(event.target.value)} placeholder="C:\\Program Files\\nodejs\\node.exe" autoComplete="off" /></label><label>Open Design CLI entry file<Input value={openDesignCli} onChange={event => setOpenDesignCli(event.target.value)} placeholder="C:\\...\\od.mjs" autoComplete="off" /></label><small>FRIDAY does not install Open Design. Keep the desktop app open; this connection uses its local daemon at 127.0.0.1:7456.</small><Button type="button" variant="outline" disabled={!isDesktop || busy} onClick={() => void addOpenDesign()}><Plus size={14} />Save and connect Open Design</Button></div>}
          {designServers.map(server => <div className="studio-connection-row" key={server.config.id}><button type="button" aria-pressed={designConnectionId === server.config.id} onClick={() => void chooseOpenDesign(server.config.id)}>{server.config.name} · {server.status.state}</button>{server.status.state !== "connected" && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void report(() => useMcp.getState().connection(server.config.id, true))}>Connect</Button>}</div>)}
          {exactConnectedDesign && <div className="studio-setup-fields"><label>Project name for a new design<Input value={designName} onChange={event => setDesignName(event.target.value)} maxLength={120} /></label><Button type="button" variant="outline" disabled={!isDesktop || Boolean(busyService)} onClick={() => void createDesign()}><Plus size={14} />Create a project</Button></div>}
          {designCreatedProject && latestDesignCreate && <div className="studio-created-project"><span><strong>{designCreatedProject.name}</strong><small>{designCreatedProject.id}</small></span><Button type="button" size="sm" variant="outline" disabled={Boolean(busyService)} onClick={() => void inspectDesignProject(designCreatedProject.id, latestDesignCreate.operation.connection.id)}><ShieldCheck size={14} />Inspect and link</Button></div>}
          {exactConnectedDesign && <div className="studio-setup-fields"><label>Existing Open Design project ID<Input value={designProjectId} onChange={event => setDesignProjectId(event.target.value)} placeholder="Paste the exact project ID" /></label><Button type="button" variant="outline" disabled={!designProjectId.trim() || Boolean(busyService)} onClick={() => void inspectDesignProject()}><ShieldCheck size={14} />Inspect before linking</Button></div>}
        </>}
        {ownedDesign && <>
          {designLinkIssue && <p className="studio-error" role="alert">{designLinkIssue}</p>}
          {!exactConnectedDesign && <div className="studio-setup-fields"><p className="studio-muted">Reconnect this same Open Design connection to continue.</p>{linkedDesignServer && <Button type="button" variant="outline" disabled={!isDesktop || busy} onClick={() => void report(() => useMcp.getState().connection(linkedDesignServer.config.id, true))}>Reconnect Open Design</Button>}</div>}
          {exactConnectedDesign && <div className="studio-setup-fields"><label>Open Design project ID<Input value={designProjectId} onChange={event => setDesignProjectId(event.target.value)} placeholder="Paste its exact project ID" /></label><Button type="button" variant="outline" disabled={!designProjectId.trim() || Boolean(busyService)} onClick={() => void inspectDesignProject()}><ShieldCheck size={14} />Inspect project before linking</Button></div>}
          <label className="studio-operation-field">What should Open Design make or change?<Textarea rows={4} value={designPrompt} onChange={event => setDesignPrompt(event.target.value)} placeholder="Describe the interface or design change. Open Design runs its own agent." /></label>
          <Button type="button" disabled={!exactConnectedDesign || Boolean(designLinkIssue) || !designPrompt.trim() || Boolean(busyService)} onClick={() => void generateDesign()}><Sparkles size={15} />Prepare reviewed generation</Button>
          {latestDesign && <div className="studio-result" data-state={latestDesign.status}><div><strong>{designStarted ? "Open Design run started" : describeEntry(latestDesign)}</strong><small>{latestDesign.operation.label} · FRIDAY request {latestDesign.status}</small></div>{latestDesign.status === "approval" && <Button type="button" size="sm" onClick={() => openReview(latestDesign)}><Check size={14} />Review and confirm</Button>}{latestDesign.status === "running" && <Button type="button" size="sm" variant="outline" onClick={() => void cancelNative(latestDesign)}><X size={14} />Stop FRIDAY request</Button>}{["completed","uncertain","failed","interrupted"].includes(latestDesign.status) && !designObservation && <Button type="button" size="sm" variant="outline" onClick={() => void refresh(latestDesign)}><RefreshCw size={14} />Restore saved receipt</Button>}</div>}
          {designStarted && <div className="studio-remote-run" data-state={designRun?.status || "unknown"}><div><strong>{designRun ? `Open Design · ${designRun.status}` : "Open Design run status not checked yet"}</strong><small>{designRun?.deliverableReady ? "A validated design deliverable is available." : designRun?.status === "succeeded" ? "The run succeeded, but its deliverable is not validated yet." : "This external run continues independently from FRIDAY’s request."}</small>{designRun?.agentMessage && <p>{designRun.agentMessage}</p>}</div><div className="studio-run-actions"><Button type="button" size="sm" variant="outline" disabled={Boolean(designLinkIssue) || Boolean(busyService)} onClick={() => void pollDesign()}><RefreshCw size={14} />Check external run</Button>{designRun && ["queued", "running"].includes(designRun.status) && <Button type="button" size="sm" variant="ghost" disabled={Boolean(designLinkIssue) || Boolean(busyService)} onClick={() => void cancelDesignRun()}><X size={14} />Request run cancellation</Button>}{latestDesignRunCheck && !designRunObservation && <Button type="button" size="sm" variant="ghost" onClick={() => void refresh(latestDesignRunCheck)}><RefreshCw size={14} />Restore status receipt</Button>}</div>{designRun?.previewUrl && <a href={designRun.previewUrl} target="_blank" rel="noopener noreferrer">Open current design preview <ArrowUpRight size={13} /></a>}{designRun?.studioUrl && <a href={designRun.studioUrl} target="_blank" rel="noopener noreferrer">Open Open Design studio <ArrowUpRight size={13} /></a>}</div>}
        </>}
      </article>

      <article className="studio-card studio-motion-card">
        <div className="studio-card-top"><span className="studio-mark studio-mark-motion"><Film size={17} /></span><span className="studio-kind">OPENMOTION</span><span className="studio-connection-state" data-state={exactConnectedMotion ? "connected" : "offline"}>{exactConnectedMotion ? "Connected" : "Not connected"}</span></div>
        <h4>{ownedMotion ? ownedMotion.binding.title : "Make and export motion work"}</h4>
        {ownedMotion ? <p>Linked project · version {ownedMotion.binding.currentVersionNumber ?? ownedMotion.binding.currentVersionId}</p> : <p>Create or link an editable OpenMotion project and keep versioned exports with this folder.</p>}
        {!ownedMotion && <>
          {!motionServers.length && <div className="studio-setup-fields"><small>OpenMotion Cloud uses its official hosted MCP. Sign-in and billing belong to OpenMotion, separately from FRIDAY’s model settings.</small><Button type="button" variant="outline" disabled={!isDesktop || busy} onClick={() => void addOpenMotion()}><Plus size={14} />Add OpenMotion Cloud</Button></div>}
          {motionServers.map(server => <div className="studio-connection-row" key={server.config.id}><span>{server.config.name} · {server.status.state}</span>{server.config.transport === "http" && server.status.state !== "connected" && <McpSignIn server={server} />}{server.status.state !== "connected" && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void report(() => useMcp.getState().connection(server.config.id, true))}>Connect</Button>}</div>)}
          {motionServers.find(server => server.status.state === "connected") && <div className="studio-setup-fields"><label>New project title<Input value={motionTitle} onChange={event => setMotionTitle(event.target.value)} maxLength={100} /></label><label>What should the motion project contain?<Textarea rows={3} value={motionRequirements} onChange={event => setMotionRequirements(event.target.value)} placeholder="Describe the sequence, pacing and on-screen content." /></label><Button type="button" variant="outline" disabled={!isDesktop || Boolean(busyService)} onClick={() => void createMotion()}><Plus size={14} />Create reviewed OpenMotion project</Button></div>}
          {motionCreatedProject && latestMotionCreate && <div className="studio-created-project"><span><strong>{motionCreatedProject.title}</strong><small>{motionCreatedProject.projectId}</small></span><Button type="button" size="sm" variant="outline" disabled={Boolean(busyService)} onClick={() => void inspectMotionProject(motionCreatedProject.projectId, latestMotionCreate.operation.connection.id)}><ShieldCheck size={14} />Inspect and link</Button></div>}
          {motionServers.some(server => server.status.state === "connected") && <div className="studio-setup-fields"><label>Existing OpenMotion project ID<Input value={motionProjectId} onChange={event => setMotionProjectId(event.target.value)} placeholder="Paste the project ID" /></label><Button type="button" variant="outline" disabled={!motionProjectId.trim() || Boolean(busyService)} onClick={() => void inspectMotionProject()}><ShieldCheck size={14} />Inspect before linking</Button></div>}
        </>}
        {ownedMotion && <>
          {motionLinkIssue && <p className="studio-error" role="alert">{motionLinkIssue}</p>}
          {!exactConnectedMotion && <div className="studio-setup-fields"><p className="studio-muted">Reconnect this same OpenMotion connection to continue.</p>{linkedMotionServer && <>{linkedMotionServer.config.transport === "http" && <McpSignIn server={linkedMotionServer} />}<Button type="button" variant="outline" disabled={!isDesktop || busy} onClick={() => void report(() => useMcp.getState().connection(linkedMotionServer.config.id, true))}>Reconnect OpenMotion</Button></>}</div>}
          {exactConnectedMotion && <div className="studio-setup-fields"><label>Link another exact project ID<Input value={motionProjectId} onChange={event => setMotionProjectId(event.target.value)} placeholder="Paste its project ID" /></label><Button type="button" variant="outline" disabled={!motionProjectId.trim() || Boolean(busyService)} onClick={() => void inspectMotionProject()}><ShieldCheck size={14} />Inspect project before linking</Button></div>}
          <details className="studio-edit-details"><summary>Prepare file edits for review</summary><p>OpenMotion edits existing files. Supply the exact project-relative paths and new text; nothing is applied before FRIDAY’s review.</p><label>Files · JSON array<Textarea rows={6} value={editFiles} onChange={event => setEditFiles(event.target.value)} spellCheck={false} /></label><label>Additional requirements · optional<Textarea rows={3} value={editRequirements} onChange={event => setEditRequirements(event.target.value)} /></label>{editError && <p className="studio-error" role="alert">{editError}</p>}<Button type="button" variant="outline" disabled={!exactConnectedMotion || Boolean(motionLinkIssue) || Boolean(busyService)} onClick={() => void editMotion()}><ShieldCheck size={14} />Prepare reviewed edit</Button></details>
          <div className="studio-motion-actions"><Button type="button" variant="outline" disabled={!exactConnectedMotion || Boolean(motionLinkIssue) || Boolean(busyService)} onClick={() => void exportMotion()}><Film size={14} />Request MP4 export</Button><Button type="button" variant="ghost" disabled={!exactConnectedMotion || Boolean(busyService)} onClick={() => void refreshMotionProject()}><RefreshCw size={14} />Refresh project version</Button>{motionJobStart && <Button type="button" variant="ghost" disabled={!exactConnectedMotion || Boolean(motionLinkIssue) || Boolean(busyService)} onClick={() => void pollMotionExport()}><RefreshCw size={14} />Check export</Button>}</div>
          {latestMotionExport && <div className="studio-result" data-state={latestMotionExport.status}><div><strong>{describeEntry(latestMotionExport)}</strong><small>{latestMotionExport.operation.label} · FRIDAY request {latestMotionExport.status}</small>{motionJob && <small>OpenMotion export {motionJob.job.id} · {motionJob.job.state} · {motionJob.job.progress}%</small>}</div>{latestMotionExport.status === "approval" && <Button type="button" size="sm" onClick={() => openReview(latestMotionExport)}><Check size={14} />Review and confirm export</Button>}{latestMotionExport.status === "running" && <Button type="button" size="sm" variant="outline" onClick={() => void cancelNative(latestMotionExport)}><X size={14} />Stop FRIDAY request</Button>}{["completed","uncertain","failed","interrupted"].includes(latestMotionExport.status) && !motionObservation && <Button type="button" size="sm" variant="outline" onClick={() => void refresh(latestMotionExport)}><RefreshCw size={14} />Restore saved receipt</Button>}{motionJob && ["queued", "running", "cancelling"].includes(motionJob.job.state) && <Button type="button" size="sm" variant="ghost" disabled={Boolean(motionLinkIssue) || Boolean(busyService)} onClick={() => void cancelMotionExport()}><X size={14} />Request remote cancel</Button>}</div>}
          {latestMotionExportCheck && !motionJob && <p className="studio-muted">Latest export status is unavailable{motionExportObservation ? ` · FRIDAY check ${motionExportObservation.status}` : " until its saved receipt is restored"}. Check the external export again before using its result.</p>}
          {latestMotionExportCheck && !motionExportObservation && <Button type="button" size="sm" variant="ghost" onClick={() => void refresh(latestMotionExportCheck)}><RefreshCw size={14} />Restore export status receipt</Button>}
          {motionExportState.recoverRequestIds.length > 0 && <Button type="button" size="sm" variant="ghost" disabled={Boolean(busyService)} onClick={() => void restoreExportReceipts()}><RefreshCw size={14} />Restore prior export receipts ({motionExportState.recoverRequestIds.length})</Button>}
          {motionArtifact && <div className="studio-remote-run"><span>Verified remote export · not downloaded to this PC</span><a href={motionArtifact.url} target="_blank" rel="noopener noreferrer">Open short-lived export link <ArrowUpRight size={13} /></a><small>{motionArtifact.filename} · {motionArtifact.mimeType} · {motionArtifact.sizeBytes.toLocaleString()} bytes · SHA-256 {motionArtifact.sha256}</small></div>}
        </>}
      </article>
    </div>

    <section className="studio-connection-help"><header><div><span className="instrument-label">CONNECTIONS</span><h4>Service connections and saved work</h4></div><span>{ready ? `${servers.length} saved` : "Loading…"}</span></header>
      {!ownedDesign && <p>Open Design setup only saves a local MCP entry; FRIDAY does not install the desktop app or its CLI.</p>}
      {!ownedMotion && <p>OpenMotion is a separate account and remote workspace. Its login, model use and export status remain with that service.</p>}
      {currentProjectEntries.length > 0 && <div className="studio-history" aria-label="Creative request history">{currentProjectEntries.slice(0, 8).map(entry => {
        const observation = observations[entry.operation.requestId]
        return <div key={entry.operation.requestId} className="studio-history-row" data-state={entry.status}><span className="studio-history-mark">{entry.status === "approval" ? <ShieldCheck size={14} /> : entry.status === "uncertain" ? <CircleAlert size={14} /> : entry.status === "running" ? <LoaderCircle size={14} /> : <Check size={14} />}</span><span><strong>{entry.operation.label}</strong><small>{entry.service === "design" ? "Open Design" : "OpenMotion"} · {describeEntry(entry)}</small>{observation?.status === "approval" && <small>{observation.preview.heard}</small>}</span><div>{entry.status === "approval" && <Button type="button" size="sm" onClick={() => openReview(entry)}>Review</Button>}{["running","approval","prepared"].includes(entry.status) && <Button type="button" size="sm" variant="ghost" onClick={() => void cancelNative(entry)}>Stop FRIDAY</Button>}{["completed","uncertain","failed","interrupted"].includes(entry.status) && !observation && <Button type="button" size="sm" variant="ghost" onClick={() => void refresh(entry)}>Restore receipt</Button>}{entry.kind === "inspect" && entry.status === "completed" && observation?.status === "completed" && <Button type="button" size="sm" variant="outline" onClick={() => void linkCompletedInspection(entry)}>Link to folder</Button>}</div></div>
      })}</div>}
      {(Boolean(working.length) || Boolean(busyService)) && <p role="status" className="studio-working">{busyService ? "FRIDAY is preparing the selected studio request…" : "Reviewing saved studio work…"}</p>}
    </section>
    <Dialog open={Boolean(review)} onOpenChange={open => { if (!open && !confirming) setReview(null) }}>
      <DialogContent className="studio-review-dialog" showCloseButton={!confirming}>
        <DialogHeader><DialogTitle>Review studio operation</DialogTitle><DialogDescription>This changes or reads work in a separate studio. Confirm only the exact operation shown below. External changes may not support undo.</DialogDescription></DialogHeader>
        {review && <>
          <dl className="studio-review-owner"><div><dt>Folder</dt><dd>{review.entry.operation.projectId}</dd></div><div><dt>Connection</dt><dd>{review.entry.operation.connection.name} · {review.entry.operation.connection.id}</dd></div><div><dt>External project</dt><dd>{review.entry.externalProjectId}</dd></div><div><dt>Request</dt><dd>{review.entry.operation.requestId}</dd></div></dl>
          <div className="studio-review-section"><h4>Heard</h4><p>{review.preview.heard}</p></div>
          <div className="studio-review-section"><h4>Plan</h4><ol>{review.preview.steps.map((step, index) => <li key={index}><span>{step.tier}</span> {step.description}</li>)}</ol></div>
          <div className="studio-review-section"><h4>Exact native tool arguments</h4>{review.preview.pending_tools.map(tool => <div key={tool.id}><strong>{tool.function.name}</strong><pre>{JSON.stringify(tool.function.arguments, null, 2)}</pre></div>)}</div>
          {review.preview.diff !== null && review.preview.diff !== undefined && <div className="studio-review-section"><h4>Native change preview</h4><pre>{review.preview.diff}</pre></div>}
          <details className="studio-review-section"><summary>Captured connection details</summary><pre>{JSON.stringify(review.entry.operation.connection, null, 2)}</pre></details>
          {!reviewIsCurrent && <p className="studio-error" role="alert">This review changed or is no longer pending. Close it, refresh the saved request, and review its current details.</p>}
          {operationError && <p className="studio-error" role="alert">{operationError}</p>}
          <DialogFooter><Button type="button" variant="outline" disabled={confirming} onClick={() => setReview(null)}>Back</Button><Button type="button" disabled={!reviewIsCurrent || confirming || working.includes(review.entry.operation.projectId + ":" + review.entry.service)} onClick={() => void confirmReviewed()}>{confirming ? "Confirming…" : "Confirm operation"}</Button></DialogFooter>
        </>}
      </DialogContent>
    </Dialog>
  </section>
}
