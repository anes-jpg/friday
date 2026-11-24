import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { AlertTriangle, ArrowUpRight, Check, RefreshCw, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { AsciiLoader } from "@/components/ui/ascii-loader"
import { invokeCommand, isDesktop } from "@/lib/ipc"
import { useFriday, sendChatMessage } from "@/lib/store"
import { inspectRunRecovery, reconcileRunAction, recoveryVerificationLabel } from "@/lib/run-recovery"
import type { RunRecord } from "@/lib/workspace-native"
import { openConsoleApp, openOrigin } from "@/lib/work-navigation"

export function RunRecoveryPanel({ runId, onContinued }: { runId: string; onContinued?: (runId: string) => void }) {
  const client = useQueryClient()
  const recovery = useQuery({ queryKey: ["run-recovery", runId], enabled: isDesktop, queryFn: () => inspectRunRecovery(runId) })
  const orb = useFriday(state => state.orb)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const data = recovery.data
  const reconcile = async (actionId: string) => {
    if (!data || busy) return
    setBusy(actionId); setError(null)
    try {
      const fresh = await reconcileRunAction(data, actionId)
      client.setQueryData(["run-recovery", runId], fresh)
      await client.invalidateQueries({ queryKey: ["reconcile-actions"] })
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
    finally { setBusy(null) }
  }
  const continueRun = async () => {
    if (!data?.canContinue || busy || orb !== "idle") return
    setBusy("continue"); setError(null)
    try {
      const store = useFriday.getState()
      if (!store.threads.some(thread => thread.id === data.run.thread_id)) await store.hydrateThreadsFromBackend()
      if (!useFriday.getState().threads.some(thread => thread.id === data.run.thread_id)) throw new Error("The original conversation is unavailable. Open run history to inspect the saved work.")
      useFriday.getState().setActiveThread(data.run.thread_id)
      await sendChatMessage(data.run.utterance, false, {
        threadId: data.run.thread_id, projectId: data.run.project_id || undefined,
        providerProfileId: data.run.provider_profile_id || undefined, sourceIds: [], taskId: undefined,
        nativeRecovery: { runId, expectedFingerprint: data.fingerprint },
      })
      const fresh = await inspectRunRecovery(runId)
      client.setQueryData(["run-recovery", runId], fresh)
      await client.invalidateQueries({ queryKey: ["run-history"] })
      if (fresh.continuationRunId) onContinued?.(fresh.continuationRunId)
      else setError("A new continuation was not created. Read the request result and refresh the saved progress before trying again.")
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
    finally { setBusy(null) }
  }
  return <section className="run-recovery-panel" aria-label="Recover interrupted work" data-recovery-run={runId}>
    <header><div><span className="instrument-label">Interrupted work</span><h3>Continue with verified progress</h3></div><Button variant="ghost" size="sm" disabled={Boolean(busy) || recovery.isFetching} onClick={() => { setError(null); void recovery.refetch() }}><RefreshCw size={14} />Refresh</Button></header>
    {!isDesktop && <p>Open FRIDAY for Windows to check its saved execution journal.</p>}
    {recovery.isLoading && <AsciiLoader label="Checking saved progress" />}
    {(recovery.isError || error) && <Alert variant="destructive"><AlertTriangle /><AlertTitle>Recovery needs attention</AlertTitle><AlertDescription>{error || recovery.error?.message}</AlertDescription></Alert>}
    {data && <>
      <p className="run-recovery-request" dir="auto">{data.run.utterance}</p>
      <p>Actions that already started will stay in the record. Continuing creates a fresh plan for remaining work with new approvals.</p>
      <ul className="run-recovery-actions">{data.actions.map(action => <li key={action.id}>
        <div><span className="run-recovery-state">{action.reconcileRequired && action.verification.state !== "not_required" ? <AlertTriangle size={16} /> : <Check size={16} />}<strong>{action.tool}</strong><small>{action.status.replaceAll("_", " ")}</small></span>
          <p>{recoveryVerificationLabel(action.verification.state)} · {action.verification.message}</p>
          {action.verification.path && <code>{action.verification.path}</code>}
          <details><summary>Recorded action details</summary><pre>{JSON.stringify({ arguments: action.args, outcome: action.outcome }, null, 2)}</pre></details>
        </div>
        {action.reconcileRequired && action.tool === "fs.write" && <Button variant="outline" size="sm" disabled={Boolean(busy)} onClick={() => void reconcile(action.id)}><RotateCcw size={14} />{busy === action.id ? "Checking…" : "Check current file"}</Button>}
      </li>)}</ul>
      {!data.actions.length && <p>No tools started in this run.</p>}
      {data.blockedReason && <p className="run-recovery-blocked" role="status"><AlertTriangle size={16} />{data.blockedReason}</p>}
      <div className="run-recovery-controls">
        {data.continuationRunId && <Button variant="outline" onClick={() => openOrigin({ threadId: data.run.thread_id, messageId: `msg-${data.continuationRunId}-assistant` })}>Open continued work<ArrowUpRight size={14} /></Button>}
        <Button variant="outline" disabled={!data.canContinue || Boolean(busy) || orb !== "idle"} onClick={() => void continueRun()}>{busy === "continue" ? "Preparing a fresh plan…" : "Continue with a fresh plan"}<ArrowUpRight size={14} /></Button>
        <Button variant="ghost" onClick={() => { useFriday.getState().setActiveThread(data.run.thread_id); openConsoleApp("chat") }}>Open original conversation</Button>
      </div>
    </>}
  </section>
}

export function RunRecoveryInbox() {
  const history = useQuery({ queryKey: ["run-history", "home-recovery"], enabled: isDesktop,
    queryFn: () => invokeCommand<RunRecord[]>("get_recovery_inbox"),
    refetchInterval: 10_000, refetchIntervalInBackground: false })
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const interrupted = (history.data || []).filter(run => run.status === "interrupted")
  if (!isDesktop || (!interrupted.length && !history.isError)) return null
  return <section className="run-recovery-inbox" aria-label="Interrupted runs">
    <header><div><span className="instrument-label">Needs attention</span><h3>Pick up interrupted work</h3></div><Button variant="ghost" size="sm" onClick={() => openConsoleApp("history")}>Run history<ArrowUpRight size={14} /></Button></header>
    {history.isError && <Alert variant="destructive"><AlertTriangle /><AlertTitle>Saved progress unavailable</AlertTitle><AlertDescription>{history.error.message}</AlertDescription></Alert>}
    <ul>{interrupted.slice(0, 3).map(run => <li key={run.id}><button type="button" aria-pressed={selectedId === run.id} onClick={() => setSelectedId(selectedId === run.id ? null : run.id)}><AlertTriangle size={16} /><span><strong dir="auto">{run.utterance}</strong><small>{new Date(run.updated_at).toLocaleString()} · Check before continuing</small></span><ArrowUpRight size={16} /></button></li>)}</ul>
    {selectedId && <RunRecoveryPanel key={selectedId} runId={selectedId} />}
  </section>
}
