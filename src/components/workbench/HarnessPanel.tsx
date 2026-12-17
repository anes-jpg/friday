import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Archive, ArrowDownToLine, ArrowUpRight, BrainCircuit, Check, CircleAlert, Clock3, FileCode2, FolderOpen, History, LoaderCircle, MessageSquareText, Mic, Plus, RefreshCw, RotateCcw, Search, Send, ShieldAlert, WifiOff, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useFriday } from "@/lib/store"
import { useHarnessWorkspace } from "@/lib/harness-workspace"
import { useHarnessPreferences } from "@/lib/harness-preferences"
import { VoiceContract } from "@/components/voice/VoiceContract"
import { useProjects } from "@/lib/projects"
import { useSettings } from "@/lib/settings"
import { enabledExtensionSurfaces, useExtensions } from "@/lib/extensions"
import { ExtensionSurfaceCards } from "@/components/extensions/ExtensionSurfaceCards"
import { isDesktop } from "@/lib/ipc"
import { HarnessRuntimeSetup } from "./HarnessRuntimeSetup"
import { HarnessRuntimeConfigFields, HarnessRuntimeConfigSummary } from "./HarnessRuntimeConfigFields"
import { canonicalHarnessRuntimeConfig, harnessRuntimeDraft, parseHarnessRuntimeDraft } from "@/lib/harness-runtime-config"
import { HarnessOfficeSetup } from "./HarnessOfficeSetup"
import { HarnessTranscript } from "./HarnessTranscript"
import { harnessVideoDraftIssue, openMotionChatCommand, type CreativeChatBrief } from "@/lib/creative-chat-contract"
import { parseChatArtifactSlash, resolveChatArtifactCommandDraft, stageChatCommandArtifact } from "@/lib/chat-artifacts"
import { exactSlash, slashCommands } from "@/lib/slash-commands"
import { workspaceAction } from "@/lib/workspace-actions"
import { openWorkRecord } from "@/lib/work-navigation"
import { HarnessWorkLinks } from "./HarnessWorkLinks"
import { HarnessHostActions } from "./HarnessHostActions"
import { HarnessTeamBoard } from "./HarnessTeamBoard"
import { HarnessGoalWorkspace } from "./HarnessGoalWorkspace"
import { HarnessGoalInputs } from "./HarnessGoalInputs"
import { dshGoalSessionIdentity } from "@/lib/dsh-goals"
import { isCurrentDshGoalInputContext, loadDshGoalInputContext, type DshGoalInputContext, type DshGoalInputMode } from "@/lib/dsh-goal-inputs"
import { HarnessJobs } from "./HarnessJobs"
import "@/styles/deepseek-harness.css"
import { DSH_CAPABILITIES, DSH_PROMPT_LIMIT, appendDshPromptContext, archiveDshSession, createDshSession, dshQuestionAnswers, dshRuntimeMatchesSession, getDshEvents, getDshPendingRequests, getDshSessionEvents, getDshStatus, getDshUserQuestions, listDshSessions, promptDshSession, rejectDshApproval, respondDshUserQuestion, resumeDshSession, stopDsh, updateDshSession, waitDshSession, type DshQuestionAnswer, type DshRequest, type DshSession, type DshSessionStatus, type DshUserQuestion } from "@/lib/dsh-harness"

type BusyAction = "create" | "rename" | "archive" | "send" | "resume" | "wait" | "reject" | "voice" | null

const statusLabels: Record<DshSessionStatus, string> = {
  created: "New",
  idle: "Ready",
  running: "Working",
  awaiting_approval: "Needs review",
  awaiting_input: "Needs input",
  completed: "Finished",
  failed: "Failed",
  stopped: "Stopped",
  archived: "Archived",
}

function approvalSessionId(request: DshRequest): string | null {
  if (typeof request.params !== "object" || request.params === null) return null
  const value = (request.params as { sessionId?: unknown }).sessionId
  return typeof value === "string" ? value : null
}

function approvalReason(request: DshRequest): string {
  if (typeof request.params !== "object" || request.params === null) return "The Harness requested a decision before continuing."
  const reason = (request.params as { reason?: unknown }).reason
  return typeof reason === "string" && reason.trim() ? reason : "The Harness requested a decision before continuing."
}

function formatTime(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "Time unavailable"
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(timestamp))
}

function projectName(session: DshSession, projects: ReturnType<typeof useProjects.getState>["projects"]): string {
  if (!session.projectId) return "Personal workspace"
  return projects.find(project => project.id === session.projectId)?.name || "Folder unavailable"
}

function HarnessExtensionSurfaces() {
  const packages = useExtensions(state => state.packages)
  const surfaces = enabledExtensionSurfaces(packages, "workbench")
  return <ExtensionSurfaceCards cards={surfaces} label="Enabled workspace widgets" />
}

