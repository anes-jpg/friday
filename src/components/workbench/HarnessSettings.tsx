import { useMemo, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Activity, ArrowUpRight, BrainCircuit, CircleAlert, Cpu, FolderOpen, MessageSquareText, RefreshCw, Settings2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { HarnessRuntimeSetup } from "@/components/workbench/HarnessRuntimeSetup"
import { HarnessRuntimeConfigFields } from "@/components/workbench/HarnessRuntimeConfigFields"
import { WorkspaceCard, WorkspaceCardContent, WorkspaceCardHeader } from "@/components/workbench/WorkspaceCard"
import { WorkContextInspector } from "@/components/memory/WorkContextInspector"
import { useHarnessPreferences, HARNESS_ACTIVITY_LIMITS } from "@/lib/harness-preferences"
import { canonicalHarnessRuntimeConfig, harnessRuntimeDraft, parseHarnessRuntimeDraft, sameHarnessRuntimeConfig } from "@/lib/harness-runtime-config"
import { getDshRuntimeInstallation, getDshStatus, listDshSessions } from "@/lib/dsh-harness"
import type { WorkContextRequest } from "@/lib/work-context-contract"
import { useProjects } from "@/lib/projects"
import { useSettings } from "@/lib/settings"
import { isDesktop } from "@/lib/ipc"
import { openConsoleApp } from "@/lib/work-navigation"
import { useHarnessWorkspace } from "@/lib/harness-workspace"
import { useWorkbench } from "@/lib/workbench"
import "@/styles/deepseek-harness.css"
import "@/styles/harness-settings.css"

export function HarnessSettings({ onOpenProviderSettings }: { onOpenProviderSettings: () => void }) {
  const queryClient = useQueryClient()
  const projects = useProjects(state => state.projects)
  const settings = useSettings(state => state.saved)
  const preferences = useHarnessPreferences(state => state.preferences)
  const persistenceIssue = useHarnessPreferences(state => state.persistenceIssue)
  const runtimeConfigRecovery = useHarnessPreferences(state => state.runtimeConfigRecovery)
  const updatePreferences = useHarnessPreferences(state => state.update)
  const [limitsDraft, setLimitsDraft] = useState(() => harnessRuntimeDraft(preferences.defaultRuntimeConfig))
  const [limitsNotice, setLimitsNotice] = useState("")
  const [limitsError, setLimitsError] = useState("")
  const limitsValidation = parseHarnessRuntimeDraft(limitsDraft)
  const limitsChanged = !limitsValidation.ok || !sameHarnessRuntimeConfig(limitsValidation.config, preferences.defaultRuntimeConfig)
  const currentSessionId = useHarnessWorkspace(state => state.selectedSessionId)
  const [scopeSelection, setScopeSelection] = useState("")
  const [sessionSelection, setSessionSelection] = useState<{ id: string | null; explicit: boolean }>({ id: null, explicit: false })
  const folderProjects = useMemo(() => projects.filter(project => typeof project.rootPath === "string" && project.rootPath.trim().length > 0), [projects])
  const scopeProject = folderProjects.find(project => project.id === scopeSelection)
  const effectiveScopeSelection = scopeProject?.id || ""
  const scope = useMemo(() => scopeProject
    ? { projectId: scopeProject.id, expectedProjectRoot: scopeProject.rootPath || null }
    : { projectId: null, expectedProjectRoot: null }, [scopeProject])

  const runtime = useQuery({
    queryKey: ["dsh-status"],
    queryFn: getDshStatus,
    enabled: isDesktop,
    refetchInterval: query => query.state.data?.running ? 2500 : false,
    retry: false,
  })
  const installation = useQuery({
    queryKey: ["dsh-runtime-installation"],
    queryFn: getDshRuntimeInstallation,
    enabled: isDesktop,
    retry: false,
  })
  const sessions = useQuery({
    queryKey: ["dsh-sessions"],
    queryFn: () => listDshSessions(undefined, 500),
    enabled: isDesktop,
    retry: false,
  })
  const scopedSessions = useMemo(() => (sessions.data || []).filter(session => session.projectId === scope.projectId), [scope.projectId, sessions.data])
  const currentSession = scopedSessions.find(session => session.id === currentSessionId)
  const selectedSessionId = sessionSelection.explicit
    ? scopedSessions.some(session => session.id === sessionSelection.id) ? sessionSelection.id : null
    : currentSession?.id || null
  const request = useMemo<WorkContextRequest>(() => ({
    scope,
    query: "",
    selectedNodeIds: [],
    threadId: null,
    harnessSessionId: selectedSessionId,
  }), [scope, selectedSessionId])
  const selectedProviderId = settings.profiles.some(profile => profile.id === preferences.defaultProviderProfileId)
    ? preferences.defaultProviderProfileId || "active-provider"
    : "active-provider"
  const selectedWorkspace = preferences.defaultWorkspace === "personal"
    ? "personal"
    : folderProjects.some(project => project.id === preferences.defaultWorkspace) ? preferences.defaultWorkspace : "active"
  const runtimeProviderId = runtime.data?.providerId
  const runtimeProviderName = settings.profiles.find(profile => profile.id === runtimeProviderId)?.name || runtimeProviderId || "None"
  const effectiveRuntimeStatus = !isDesktop
    ? "Windows app only"
    : runtime.isLoading
      ? "Checking runtime"
      : runtime.isError
        ? "Status unavailable"
        : runtime.data?.running
          ? runtime.data.initialized ? "Connected" : "Starting"
          : installation.isLoading
            ? "Checking runtime files"
            : installation.isError
              ? "Installation status unavailable"
              : installation.data?.installed ? "Installed · stopped" : installation.data?.phase === "unavailable" ? "Unavailable" : "Not installed"

  async function refreshRuntime() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["dsh-status"] }),
      queryClient.invalidateQueries({ queryKey: ["dsh-runtime-installation"] }),
      queryClient.invalidateQueries({ queryKey: ["dsh-sessions"] }),
    ])
  }

  function openHarnessWorkspace() {
    openConsoleApp("chat")
    useWorkbench.getState().configure({ dock: true, dockTab: "harness" })
  }

  function saveWorkingLimits(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setLimitsNotice("")
    setLimitsError("")
    const validation = parseHarnessRuntimeDraft(limitsDraft)
    if (!validation.ok) { setLimitsError(validation.issue); return }
    try {
      updatePreferences({ defaultRuntimeConfig: canonicalHarnessRuntimeConfig(validation.config) })
      setLimitsNotice(useHarnessPreferences.getState().persistenceIssue
        ? "These limits are active for new drafts in this app session, but could not be saved."
        : "Working limits saved for future conversations. Open drafts keep their captured limits.")
    } catch (failure) { setLimitsError(String(failure)) }
  }

  return <div className="harness-settings dsh-workspace" data-testid="harness-settings">
    <WorkspaceCard className="harness-settings-card" aria-labelledby="harness-settings-runtime-title">
      <WorkspaceCardHeader className="harness-settings-card-heading">
        <span className="harness-settings-icon"><Cpu size={16} aria-hidden="true" /></span>
        <div><span className="instrument-label">Runtime &amp; connections</span><h3 id="harness-settings-runtime-title">Harness runtime</h3><p>FRIDAY manages the local SDK runtime. Each saved session keeps its own provider, exact model and folder.</p></div>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Refresh Harness status" title="Refresh status" onClick={() => void refreshRuntime()}><RefreshCw size={14} /></Button>
      </WorkspaceCardHeader>
      <WorkspaceCardContent className="harness-settings-card-content">
      <dl className="harness-settings-runtime-facts">
        <div><dt>Status</dt><dd>{effectiveRuntimeStatus}</dd></div>
        <div><dt>Active provider</dt><dd>{runtimeProviderName}</dd></div>
        <div><dt>Active model</dt><dd>{runtime.data?.model || "None"}</dd></div>
        <div><dt>Sessions</dt><dd>{!isDesktop ? "Windows app only" : sessions.isLoading ? "Checking…" : sessions.isError ? "Unavailable" : `${sessions.data?.length || 0} saved`}</dd></div>
      </dl>
      {runtime.data?.cwd && <p className="harness-settings-root"><FolderOpen size={13} aria-hidden="true" /><span>Runtime folder: <code>{runtime.data.cwd}</code></span></p>}
      {isDesktop
        ? <HarnessRuntimeSetup runtime={runtime.data} onChange={refreshRuntime} onCreateSession={openHarnessWorkspace} />
        : <p className="harness-settings-note" role="status">Runtime installation, repair and session start are available in the Windows app. Browser preview does not create or start Harness sessions.</p>}
      {runtime.isError && <p className="harness-settings-error" role="alert"><CircleAlert size={14} />Runtime status could not be read: {runtime.error.message}</p>}
      {runtime.data?.diagnostics.length ? <details className="harness-settings-diagnostics"><summary><CircleAlert size={14} aria-hidden="true" /> Runtime diagnostics <span>{runtime.data.diagnostics.length}</span></summary><ul>{runtime.data.diagnostics.slice(-6).reverse().map((line, index) => <li key={`${index}:${line}`}>{line}</li>)}</ul></details> : null}
      <div className="harness-settings-actions"><Button type="button" variant="outline" size="sm" onClick={openHarnessWorkspace}><MessageSquareText size={14} />Open Harness workspace<ArrowUpRight size={14} /></Button></div>
      </WorkspaceCardContent>
    </WorkspaceCard>

    <WorkspaceCard className="harness-settings-card" aria-labelledby="harness-settings-defaults-title">
      <WorkspaceCardHeader className="harness-settings-card-heading">
        <span className="harness-settings-icon"><Settings2 size={16} aria-hidden="true" /></span>
        <div><span className="instrument-label">Session defaults</span><h3 id="harness-settings-defaults-title">Make the workspace yours</h3><p>These display and new-session preferences save immediately in FRIDAY’s local app storage. Existing sessions keep their saved configuration.</p></div>
      </WorkspaceCardHeader>
      <WorkspaceCardContent className="harness-settings-card-content">
      <div className="harness-settings-preferences">
        <label className="harness-settings-field"><span>Provider for new sessions</span><Select value={selectedProviderId} onValueChange={value => updatePreferences({ defaultProviderProfileId: value === "active-provider" ? null : value })}><SelectTrigger aria-label="Provider for new Harness sessions" className="w-full"><SelectValue /></SelectTrigger><SelectContent><SelectGroup>
          <SelectItem value="active-provider">Use active FRIDAY provider</SelectItem>
          {settings.profiles.map(profile => <SelectItem key={profile.id} value={profile.id}>{profile.name} · {profile.model || "model missing"}</SelectItem>)}
        </SelectGroup></SelectContent></Select><small>The saved provider and exact model are copied into each new session. Changing this preference does not alter existing sessions.</small></label>
        <label className="harness-settings-field"><span>Workspace for new sessions</span><Select value={selectedWorkspace} onValueChange={value => updatePreferences({ defaultWorkspace: value })}><SelectTrigger aria-label="Workspace for new Harness sessions" className="w-full"><SelectValue /></SelectTrigger><SelectContent><SelectGroup>
          <SelectItem value="active">Use active folder, or Personal when none is selected</SelectItem>
          <SelectItem value="personal">Personal workspace</SelectItem>
          {folderProjects.map(project => <SelectItem key={project.id} value={project.id}>{project.name}</SelectItem>)}
        </SelectGroup></SelectContent></Select><small>Folder choices require a saved working path. A removed or unavailable folder falls back to your active folder, then Personal.</small></label>
        <label className="harness-settings-switch-row"><span><strong>Reopen last session</strong><small>Restore the last selected conversation when Harness opens. This never starts or resumes its runtime.</small></span><Switch aria-label="Reopen the last Harness session" checked={preferences.rememberLastSession} onCheckedChange={enabled => {
          const selectedIsAvailable = sessions.data?.some(session => session.id === currentSessionId && (preferences.showArchivedSessions || session.status !== "archived"))
          updatePreferences({ rememberLastSession: enabled, lastSelectedSessionId: enabled && selectedIsAvailable ? currentSessionId : null })
        }} /></label>
        <label className="harness-settings-switch-row"><span><strong>Show archived sessions</strong><small>Keep completed or archived history visible in the session list.</small></span><Switch aria-label="Show archived Harness sessions" checked={preferences.showArchivedSessions} onCheckedChange={showArchivedSessions => updatePreferences({ showArchivedSessions })} /></label>
        <label className="harness-settings-field"><span>Activity history shown</span><Select value={String(preferences.activityLimit)} onValueChange={value => updatePreferences({ activityLimit: Number(value) as typeof HARNESS_ACTIVITY_LIMITS[number] })}><SelectTrigger aria-label="Harness activity history shown" className="w-full"><SelectValue /></SelectTrigger><SelectContent><SelectGroup>{HARNESS_ACTIVITY_LIMITS.map(limit => <SelectItem key={limit} value={String(limit)}>Latest {limit} events</SelectItem>)}</SelectGroup></SelectContent></Select><small>FRIDAY stores and displays redacted status events. Prompts, tool arguments and response content are not part of this timeline.</small></label>
      </div>
      <div className="harness-settings-provider-link"><p>Provider endpoints, exact model IDs, API mode, credentials and fallbacks are managed in FRIDAY’s Providers settings.</p><Button type="button" variant="outline" size="sm" onClick={onOpenProviderSettings}>Manage providers<ArrowUpRight size={14} /></Button></div>
      {persistenceIssue && <p className="harness-settings-note" role="status">{persistenceIssue}</p>}
      </WorkspaceCardContent>
    </WorkspaceCard>

    <WorkspaceCard className="harness-settings-card" aria-labelledby="harness-settings-limits-title">
      <WorkspaceCardHeader className="harness-settings-card-heading">
        <span className="harness-settings-icon"><Cpu size={16} aria-hidden="true" /></span>
        <div><span className="instrument-label">Conversation capacity</span><h3 id="harness-settings-limits-title">Working limits for new conversations</h3><p>Choose how much history to load and when to compact it. Save these defaults, then adjust them when creating a conversation. Existing conversations keep their own limits.</p></div>
      </WorkspaceCardHeader>
      <WorkspaceCardContent className="harness-settings-card-content">
        <form className="harness-settings-card-content" onSubmit={saveWorkingLimits}>
          {runtimeConfigRecovery && <p className="harness-settings-note" role="status">{runtimeConfigRecovery.message}</p>}
          <HarnessRuntimeConfigFields draft={limitsDraft} onChange={draft => { setLimitsDraft(draft); setLimitsNotice(""); setLimitsError("") }} />
          <div className="harness-settings-actions">
            <Button type="submit" size="sm" variant="primary" disabled={!limitsValidation.ok || (!limitsChanged && !runtimeConfigRecovery && !persistenceIssue)}>Save working limits</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => { setLimitsDraft(harnessRuntimeDraft(null)); setLimitsError(""); setLimitsNotice("Standard limits are ready. Save working limits to use them for future conversations.") }}>Use standard limits</Button>
          </div>
          {limitsNotice && <p className="harness-settings-note" role="status">{limitsNotice}</p>}
          {limitsError && <p className="harness-settings-error" role="alert">{limitsError}</p>}
        </form>
      </WorkspaceCardContent>
    </WorkspaceCard>

    <WorkspaceCard className="harness-settings-card" aria-labelledby="harness-settings-context-title">
      <WorkspaceCardHeader className="harness-settings-card-heading">
        <span className="harness-settings-icon"><BrainCircuit size={16} aria-hidden="true" /></span>
        <div><span className="instrument-label">Smart work context</span><h3 id="harness-settings-context-title">Choose what FRIDAY remembers for a request</h3><p>Set loading rules for Personal work or a folder. Select a Harness conversation to inspect its recorded context receipts.</p></div>
      </WorkspaceCardHeader>
      <WorkspaceCardContent className="harness-settings-card-content">
      <div className="harness-settings-context-selectors">
        <label className="harness-settings-field"><span>Context scope</span><Select value={effectiveScopeSelection || "personal"} onValueChange={value => { setScopeSelection(value === "personal" ? "" : value); setSessionSelection({ id: null, explicit: false }) }}><SelectTrigger aria-label="Harness context scope" className="w-full"><SelectValue /></SelectTrigger><SelectContent><SelectGroup>
          <SelectItem value="personal">Personal workspace</SelectItem>
          {folderProjects.map(project => <SelectItem key={project.id} value={project.id}>{project.name}</SelectItem>)}
        </SelectGroup></SelectContent></Select></label>
        <label className="harness-settings-field"><span>Harness conversation</span><Select value={selectedSessionId || "scope-only"} disabled={!isDesktop || sessions.isLoading || scopedSessions.length === 0} onValueChange={value => setSessionSelection({ id: value === "scope-only" ? null : value, explicit: true })}><SelectTrigger aria-label="Harness conversation for context history" className="w-full"><SelectValue /></SelectTrigger><SelectContent><SelectGroup>
          <SelectItem value="scope-only">Scope rules only</SelectItem>
          {scopedSessions.map(session => <SelectItem key={session.id} value={session.id}>{session.name} · {session.model}</SelectItem>)}
        </SelectGroup></SelectContent></Select><small>{sessions.isError ? "Saved Harness conversations could not be read." : selectedSessionId ? "History below is bound to this saved session." : "Choose a conversation to inspect its own context history."}</small></label>
      </div>
      <WorkContextInspector compact request={request} />
      </WorkspaceCardContent>
    </WorkspaceCard>

    <p className="harness-settings-footnote"><Activity size={13} aria-hidden="true" />FRIDAY settings, Harness session settings and saved context rules have separate save paths. Runtime status does not grant additional tool permissions.</p>
  </div>
}
