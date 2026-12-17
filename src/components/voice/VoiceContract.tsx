import { useEffect, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useFriday, useActiveThread, sendChatMessage } from "@/lib/store"
import { ChatWorkSteps } from "@/components/chat/ChatWorkSteps"
import { fromPlanSteps } from "@/lib/chat-work-steps"
import { SpeechReadiness } from "./SpeechReadiness"
import { GoalInputStopControls } from "./GoalInputStopControls"
import { invokeCommand, isDesktop } from "@/lib/ipc"
import { openConsoleApp, openHarnessSession, openOrigin } from "@/lib/work-navigation"
import { sameHarnessVoiceDestination, useHarnessWorkspace } from "@/lib/harness-workspace"
import { dshHostUndoReceipt, type DshHostAction } from "@/lib/dsh-host-actions"
import { resumeHarnessGoalVoiceObservation, sendHarnessVoiceInstruction, undoHarnessVoiceAction } from "@/lib/harness-voice"

export function VoiceContract({ expanded = false }: { expanded?: boolean } = {}) {
  const utterance = useFriday((s) => s.utterance)
  const orb = useFriday((s) => s.orb)
  const thread = useActiveThread()
  const owner = useFriday(state => state.utteranceOwner)
  const voiceTurn = useHarnessWorkspace(state => state.voiceTurn)
  const destination = owner?.destination?.kind === "harness" ? owner.destination : null
  const harnessTurn = destination && voiceTurn && voiceTurn.requestId === owner?.requestId && sameHarnessVoiceDestination(voiceTurn.destination, destination) ? voiceTurn : null
  const ownerKey = JSON.stringify(owner)
  const currentOwner = useRef(ownerKey); currentOwner.current = ownerKey
  const [elapsed, setElapsed] = useState(0)
  const [undoError, setUndoError] = useState<string | null>(null)
  const [undoing, setUndoing] = useState(false)
  const [resumingObservation, setResumingObservation] = useState(false)
  const message = owner?.messageId ? thread?.messages.find(record => record.id === owner.messageId) : undefined
  const receipt = useQuery({ queryKey: ["voice-contract-receipt", owner?.runId, message?.pendingPlan?.id, message?.pending_plan?.id],
    enabled: isDesktop && Boolean(owner?.runId) && owner?.threadId === thread?.id && Boolean(utterance.result) && orb === "idle",
    queryFn: () => invokeCommand<string | null>("get_run_receipt", { runId: owner?.runId }) })
  useEffect(() => {
    if (utterance.doing === null) return
    const start = performance.now()
    const timer = setInterval(() => setElapsed(performance.now() - start), 250)
    return () => clearInterval(timer)
  }, [utterance.doing, utterance.heard])
  useEffect(() => { setUndoError(null) }, [ownerKey])
  if (!utterance.heard && !utterance.partial) return <SpeechReadiness/>
  if (owner?.threadId && owner.threadId !== thread?.id) return <section className="voice-contract"><SpeechReadiness /><p>This instruction belongs to its original conversation.</p><button type="button" className="quiet-action" onClick={() => {
    if (owner.messageId) openOrigin({ threadId: owner.threadId!, messageId: owner.messageId })
    else { useFriday.getState().setActiveThread(owner.threadId!); openConsoleApp("chat") }
  }}>Open instruction conversation</button></section>
  const activeStep = utterance.doing === null ? null : utterance.plan[utterance.doing]
  const goalReviewBlocked = Boolean(harnessTurn?.input && (harnessTurn.input.uncertainty || harnessTurn.input.stopNotice))
  const harnessReview = goalReviewBlocked ? [] : harnessTurn?.actions.filter(action => action.status === "awaiting_review" && action.plan) ?? []
  const pendingReview = Boolean(utterance.awaiting || harnessReview.length || (message?.pendingPlan || message?.pending_plan)?.status?.startsWith("awaiting"))
  const sendEdited = async () => {
    try {
      if (destination) await sendHarnessVoiceInstruction(useFriday.getState().utterance.heard, destination)
      else await sendChatMessage(useFriday.getState().utterance.heard, false, owner ? { ...owner, threadId: owner.threadId || undefined } : {})
    } catch (failure) { if (currentOwner.current === ownerKey) setUndoError(String(failure)) }
  }
  const resumeObservation = async () => {
    if (!owner || resumingObservation) return
    setResumingObservation(true); setUndoError(null)
    try { await resumeHarnessGoalVoiceObservation(owner) }
    catch (failure) { if (currentOwner.current === ownerKey) setUndoError(String(failure)) }
    finally { setResumingObservation(false) }
  }
  const undoHarness = async (action: DshHostAction) => {
    const receiptId = dshHostUndoReceipt(action)
    if (!owner || !receiptId || undoing) return
    setUndoing(true); setUndoError(null)
    try { await undoHarnessVoiceAction(owner, action.id, receiptId) }
    catch (failure) { if (currentOwner.current === ownerKey) setUndoError(String(failure)) }
    finally { setUndoing(false) }
  }
  const undo = async () => {
    if (!receipt.data || !owner?.runId || undoing) return
    setUndoing(true); setUndoError(null)
    try {
      const captured = receipt.data
      const fresh = await invokeCommand<string | null>("get_run_receipt", { runId: owner.runId })
      if (currentOwner.current !== ownerKey || fresh !== captured || useFriday.getState().activeThreadId !== owner.threadId) throw new Error("This result changed. Open the original instruction before undoing its file action.")
      await invokeCommand("undo_action", { receiptId: captured }); await receipt.refetch()
    } catch (failure) { if (currentOwner.current === ownerKey) setUndoError(String(failure)) }
    finally { setUndoing(false) }
  }
  return (
    <details className="voice-contract" open={expanded || orb === "listening" || utterance.doing !== null || pendingReview || Boolean(destination && utterance.result)}>
      <SpeechReadiness/>
      <summary className="cursor-pointer instrument-label">Instruction / {utterance.result ? "Result" : orb === "listening" ? "Listening" : "In progress"}</summary>
      {destination && <button type="button" className="quiet-action" onClick={() => openHarnessSession(destination.sessionId)}>{pendingReview ? "Review exact Harness action" : "Open instruction session"}</button>}
      {harnessTurn?.input && <div className="voice-contract-row"><span>Goal input</span><div><p>Original input <code>{harnessTurn.requestId}</code></p><p>Goal run {harnessTurn.input.request.runId} · generation {harnessTurn.input.request.runtimeGeneration}</p>
        {harnessTurn.input.stopNotice && <p role="status">{harnessTurn.input.stopNotice}</p>}
        {owner && <GoalInputStopControls key={harnessTurn.requestId} owner={owner} request={harnessTurn.input.request}/>}
        {harnessTurn.input.observation?.state === "limited" && <div role="status"><p>{harnessTurn.input.observation.notice}</p><button type="button" className="quiet-action" disabled={resumingObservation} onClick={() => void resumeObservation()}>{resumingObservation ? "Checking the original input…" : "Resume checks for this original input"}</button></div>}
        {harnessTurn.input.uncertainty ? <p role="status">Attribution or delivery is unconfirmed: {harnessTurn.input.uncertainty}</p>
          : !harnessTurn.input.ticket?.progress ? <p>Waiting for a native response associated with this exact input. A saved or queued input is not a finished task.</p>
            : <p>{harnessTurn.input.ticket.progress.association === "shared_batch" ? `Shared response for ${harnessTurn.input.ticket.progress.batchTicketIds.length} inputs.` : "Native response associated with this input."} {harnessTurn.input.ticket.progress.segmentClosed ? "This response segment ended; review the outcome." : "This response segment is open."}</p>}
        {!harnessTurn.input.uncertainty && harnessTurn.input.ticket?.progress?.responseText && !utterance.result && <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-2xl bg-[var(--content-plate)] p-3 font-mono text-xs">{harnessTurn.input.ticket.progress.responseText}</pre>}
      </div></div>}
      <div className="voice-contract-row"><span>Heard</span><div><input aria-label="Edit heard instruction" value={utterance.partial || utterance.heard} onChange={(event) => useFriday.getState().setHeard(event.target.value)} /><button type="button" className="quiet-action mt-2 py-1 text-xs" disabled={orb !== "idle" || pendingReview} onClick={() => void sendEdited()}>Send edited instruction</button></div></div>
      <div className="voice-contract-row"><span>Plan</span><ChatWorkSteps title="Instruction steps" compact steps={fromPlanSteps(utterance.plan, { awaitingReview: pendingReview })} awaitingReview={pendingReview} /></div>
      {harnessReview.length > 0 && <div className="voice-contract-row"><span>Review</span><div className="min-w-0 space-y-3">{harnessReview.map(action => <section key={action.id} aria-label={`Review ${action.tool} action`} className="min-w-0 space-y-2">
        <p><strong>{action.plan?.tier} · {action.tool}</strong></p>
        <p>{harnessReview.length > 1 ? "Open the session and choose the exact action to review." : utterance.awaiting?.voiceApprovalAvailable === false ? "Open the original Harness session to review this complete change. Voice approval is unavailable for this preview." : action.plan?.tier === "Red" ? "Say confirm to approve this exact change, or say cancel action." : "Say go ahead to approve this exact change, or say cancel action."}</p>
        {action.plan?.filename && <p className="break-all font-mono text-xs">{action.plan.filename}</p>}
        {action.plan?.diff && <pre aria-label="Exact change preview" className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-2xl bg-[var(--content-plate)] p-3 font-mono text-xs">{action.plan.diff}</pre>}
        <p className="instrument-label">Exact action arguments</p>
        <pre aria-label="Exact action arguments" className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-2xl bg-[var(--content-plate)] p-3 font-mono text-xs">{JSON.stringify(action.args, null, 2) ?? "No arguments"}</pre>
      </section>)}</div></div>}
      {destination && !harnessTurn && utterance.awaiting && <div className="voice-contract-row"><span>Review</span><pre aria-label="Exact Harness action preview" className="min-w-0 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-2xl bg-[var(--content-plate)] p-3 font-mono text-xs">{utterance.awaiting.preview}</pre></div>}
      <div className="voice-contract-row"><span>Doing</span><span>{activeStep ? `${activeStep.label} · ${(elapsed / 1000).toFixed(1)}s` : "No action running"}</span></div>
      <div className="voice-contract-row"><span>Result</span><div>{utterance.result?.say ?? "Waiting for the result"}{receipt.data && <button type="button" className="quiet-action ml-2" disabled={undoing || orb !== "idle" || pendingReview} onClick={() => void undo()}>{undoing ? "Undoing…" : "Undo file action"}</button>}</div></div>
      {destination && utterance.result && <section className="min-w-0 space-y-2" aria-label="Harness result details"><p className="instrument-label">Harness result details</p><pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-2xl bg-[var(--content-plate)] p-3 font-mono text-sm">{utterance.result.show}</pre></section>}
      {utterance.result && harnessTurn?.actions.filter(action => Boolean(dshHostUndoReceipt(action))).map(action => <button key={action.id} type="button" className="quiet-action" disabled={undoing || orb !== "idle" || pendingReview} onClick={() => void undoHarness(action)}>{undoing ? "Undoing…" : `Undo ${action.tool} action`}</button>)}
      {undoError && <p role="alert" className="settings-notice is-error">{undoError}</p>}
    </details>
  )
}