function HarnessQuestion({ request, onRespond }: { request: DshUserQuestion; onRespond: (request: DshUserQuestion, answers: DshQuestionAnswer[] | null) => Promise<void> }) {
  const [draft, setDraft] = useState<Record<string, { selected: string[]; custom: string }>>({})
  const [answering, setAnswering] = useState(false)
  const [failure, setFailure] = useState("")
  const complete = request.questions.every(question => Boolean(draft[question.id]?.selected.length || draft[question.id]?.custom.trim()))

  async function respond(answers: DshQuestionAnswer[] | null) {
    setAnswering(true)
    setFailure("")
    try { await onRespond(request, answers) }
    catch (error) { setFailure(String(error)) }
    finally { setAnswering(false) }
  }

  return <form className="dsh-question-card" aria-label="Harness needs your input" onSubmit={event => { event.preventDefault(); if (complete) void respond(dshQuestionAnswers(request.questions, draft)) }}>
    <header><MessageSquareText size={16} aria-hidden="true" /><strong>Your input is needed</strong></header>
    {request.questions.map((question, index) => <fieldset key={question.id} disabled={answering}>
      <legend>{question.header && <small>{question.header}</small>}{question.question}</legend>
      {question.detail && <div className="dsh-question-detail">{question.detail}</div>}
      {question.intent?.kind === "approval" && <p className="dsh-question-policy">Access grants need a complete FRIDAY change preview and recovery record. You can reject or dismiss this request.</p>}
      {question.intent?.kind === "plan-review" && <p className="dsh-question-policy">This answers the plan review. Actions still require FRIDAY’s separate review.</p>}
      {question.options.map(option => {
        const blocked = question.intent?.kind === "approval" && question.intent.reject !== option.label
        return <label className="dsh-question-option" key={option.label} data-disabled={blocked}>
          <input type={question.multiSelect ? "checkbox" : "radio"} name={`dsh-question-${request.runtimeId}-${request.rpcId.kind}:${request.rpcId.value}-${index}`} checked={draft[question.id]?.selected.includes(option.label) || false} disabled={blocked || answering} onChange={() => setDraft(previous => {
            const current = previous[question.id] || { selected: [], custom: "" }
            const selected = question.multiSelect ? current.selected.includes(option.label) ? current.selected.filter(label => label !== option.label) : [...current.selected, option.label] : [option.label]
            return { ...previous, [question.id]: { selected, custom: question.multiSelect ? current.custom : "" } }
          })} />
          <span><strong>{option.label}</strong>{option.description && <small>{option.description}</small>}{blocked && <small>Requires action review</small>}</span>
        </label>
      })}
      {question.intent?.kind !== "approval" && <label className="dsh-field">{question.options.length ? "Your own answer" : "Your answer"}<Textarea rows={2} maxLength={8000} value={draft[question.id]?.custom || ""} onChange={event => {
        const custom = event.target.value
        setDraft(previous => ({ ...previous, [question.id]: { selected: !question.multiSelect && custom.trim() ? [] : (previous[question.id]?.selected || []), custom } }))
      }} /></label>}
    </fieldset>)}
    {failure && <p className="dsh-error" role="alert">{failure}</p>}
    <footer><Button type="button" size="sm" variant="ghost" disabled={answering} onClick={() => void respond(null)}>Dismiss request</Button><Button type="submit" size="sm" variant="primary" disabled={answering || !complete}>{answering ? "Sending…" : "Send answers"}<Send size={14} /></Button></footer>
  </form>
}

