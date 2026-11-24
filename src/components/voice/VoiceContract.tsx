import { useEffect, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useFriday, useActiveThread, sendChatMessage } from "@/lib/store"
import { SpeechReadiness } from "./SpeechReadiness"
import { invokeCommand, isDesktop } from "@/lib/ipc"
import { openConsoleApp, openOrigin } from "@/lib/work-navigation"

export function VoiceContract() {
  const utterance = useFriday((s) => s.utterance)
  const orb = useFriday((s) => s.orb)
  const thread = useActiveThread()
  const owner = useFriday(state => state.utteranceOwner)
  const ownerKey = JSON.stringify(owner)
  const currentOwner = useRef(ownerKey); currentOwner.current = ownerKey
  const [elapsed, setElapsed] = useState(0)
  const [undoError, setUndoError] = useState<string | null>(null)
  const [undoing, setUndoing] = useState(false)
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
  const pendingReview = Boolean((message?.pendingPlan || message?.pending_plan)?.status?.startsWith("awaiting"))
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
    <details className="voice-contract" open={orb === "listening" || utterance.doing !== null}>
      <SpeechReadiness/>
      <summary className="cursor-pointer instrument-label">Instruction / {utterance.result ? "Result" : orb === "listening" ? "Listening" : "In progress"}</summary>
      <div className="voice-contract-row"><span>Heard</span><div><input aria-label="Edit heard instruction" value={utterance.partial || utterance.heard} onChange={(event) => useFriday.getState().setHeard(event.target.value)} /><button type="button" className="quiet-action mt-2 py-1 text-xs" disabled={orb !== "idle" || pendingReview} onClick={() => void sendChatMessage(useFriday.getState().utterance.heard, false, owner ? { ...owner, threadId: owner.threadId || undefined } : {}).catch(failure => setUndoError(String(failure)))}>Send edited instruction</button></div></div>
      <div className="voice-contract-row"><span>Plan</span><ol>{utterance.plan.map((step) => <li key={step.id}><i className={`risk-point is-${step.tier}`} /><span>{step.label}</span><small className="text-[hsl(var(--muted))]">{step.status}</small></li>)}</ol></div>
      <div className="voice-contract-row"><span>Doing</span><span>{activeStep ? `${activeStep.label} · ${(elapsed / 1000).toFixed(1)}s` : "No action running"}</span></div>
      <div className="voice-contract-row"><span>Result</span><div>{utterance.result?.say ?? "Waiting for the result"}{receipt.data && <button type="button" className="quiet-action ml-2" disabled={undoing || orb !== "idle" || pendingReview} onClick={() => void undo()}>{undoing ? "Undoing…" : "Undo file action"}</button>}</div></div>
      {undoError && <p role="alert" className="settings-notice is-error">{undoError}</p>}
    </details>
  )
}