export function HarnessPanel() {
  const [motionCommandRequest, setMotionCommandRequest] = useState<CreativeChatBrief>()
  const queryClient = useQueryClient()
  const projects = useProjects(state => state.projects)
  const activeProjectId = useProjects(state => state.activeId)
  const settings = useSettings(state => state.saved)
  const fridayTab = useFriday(state => state.tab)
  const selectedSessionId = useHarnessWorkspace(state => state.selectedSessionId)
  const setSelectedSessionId = useHarnessWorkspace(state => state.selectSession)
  const voiceTarget = useHarnessWorkspace(state => state.voiceTarget)
  const showArchivedSessions = useHarnessPreferences(state => state.preferences.showArchivedSessions)
  const rememberLastSession = useHarnessPreferences(state => state.preferences.rememberLastSession)
  const lastSelectedSessionId = useHarnessPreferences(state => state.preferences.lastSelectedSessionId)
  const activityLimit = useHarnessPreferences(state => state.preferences.activityLimit)
  const runtimeConfigRecovery = useHarnessPreferences(state => state.runtimeConfigRecovery)
  const updateHarnessPreferences = useHarnessPreferences(state => state.update)
  const voiceOwner = useFriday(state => state.utteranceOwner)
  const voiceOrb = useFriday(state => state.orb)
  const [search, setSearch] = useState("")
  const [creating, setCreating] = useState(false)
  const [draftName, setDraftName] = useState("Quick work")
  const [draftProjectId, setDraftProjectId] = useState<string>("")
  const [draftProviderId, setDraftProviderId] = useState(settings.activeProfileId)
  const [draftRuntimeConfig, setDraftRuntimeConfig] = useState(() => harnessRuntimeDraft(null))
  const draftRuntimeValidation = parseHarnessRuntimeDraft(draftRuntimeConfig)
  const [prompt, setPrompt] = useState("")
  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState("")
  const [confirmArchive, setConfirmArchive] = useState(false)
  const [busy, setBusy] = useState<BusyAction>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [stopping, setStopping] = useState(false)
  const [inputScope, setInputScope] = useState<{ context: DshGoalInputContext | null; mode: DshGoalInputMode }>({ context: null, mode: "followup" })
  const acceptInputContext = useCallback((context: DshGoalInputContext | null, mode: DshGoalInputMode) => setInputScope({ context, mode }), [])
  // Keep async receipts attached to the session that initiated them. A ref is
  // used instead of the render value so a late native response cannot paint a
  // success or error beside a different session after a refresh.
  const selectedSessionRef = useRef<string | null>(selectedSessionId)

  const runtime = useQuery({
    queryKey: ["dsh-status"],
    queryFn: getDshStatus,
    enabled: isDesktop,
    refetchInterval: 2500,
    refetchIntervalInBackground: false,
  })
  const connected = Boolean(runtime.data?.running && runtime.data.initialized)
  const runtimeEvents = useQuery({
    queryKey: ["dsh-events"],
    queryFn: getDshEvents,
    enabled: isDesktop && Boolean(runtime.data?.running),
    refetchInterval: 1800,
    refetchIntervalInBackground: false,
  })
  const sessions = useQuery({
    queryKey: ["dsh-sessions"],
    queryFn: () => listDshSessions(undefined, 500),
    enabled: isDesktop,
    refetchInterval: connected ? 1800 : 10000,
    refetchIntervalInBackground: false,
  })
  const selectedSession = sessions.data?.find(session => session.id === selectedSessionId)
  // A context read can finish after selection, a send, or further typing. Read
  // the current draft at completion, never the callback's captured render.
  const draftStateRef = useRef({ session: selectedSession, prompt, busy, inputKind: null as string | null })
  const sessionConnected = dshRuntimeMatchesSession(runtime.data, selectedSession)
  const inputContext = selectedSession && isCurrentDshGoalInputContext(inputScope.context, selectedSession, runtime.data) ? inputScope.context : null
  draftStateRef.current = { session: selectedSession, prompt, busy, inputKind: inputContext?.kind || null }
  const events = useQuery({
    queryKey: ["dsh-session-events", selectedSession?.id, selectedSession?.projectId],
    queryFn: () => selectedSession ? getDshSessionEvents(selectedSession.id, selectedSession.projectId, 0, 200) : Promise.resolve([]),
    enabled: isDesktop && Boolean(selectedSession),
    refetchInterval: connected ? 1800 : false,
    refetchIntervalInBackground: false,
  })
  const approvals = useQuery({
    queryKey: ["dsh-approvals"],
    queryFn: getDshPendingRequests,
    enabled: isDesktop && Boolean(runtime.data?.running),
    refetchInterval: 1200,
    refetchIntervalInBackground: false,
  })
  const questions = useQuery({
    queryKey: ["dsh-questions"],
    queryFn: getDshUserQuestions,
    enabled: isDesktop && connected,
    refetchInterval: 1200,
    refetchIntervalInBackground: false,
  })

  const visibleSessions = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase()
    return (sessions.data || []).filter(session => {
      if (!showArchivedSessions && session.status === "archived") return false
      if (!needle) return true
      const folder = projectName(session, projects)
      return `${session.name} ${folder} ${session.model} ${session.status}`.toLocaleLowerCase().includes(needle)
    })
  }, [showArchivedSessions, projects, search, sessions.data])

  useEffect(() => {
    selectedSessionRef.current = selectedSessionId
    setPrompt("")
  }, [selectedSessionId])

  useEffect(() => {
    if (!sessions.data?.length) return
    if (selectedSessionId && sessions.data.some(session => session.id === selectedSessionId && (showArchivedSessions || session.status !== "archived"))) return
    const remembered = rememberLastSession
      ? sessions.data.find(session => session.id === lastSelectedSessionId && (showArchivedSessions || session.status !== "archived"))
      : undefined
    const initial = remembered || sessions.data.find(session => session.status !== "archived") || sessions.data[0]
    setSelectedSessionId(initial.id)
  }, [lastSelectedSessionId, rememberLastSession, selectedSessionId, sessions.data, setSelectedSessionId, showArchivedSessions])

  useEffect(() => {
    if (!rememberLastSession || !selectedSessionId || !sessions.data?.some(session => session.id === selectedSessionId && (showArchivedSessions || session.status !== "archived"))) return
    if (lastSelectedSessionId !== selectedSessionId) updateHarnessPreferences({ lastSelectedSessionId: selectedSessionId })
  }, [lastSelectedSessionId, rememberLastSession, selectedSessionId, sessions.data, showArchivedSessions, updateHarnessPreferences])

  function setSessionNotice(sessionId: string | null, value: string): void {
    if (sessionId === null || selectedSessionRef.current === sessionId) setNotice(value)
  }

  function setSessionError(sessionId: string | null, value: string): void {
    if (sessionId === null || selectedSessionRef.current === sessionId) setError(value)
  }

  function useLinkedWorkInDraft(sessionId: string, projectId: string | null, text: string): boolean {
    const current = draftStateRef.current
    if (current.session?.id !== sessionId || current.session.projectId !== projectId
      || current.session.status === "archived" || current.busy !== null) return false
    try {
      const next = appendDshPromptContext(current.prompt, text)
      draftStateRef.current = { ...current, prompt: next }
      setPrompt(next)
      setNotice("Linked work added to the draft. Review it before sending.")
      document.getElementById("dsh-prompt")?.focus()
      return true
    } catch (failure) {
      setError(String(failure))
      return false
    }
  }

  function useVideoWorkInDraft(sessionId: string, projectId: string | null, text: string): boolean {
    const issue = harnessVideoDraftIssue(draftStateRef.current.inputKind)
    if (issue) { setSessionError(sessionId, issue); return false }
    return useLinkedWorkInDraft(sessionId, projectId, text)
  }

  const activeProject = projects.find(project => project.id === activeProjectId)
  const activeProviderId = activeProject?.providerId || settings.activeProfileId
  const activeProvider = settings.profiles.find(profile => profile.id === activeProviderId)
  const sessionProvider = selectedSession && settings.profiles.find(profile => profile.id === selectedSession.provider)
  const createProvider = settings.profiles.find(profile => profile.id === draftProviderId)
  const selectedPending = approvals.data?.filter(request => {
    if (!selectedSession) return true
    return approvalSessionId(request) === selectedSession.sdkSessionId
  }) || []

  function showCreateForm() {
    setError("")
    setNotice("")
    setDraftName("Quick work")
    const capturedPreferences = useHarnessPreferences.getState().preferences
    setDraftRuntimeConfig(harnessRuntimeDraft(capturedPreferences.defaultRuntimeConfig))
    const preferredWorkspace = capturedPreferences.defaultWorkspace
    const preferredProject = preferredWorkspace === "active"
      ? activeProject?.rootPath ? activeProject : undefined
      : preferredWorkspace === "personal" ? undefined
        : projects.find(project => project.id === preferredWorkspace && project.rootPath)
    setDraftProjectId(preferredWorkspace === "personal" ? "" : (preferredProject || (preferredWorkspace !== "active" && activeProject?.rootPath ? activeProject : undefined))?.id || "")
    const preferredProviderId = capturedPreferences.defaultProviderProfileId
    setDraftProviderId(settings.profiles.some(profile => profile.id === preferredProviderId) ? preferredProviderId || activeProviderId : activeProviderId)
    setCreating(true)
    setRenaming(false)
  }

  async function refreshAll() {
    setError("")
    await Promise.all([
      runtime.refetch(),
      sessions.refetch(),
      events.refetch(),
      approvals.refetch(),
      runtimeEvents.refetch(),
      queryClient.invalidateQueries({ queryKey: ["dsh-session-messages"] }),
      queryClient.invalidateQueries({ queryKey: ["dsh-work-links"] }),
      queryClient.invalidateQueries({ queryKey: ["dsh-work-candidates"] }),
      ...(connected ? [questions.refetch()] : []),
    ])
  }

  async function createSession(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!createProvider || !createProvider.model.trim()) {
      setError("Choose a saved provider with an exact model ID before creating a session.")
      return
    }
    const runtimeValidation = parseHarnessRuntimeDraft(draftRuntimeConfig)
    if (!runtimeValidation.ok) { setError(runtimeValidation.issue); return }
    setBusy("create")
    setError("")
    setNotice("")
    try {
      const created = await createDshSession({
        projectId: draftProjectId || null,
        name: draftName.trim() || "Quick work",
        provider: createProvider.id,
        model: createProvider.model,
        runtimeConfig: canonicalHarnessRuntimeConfig(runtimeValidation.config),
      })
      await queryClient.invalidateQueries({ queryKey: ["dsh-sessions"] })
      await sessions.refetch()
      setSelectedSessionId(created.id)
      setCreating(false)
      setNotice("Session saved to this FRIDAY workspace.")
    } catch (failure) {
      setError(String(failure))
    } finally {
      setBusy(null)
    }
  }

  async function renameSession(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedSession || !renameValue.trim()) return
    const operationSessionId = selectedSession.id
    setBusy("rename")
    setError("")
    try {
      await updateDshSession(selectedSession.id, selectedSession.projectId, renameValue.trim(), selectedSession.revision)
      await queryClient.invalidateQueries({ queryKey: ["dsh-sessions"] })
      await sessions.refetch()
      setRenaming(false)
      setSessionNotice(operationSessionId, "Session renamed.")
    } catch (failure) {
      setSessionError(operationSessionId, String(failure))
    } finally {
      setBusy(null)
    }
  }

  async function archiveSession() {
    if (!selectedSession) return
    const operationSessionId = selectedSession.id
    setBusy("archive")
    setError("")
    try {
      const archived = await archiveDshSession(selectedSession.id, selectedSession.projectId, selectedSession.revision)
      await queryClient.invalidateQueries({ queryKey: ["dsh-sessions"] })
      await sessions.refetch()
      setSelectedSessionId(archived.id)
      setConfirmArchive(false)
      updateHarnessPreferences({ showArchivedSessions: true })
      setSessionNotice(operationSessionId, "Session archived. Its history remains available.")
    } catch (failure) {
      setSessionError(operationSessionId, String(failure))
    } finally {
      setBusy(null)
    }
  }

  async function sendPrompt(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedSession || !prompt.trim() || !sessionConnected || !runtime.data?.runtimeId || selectedSession.status === "archived") return
    const operationSessionId = selectedSession.id
    const operationProjectId = selectedSession.projectId
    const operationPrompt = prompt.trim()
    const operationRuntimeId = runtime.data.runtimeId
    const operationSession = { ...selectedSession }, operationRuntime = { ...runtime.data }
    setBusy("send")
    setError("")
    setNotice("")
    try {
      const destination = await loadDshGoalInputContext(operationSession, operationRuntime)
      if (destination.kind !== "independent" || selectedSessionRef.current !== operationSessionId) throw new Error("This session is owned by a goal or its destination changed. The independent prompt draft was kept. Use its explicit goal-input controls when available.")
      const conversation = { kind: "harness" as const, id: operationSession.id, projectId: operationSession.projectId, root: operationSession.root }
      const motionBrief = openMotionChatCommand(operationPrompt)
      if (motionBrief !== null) {
        setMotionCommandRequest({ id: crypto.randomUUID(), conversationId: operationSessionId, text: motionBrief })
        if (draftStateRef.current.prompt.trim() === operationPrompt) setPrompt("")
        setSessionNotice(operationSessionId, "Video brief opened in this conversation. Review it before preparing an OpenMotion action.")
        return
      }
      const commands = slashCommands(useExtensions.getState().packages)
      const command = exactSlash(commands, operationPrompt)
      if (command?.action.kind === "workspace") {
        const target = workspaceAction(command.action.actionId)
        if (!target || target.scope !== "global" || target.entry !== "navigate") throw new Error("This workspace action is no longer available.")
        openWorkRecord("", target.view)
        if (draftStateRef.current.prompt.trim() === operationPrompt) setPrompt(resolveChatArtifactCommandDraft(operationPrompt, false).nextDraft)
        return
      }
      const artifact = parseChatArtifactSlash(operationPrompt, commands)
      if (artifact) {
        stageChatCommandArtifact(conversation, artifact.command, artifact.brief)
        if (draftStateRef.current.prompt.trim() === operationPrompt) setPrompt("")
        setSessionNotice(operationSessionId, "Temporary artifact staged in this conversation. Open it, save it to the workspace, or export it when ready.")
        return
      }
      await promptDshSession(operationSessionId, operationProjectId, operationPrompt, operationRuntimeId)
      if (selectedSessionRef.current === operationSessionId && draftStateRef.current.prompt.trim() === operationPrompt) setPrompt("")
      setSessionNotice(operationSessionId, "Prompt queued. This receipt does not mean the work is finished; follow the live status and event history here.")
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["dsh-session-events", operationSessionId] }),
        queryClient.invalidateQueries({ queryKey: ["dsh-sessions"] }),
        runtime.refetch(),
      ])
      await Promise.all([sessions.refetch(), events.refetch()])
    } catch (failure) {
      setSessionError(operationSessionId, String(failure))
    } finally {
      setBusy(null)
    }
  }

  async function resumeSession() {
    if (!selectedSession || !sessionConnected || selectedSession.status === "archived") return
    const operationSessionId = selectedSession.id
    const operationProjectId = selectedSession.projectId
    setBusy("resume")
    setError("")
    setNotice("")
    try {
      await resumeDshSession(operationSessionId, operationProjectId)
      setSessionNotice(operationSessionId, "Session resumed. Check its status and activity below.")
      await Promise.all([runtime.refetch(), sessions.refetch(), events.refetch()])
    } catch (failure) {
      setSessionError(operationSessionId, String(failure))
    } finally {
      setBusy(null)
    }
  }

  async function waitForSession() {
    if (!selectedSession || !sessionConnected || !["running", "awaiting_approval", "awaiting_input"].includes(selectedSession.status)) return
    const operationSessionId = selectedSession.id
    const operationProjectId = selectedSession.projectId
    setBusy("wait")
    setError("")
    setNotice("")
    try {
      await waitDshSession(operationSessionId, operationProjectId)
      setSessionNotice(operationSessionId, "The Harness wait request returned. Review the updated session state and activity below.")
      await Promise.all([runtime.refetch(), sessions.refetch(), events.refetch()])
    } catch (failure) {
      setSessionError(operationSessionId, String(failure))
    } finally {
      setBusy(null)
    }
  }

  async function rejectApproval(request: DshRequest) {
    const operationSessionId = selectedSession?.id || null
    setBusy("reject")
    setError("")
    try {
      await rejectDshApproval(request)
      await approvals.refetch()
      setSessionNotice(operationSessionId, "Harness request rejected.")
    } catch (failure) {
      setSessionError(operationSessionId, String(failure))
    } finally {
      setBusy(null)
    }
  }

  async function answerQuestion(request: DshUserQuestion, answers: DshQuestionAnswer[] | null) {
    if (selectedSessionRef.current !== request.fridaySessionId) throw new Error("Select this question’s session before answering.")
    try {
      await respondDshUserQuestion(request, answers)
      setSessionNotice(request.fridaySessionId, answers ? "Answer sent to this session." : "Question dismissed.")
    } finally {
      await Promise.all([questions.refetch(), sessions.refetch(), events.refetch()])
    }
  }

  async function stopRuntime() {
    const operationRuntimeId = runtime.data?.runtimeId
    if (!operationRuntimeId) { setError("Refresh the runtime status before stopping this Harness generation."); return }
    setStopping(true)
    setError("")
    try {
      await stopDsh(operationRuntimeId)
      await Promise.all([runtime.refetch(), sessions.refetch()])
      queryClient.removeQueries({ queryKey: ["dsh-questions"] })
      queryClient.removeQueries({ queryKey: ["dsh-approvals"] })
      setNotice("Harness runtime stopped. Saved session records remain available.")
    } catch (failure) { setError(String(failure)) }
    finally { setStopping(false) }
  }

  function selectSession(sessionId: string) {
    if (busy !== null || sessionId === selectedSessionId) return
    setSelectedSessionId(sessionId)
    setCreating(false)
    setRenaming(false)
    setConfirmArchive(false)
    setError("")
    setNotice("")
  }

  const lastEvents = (events.data || []).slice(-activityLimit).reverse()
  const busyLabel = busy === "create" ? "Creating session…" : busy === "rename" ? "Saving name…" : busy === "archive" ? "Archiving session…" : busy === "send" ? "Queueing prompt…" : busy === "resume" ? "Resuming…" : busy === "wait" ? "Waiting for work…" : busy === "reject" ? "Rejecting request…" : ""

  return <div className="wb-panel-stack dsh-workspace" data-testid="dsh-harness-panel" data-runtime-connected={connected ? "true" : "false"}>
    <header className="dsh-workspace-heading">
      <div className="dsh-workspace-heading-copy">
        <span className="instrument-label">DeepSeek Harness · SDK</span>
        <h2>Work, in context.</h2>
        <p>Durable sessions belong to your folders. FRIDAY checks that binding before sending each request.</p>
      </div>
      <div className="dsh-heading-actions">
        <span className="dsh-runtime-chip" data-running={connected ? "true" : "false"}>
          {connected ? <BrainCircuit size={14} aria-hidden="true" /> : <WifiOff size={14} aria-hidden="true" />}
          {connected ? `Connected · ${runtime.data?.profile || "SDK"}` : runtime.data?.running ? "Initializing" : "Runtime offline"}
        </span>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Refresh Harness workspace" title="Refresh" onClick={() => void refreshAll()}><RefreshCw size={14} /></Button>
        {runtime.data?.profile && <Button type="button" variant="outline" size="sm" disabled={stopping} title="Stop the Harness runtime and its active work in all sessions" onClick={() => void stopRuntime()}>{stopping ? "Stopping…" : "Stop runtime"}</Button>}
      </div>
    </header>

    {runtime.data?.cwd && <div className="dsh-runtime-root" title={runtime.data.cwd}><FolderOpen size={13} aria-hidden="true" /><span>{runtime.data.cwd}</span></div>}
    {!isDesktop && <div className="dsh-notice" role="status"><WifiOff size={15} aria-hidden="true" /><span>Harness sessions open in the Windows app. Browser preview is read-only and does not invent sessions.</span></div>}
    {isDesktop && <HarnessRuntimeSetup session={selectedSession} runtime={runtime.data} onChange={refreshAll} onCreateSession={showCreateForm} />}
    {isDesktop && <HarnessOfficeSetup />}
    {runtime.isError && <p className="dsh-error" role="alert">Runtime status unavailable: {runtime.error.message}</p>}
    {sessions.isError && <p className="dsh-error" role="alert">Saved sessions could not be loaded: {sessions.error.message}</p>}
    {error && <p className="dsh-error" role="alert">{error}</p>}
    {notice && <p className="dsh-notice" role="status">{notice}</p>}
    {busyLabel && <p className="dsh-busy" role="status" aria-busy="true"><LoaderCircle size={14} aria-hidden="true" />{busyLabel}</p>}

    {runtime.data?.diagnostics.length ? <details className="dsh-diagnostics"><summary><CircleAlert size={14} aria-hidden="true" /> Runtime diagnostics <span>{runtime.data.diagnostics.length}</span></summary><ul>{runtime.data.diagnostics.slice(-6).reverse().map((line, index) => <li key={`${index}-${line}`}>{line}</li>)}</ul></details> : null}

    <div className="dsh-session-layout">
      <aside className="dsh-session-rail" aria-label="Harness sessions">
        <div className="dsh-rail-heading"><div><span className="instrument-label">Your work</span><strong>Sessions</strong></div><Button type="button" size="icon-sm" variant="outline" aria-label="Create a new Harness session" title="New session" onClick={showCreateForm}><Plus size={15} /></Button></div>
        <label className="dsh-search"><Search size={14} aria-hidden="true" /><input value={search} onChange={event => setSearch(event.target.value)} aria-label="Search sessions" placeholder="Find a session" /></label>
        <div className="dsh-rail-tools"><span>{visibleSessions.length} shown</span><button type="button" aria-pressed={showArchivedSessions} onClick={() => updateHarnessPreferences({ showArchivedSessions: !showArchivedSessions })}>{showArchivedSessions ? "Hide archived" : "Show archived"}</button></div>
        <div className="dsh-session-list">
          {sessions.isLoading && <p className="dsh-empty"><LoaderCircle size={14} /> Loading saved sessions…</p>}
          {!sessions.isLoading && visibleSessions.length === 0 && <div className="dsh-empty"><MessageSquareText size={18} aria-hidden="true" /><p>{search ? "No sessions match this search." : "No sessions yet. Start with a quick task or a project folder."}</p><Button type="button" size="sm" variant="outline" onClick={showCreateForm}><Plus size={14} /> New session</Button></div>}
          {visibleSessions.map(session => <button type="button" key={session.id} className="dsh-session-row" data-selected={selectedSessionId === session.id} data-status={session.status} aria-busy={session.status === "running"} aria-current={selectedSessionId === session.id ? "page" : undefined} onClick={() => selectSession(session.id)}>
            <span className="dsh-session-row-icon" aria-hidden="true">{session.status === "running" ? <LoaderCircle size={15} /> : session.status === "failed" ? <CircleAlert size={15} /> : session.status === "archived" ? <Archive size={14} /> : <MessageSquareText size={15} />}</span>
            <span className="dsh-session-row-copy"><strong>{session.name}</strong><small>{projectName(session, projects)}</small><span><b>{statusLabels[session.status]}</b><i>·</i>{session.model}</span></span>
            <time dateTime={new Date(session.updatedAt).toISOString()}>{formatTime(session.updatedAt)}</time>
          </button>)}
        </div>

        <details className="dsh-capability-board">
          <summary><span><ShieldAlert size={14} aria-hidden="true" /> Capability map</span><small>FRIDAY and Harness status</small></summary>
          <div className="dsh-capability-table" role="table" aria-label="FRIDAY and Harness capability status">
            <div className="dsh-capability-table-head" role="row"><span role="columnheader">Workflow</span><span role="columnheader">FRIDAY</span><span role="columnheader">Harness</span></div>
            {DSH_CAPABILITIES.map(item => <div className="dsh-capability-row" role="row" key={item.area}>
              <div role="cell"><strong>{item.area}</strong><small>{item.provenance}</small></div>
              <span role="cell" className="dsh-level" data-level={item.friday}>{item.friday}</span>
              <span role="cell" className="dsh-level" data-level={item.harness}>{item.harness}</span>
            </div>)}
          </div>
          <p>“Real” describes a verified FRIDAY workflow. It does not mean that the same feature is available inside a Harness session.</p>
        </details>
      </aside>

      <main className="dsh-session-detail" aria-label="Selected Harness session">
        <HarnessExtensionSurfaces />
        {creating ? <form className="dsh-create-session" onSubmit={event => void createSession(event)}>
          <div className="dsh-detail-kicker"><span className="dsh-step-mark"><Plus size={14} /></span><span className="instrument-label">New session</span></div>
          <h3>A fresh place to work.</h3>
          <p>Keep this quick work personal, or bind it to a project folder so every request stays in that context.</p>
          <label className="dsh-field">Session name<Input value={draftName} onChange={event => setDraftName(event.target.value)} maxLength={120} autoFocus placeholder="e.g. Plan my week" /></label>
          <label className="dsh-field">Workspace<select value={draftProjectId} onChange={event => setDraftProjectId(event.target.value)}>
            <option value="">Personal workspace · runtime folder</option>
            {projects.map(project => <option key={project.id} value={project.id} disabled={!project.rootPath}>{project.name}{project.rootPath ? ` · ${project.rootPath}` : " · add a folder in Project settings"}</option>)}
          </select></label>
          <label className="dsh-field">Saved provider<select value={draftProviderId} onChange={event => setDraftProviderId(event.target.value)}>
            {settings.profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name} · {profile.model || "model missing"}</option>)}
          </select></label>
          {createProvider && <div className="dsh-provider-proof"><span>Model ID</span><code>{createProvider.model || "Not configured"}</code><span>Startup uses this saved endpoint, API mode and exact model. Credentials stay in the native runtime.</span></div>}
          <div className="harness-runtime-draft-heading"><h4>Working limits</h4><p>Captured from your defaults when this draft opened. These limits stay with the saved conversation.</p></div>
          {runtimeConfigRecovery && <p className="dsh-notice" role="status">{runtimeConfigRecovery.message}</p>}
          <HarnessRuntimeConfigFields draft={draftRuntimeConfig} onChange={setDraftRuntimeConfig} disabled={busy !== null} />
          <div className="dsh-create-foot"><Button type="button" variant="ghost" onClick={() => setCreating(false)}>Cancel</Button><Button type="submit" variant="primary" disabled={busy !== null || !isDesktop || !draftName.trim() || !createProvider?.model.trim() || !draftRuntimeValidation.ok}>{busy === "create" ? "Creating…" : "Create session"}<ArrowUpRight size={14} /></Button></div>
        </form> : selectedSession ? <>
          <div className="dsh-session-titlebar">
            <div className="dsh-detail-kicker"><span className="dsh-step-mark"><MessageSquareText size={14} /></span><span className="instrument-label">{projectName(selectedSession, projects)}</span></div>
            {!renaming && <div className="dsh-session-controls"><Button type="button" variant="ghost" size="icon-sm" aria-label="Rename session" title="Rename session" disabled={busy !== null} onClick={() => { setRenameValue(selectedSession.name); setRenaming(true) }}><ArrowDownToLine size={14} /></Button><Button type="button" variant="ghost" size="icon-sm" aria-label="Archive session" title="Archive session" disabled={busy !== null || selectedSession.status === "archived"} onClick={() => setConfirmArchive(true)}><Archive size={14} /></Button></div>}
          </div>
          {renaming ? <form className="dsh-rename-form" onSubmit={event => void renameSession(event)}><label className="sr-only" htmlFor="dsh-rename">Session name</label><Input id="dsh-rename" value={renameValue} onChange={event => setRenameValue(event.target.value)} maxLength={120} autoFocus /><Button type="submit" size="sm" variant="primary" disabled={busy !== null || !renameValue.trim()}><Check size={14} /> Save</Button><Button type="button" size="sm" variant="ghost" onClick={() => setRenaming(false)}>Cancel</Button></form> : <h3 className="dsh-session-title">{selectedSession.name}</h3>}
          <div className="dsh-session-meta">
            <span className="dsh-session-status" data-status={selectedSession.status}>{selectedSession.status === "running" ? <LoaderCircle size={13} aria-hidden="true" /> : selectedSession.status === "failed" ? <CircleAlert size={13} aria-hidden="true" /> : <Clock3 size={13} aria-hidden="true" />}{statusLabels[selectedSession.status]}</span>
            <span title={selectedSession.root || undefined}><FolderOpen size={13} aria-hidden="true" />{selectedSession.root || "Personal workspace"}</span>
            <span><BrainCircuit size={13} aria-hidden="true" />{sessionProvider?.name || selectedSession.provider} · {selectedSession.model}</span>
          </div>
          <HarnessRuntimeConfigSummary config={selectedSession.runtimeConfig} />

          {!sessionConnected && selectedSession.status !== "archived" && <div className="dsh-connection-note"><WifiOff size={15} aria-hidden="true" /><div><strong>{connected ? "This session uses another runtime configuration." : "Runtime is not connected."}</strong><p>{connected ? "Stop the active runtime above, then start this session with its saved provider, exact model and working limits." : "Use the runtime controls above to install or repair the pinned runtime, then start this saved session. Prompt, resume and wait become available after connection."}</p></div></div>}
          {selectedSession.status === "archived" && <div className="dsh-connection-note"><Archive size={15} aria-hidden="true" /><div><strong>Archived session</strong><p>History stays in this workspace. Archived sessions cannot receive work.</p></div></div>}

          {confirmArchive && <div className="dsh-archive-confirm" role="group" aria-label="Confirm archive session"><div><strong>Archive this session?</strong><p>Its history will remain available. The session cannot receive new prompts.</p></div><div><Button type="button" variant="ghost" size="sm" onClick={() => setConfirmArchive(false)}>Keep it</Button><Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => void archiveSession()}>{busy === "archive" ? "Archiving…" : "Archive session"}</Button></div></div>}

          {selectedPending.length > 0 && <section className="dsh-approval-stack" aria-label="Pending Harness decisions"><header><ShieldAlert size={15} aria-hidden="true" /><strong>Needs a decision</strong><span>{selectedPending.length}</span></header><p>The SDK request does not contain the complete change preview and undo receipt FRIDAY requires. It cannot be approved here.</p>{selectedPending.map(request => <article key={`${request.runtimeId}-${request.requestId.kind}:${request.requestId.value}`}><div><strong>{request.method}</strong><p>{approvalReason(request)}</p></div><Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => void rejectApproval(request)}><X size={14} /> Reject</Button></article>)}</section>}

          {connected && questions.isError && <p className="dsh-error" role="alert">Questions could not be loaded: {questions.error.message}</p>}
          {connected && selectedSession.status !== "archived" && questions.data?.filter(question => question.fridaySessionId === selectedSession.id && question.projectId === selectedSession.projectId).map(question => <HarnessQuestion key={`${question.runtimeId}-${question.rpcId.kind}:${question.rpcId.value}-${question.requestId}`} request={question} onRespond={answerQuestion} />)}

          <HarnessHostActions key={`native-actions:${selectedSession.id}`} session={selectedSession} runtime={runtime.data} />

          <HarnessGoalWorkspace key={`goals:${selectedSession.id}`} session={selectedSession} runtime={runtime.data} />
          <HarnessTeamBoard key={`team-board:${selectedSession.id}`} session={selectedSession} runtime={runtime.data} />

          <HarnessJobs key={`jobs:${selectedSession.id}`} session={selectedSession} runtime={runtime.data} />

          <HarnessTranscript key={`conversation:${selectedSession.id}`} session={selectedSession} connected={sessionConnected} onUseContext={useLinkedWorkInDraft} onUseVideoContext={useVideoWorkInDraft} videoDraftIssue={harnessVideoDraftIssue(inputContext?.kind)} commandRequest={motionCommandRequest?.conversationId === selectedSession.id ? motionCommandRequest : undefined} />

          <HarnessWorkLinks key={`linked-work:${selectedSession.id}`} session={selectedSession} onUseContext={useLinkedWorkInDraft} />

          <div className="dsh-session-actions">
            <Button type="button" variant="outline" size="sm" disabled={!sessionConnected || busy !== null || selectedSession.status === "archived"} onClick={() => void resumeSession()}><RotateCcw size={14} />{busy === "resume" ? "Resuming…" : "Resume"}</Button>
            <Button type="button" variant="ghost" size="sm" disabled={!sessionConnected || busy !== null || !["running", "awaiting_approval", "awaiting_input"].includes(selectedSession.status)} onClick={() => void waitForSession()}><Clock3 size={14} />{busy === "wait" ? "Waiting…" : "Wait for work"}</Button>
            {selectedSession.root && <span className="dsh-root-proof"><FileCode2 size={13} aria-hidden="true" /> Folder binding checked before work</span>}
          </div>
          <div className="dsh-notice">
            <Button type="button" variant="outline" size="sm" disabled={!isDesktop || !sessionConnected || !inputContext || inputContext.kind === "blocked" || busy !== null || voiceOrb !== "idle" || selectedSession.status === "archived"} onClick={() => {
              const captured = { ...selectedSession }, capturedRuntime = runtime.data && { ...runtime.data }, mode = inputScope.mode
              setBusy("voice")
              void (async () => {
                const fresh = await loadDshGoalInputContext(captured, capturedRuntime)
                if (selectedSessionRef.current !== captured.id) throw new Error("The selected session changed. Start voice again in its intended destination.")
                const destination = useHarnessWorkspace.getState().setVoiceTarget(captured, capturedRuntime, fresh, mode)
                await useFriday.getState().startVoiceCapture({ destination })
              })().catch(failure => setSessionError(captured.id, String(failure))).finally(() => setBusy(null))
            }}><Mic size={14} />{busy === "voice" ? "Checking voice destination…" : inputContext?.kind === "goal" ? "Talk to this goal" : "Talk in this session"}</Button>
            {voiceTarget && <p>Voice target: {voiceTarget.name}. This also applies when FRIDAY is in the background. <button type="button" className="quiet-action" onClick={() => useHarnessWorkspace.getState().clearVoiceTarget()}>Use chat for the next recording</button></p>}
          </div>
          {voiceOwner?.destination?.kind === "harness" && voiceOwner.destination.sessionId === selectedSession.id && <VoiceContract />}
          <HarnessGoalInputs key={`goal-inputs:${dshGoalSessionIdentity(selectedSession)}`} session={selectedSession} runtime={runtime.data} onContext={acceptInputContext} />
          {inputContext?.kind !== "goal" && <form className="dsh-prompt-form" onSubmit={event => void sendPrompt(event)}>
            <label htmlFor="dsh-prompt"><span>What should the session work on?</span><small>FRIDAY sends this to the selected session and folder.</small></label>
            <Textarea id="dsh-prompt" value={prompt} onChange={event => setPrompt(event.target.value)} maxLength={DSH_PROMPT_LIMIT} rows={4} disabled={selectedSession.status === "archived" || busy !== null} placeholder={selectedSession.status === "archived" ? "Archived sessions cannot receive prompts" : sessionConnected ? "A quick task, a project step, or a question…" : "Draft your request here. Start this session’s runtime to send it."} />
            <footer><span>{prompt.length.toLocaleString()} / 10,000 · {inputContext?.kind === "independent" ? "Independent session input" : "Destination unavailable — draft kept"}</span><Button type="submit" variant="primary" size="sm" disabled={!isDesktop || !sessionConnected || inputContext?.kind !== "independent" || !prompt.trim() || busy !== null || selectedSession.status === "archived"}>{busy === "send" ? "Queueing…" : "Send prompt"}<Send size={14} /></Button></footer>
          </form>}
          {inputContext?.kind === "goal" && prompt && <p className="dsh-team-note">Your independent prompt draft is retained. It is not submitted as a goal follow-up.</p>}

          <section className="dsh-activity-card" aria-labelledby="dsh-activity-heading">
            <header><div><span className="instrument-label">Session record</span><h4 id="dsh-activity-heading">Activity</h4></div><span className="dsh-activity-count">{events.data?.length || 0} events</span></header>
            {events.isError && <p className="dsh-error" role="alert">Activity history could not be loaded: {events.error.message}</p>}
            {lastEvents.length === 0 && <div className="dsh-timeline-empty"><History size={17} aria-hidden="true" /><p>{connected ? "No activity recorded for this session yet." : "Saved status events appear here when available."}</p></div>}
            <ol className="dsh-event-timeline">
              {lastEvents.map(event => <li key={`${event.sessionId}-${event.sequence}`}>
                <span className="dsh-event-marker" aria-hidden="true" />
                <div><strong>{event.toolName || event.state || event.method}</strong><small>{event.method}{event.toolName && event.state ? ` · ${event.state}` : ""}</small></div>
                <time dateTime={new Date(event.occurredAt).toISOString()}>{formatTime(event.occurredAt)}</time>
              </li>)}
            </ol>
            {events.data && events.data.length > activityLimit && <p className="dsh-timeline-note">Showing the latest {activityLimit} of {events.data.length} redacted status events. Prompts, tool arguments and output are not stored in this timeline.</p>}
          </section>
        </> : <div className="dsh-detail-empty">
          <div className="dsh-empty-emblem"><BrainCircuit size={22} aria-hidden="true" /></div>
          <span className="instrument-label">A useful place to start</span>
          <h3>Keep the work attached to its home.</h3>
          <p>Create a personal session for a quick request or choose a folder for longer work. Rename and archive sessions without losing their history.</p>
          <Button type="button" variant="primary" onClick={showCreateForm}><Plus size={15} /> Create a session</Button>
          <div className="dsh-empty-proof"><span><Check size={13} /> Folder-bound</span><span><Check size={13} /> Durable history</span><span><ShieldAlert size={13} /> Review stays in FRIDAY</span></div>
        </div>}
      </main>
    </div>
  </div>
}
