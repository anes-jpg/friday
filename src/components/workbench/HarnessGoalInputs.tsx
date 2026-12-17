import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react"
import { CircleAlert, History, RefreshCw, Send } from "lucide-react"
import { Button } from "../ui/button"
import { Textarea } from "../ui/textarea"
import { isDesktop } from "../../lib/ipc"
import type { DshSession, DshStatus } from "../../lib/dsh-harness"
import { dshGoalSessionIdentity, dshGoalViewIdentity } from "../../lib/dsh-goals"
import { DSH_GOAL_INPUT_BYTES, getDshGoalInput, isCurrentDshGoalInputContext, listDshGoalInputs, loadDshGoalInputContext, submitDshGoalInput, type DshGoalInputContext, type DshGoalInputMode } from "../../lib/dsh-goal-inputs"
import { dshGoalInputEntryLabel, dshGoalInputEntryUncertain, getDshGoalInputJournal, type DshGoalInputEntry } from "../../lib/dsh-goal-input-journal"
import "../../styles/dsh-goal-inputs.css"

interface Props { session: DshSession; runtime: DshStatus | undefined; onContext: (context: DshGoalInputContext | null, mode: DshGoalInputMode) => void }
const modes: Array<{ value: DshGoalInputMode; label: string; detail: string }> = [
  { value: "followup", label: "Follow up", detail: "Add another instruction to this goal." },
  { value: "steer", label: "Steer", detail: "Request a change of direction." },
  { value: "inject", label: "Inject context", detail: "Add information to the current work." },
]
const message = (failure: unknown) => failure instanceof Error ? failure.message : String(failure)
/** The journal outlives panel remounts. The live destination does not. */
export function HarnessGoalInputs({ session, runtime, onContext }: Props) {
  const sessionKey = dshGoalSessionIdentity(session), viewKey = dshGoalViewIdentity(session, runtime)
  const journal = getDshGoalInputJournal(sessionKey)
  const snapshot = useSyncExternalStore(journal.subscribe, journal.getSnapshot, journal.getSnapshot)
  const [context, setContext] = useState<DshGoalInputContext | null>(null)
  const [contextFailure, setContextFailure] = useState("")
  const [historyFailure, setHistoryFailure] = useState("")
  const [sendFailure, setSendFailure] = useState("")
  const [reading, setReading] = useState(false)
  const [cursor, setCursor] = useState<number | null>(null)
  const [hasHistory, setHasHistory] = useState(false)
  const [checking, setChecking] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const live = useRef({ viewKey, session, runtime }); live.current = { viewKey, session, runtime }
  const epoch = useRef(0), sendLock = useRef(false), readLock = useRef(false)
  const current = isCurrentDshGoalInputContext(context, session, runtime) ? context : null
  const byteCount = new TextEncoder().encode(snapshot.draft.text).length
  const alreadySubmitted = snapshot.entries.some(entry => entry.request && entry.draftRevision === snapshot.draft.revision && entry.request.text === snapshot.draft.text && entry.request.mode === snapshot.draft.mode)
  const canSend = Boolean(isDesktop && current?.kind === "goal" && current.owner && snapshot.draft.text.trim() && byteCount <= DSH_GOAL_INPUT_BYTES && !sending && !alreadySubmitted && !snapshot.persistenceError)
  const refreshContext = useCallback(async () => {
    const scope = live.current, version = epoch.current
    try {
      const next = await loadDshGoalInputContext({ ...scope.session }, scope.runtime && { ...scope.runtime })
      if (version !== epoch.current || scope.viewKey !== live.current.viewKey) return
      setContext(next); setContextFailure("")
    } catch (reason) { if (version === epoch.current && scope.viewKey === live.current.viewKey) { setContext(null); setContextFailure(message(reason)) } }
  }, [])
  useEffect(() => {
    epoch.current += 1; setContext(null); onContext(null, snapshot.draft.mode)
    let disposed = false, timer: ReturnType<typeof setTimeout> | undefined
    async function refresh() {
      if (disposed) return
      if (isDesktop && document.visibilityState !== "hidden" && runtime?.running) await refreshContext()
      if (!disposed && runtime?.running) timer = setTimeout(() => void refresh(), 1800)
    }
    void refresh()
    return () => { disposed = true; epoch.current += 1; if (timer !== undefined) clearTimeout(timer) }
  }, [viewKey, refreshContext, onContext])
  useEffect(() => { onContext(current, snapshot.draft.mode) }, [context, viewKey, snapshot.draft.mode, onContext])
  async function readHistory(beforeSequence: number | null) {
    if (readLock.current || !isDesktop) return
    readLock.current = true; setReading(true)
    const captured = { ...session }, capturedKey = sessionKey
    try {
      const page = await listDshGoalInputs(captured, { beforeSequence, limit: 20 })
      if (capturedKey !== dshGoalSessionIdentity(live.current.session)) return
      for (const ticket of page.tickets) await journal.accept(ticket)
      if (capturedKey !== dshGoalSessionIdentity(live.current.session)) return
      setCursor(page.nextBeforeSequence); setHasHistory(true); setHistoryFailure("")
    } catch (reason) { if (capturedKey === dshGoalSessionIdentity(live.current.session)) setHistoryFailure(`Input history could not be read: ${message(reason)}`) }
    finally { readLock.current = false; if (capturedKey === dshGoalSessionIdentity(live.current.session)) setReading(false) }
  }
  useEffect(() => { void readHistory(null) }, [sessionKey])
  useEffect(() => {
    let disposed = false, timer: ReturnType<typeof setTimeout> | undefined
    const attempts = new Map<string, number>()
    async function pollOriginals() {
      if (disposed) return
      if (isDesktop && document.visibilityState !== "hidden") {
        const pending = journal.getSnapshot().entries.filter(entry => (attempts.get(entry.id) ?? 0) < 40
          && (!entry.ticket || !entry.ticket.senderClosed || Boolean(entry.ticket.actualFrame && !entry.ticket.progress?.segmentClosed))).slice(0, 8)
        for (const entry of pending) {
          if (disposed) return
          attempts.set(entry.id, (attempts.get(entry.id) ?? 0) + 1)
          try { await journal.accept(await getDshGoalInput(entry.owner, entry.id)) }
          catch (failure) { journal.readFailed(entry.id, failure) }
        }
      }
      if (!disposed) timer = setTimeout(() => void pollOriginals(), 1800)
    }
    void pollOriginals()
    return () => { disposed = true; if (timer !== undefined) clearTimeout(timer) }
  }, [journal, sessionKey])
  async function inspect(entry: DshGoalInputEntry) {
    if (checking) return
    setChecking(entry.id)
    try { await journal.accept(await getDshGoalInput(entry.owner, entry.id, true)) }
    catch (reason) { journal.readFailed(entry.id, reason) }
    finally { setChecking(null) }
  }
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sendLock.current || !canSend || !current?.owner || !isCurrentDshGoalInputContext(current, session, runtime)) return
    sendLock.current = true; setSending(true); setSendFailure("")
    let entry: DshGoalInputEntry | null = null
    try {
      // Retain the UUID, original exact owner and bytes synchronously before the first await.
      entry = journal.prepare(current.owner, snapshot.draft.mode, snapshot.draft.text, "desktop")
      if (!entry.request) throw new Error("The original input was not retained.")
      await journal.accept(await submitDshGoalInput(entry.request))
      // Draft is intentionally retained. A saved/queued receipt is not a successful task result.
    } catch (reason) { if (entry) journal.transportFailed(entry.id, reason); else setSendFailure(message(reason)) }
    finally { sendLock.current = false; setSending(false) }
  }
  return <section className="dsh-team-board dsh-goal-inputs" aria-label="Goal input and history">
    <header><div><History size={15} aria-hidden="true" /><strong>Input to this goal</strong><span className="dsh-team-state">{current?.kind === "goal" ? "Active goal destination" : "Saved input history"}</span></div><Button type="button" variant="ghost" size="sm" disabled={!isDesktop || sending} onClick={() => { void refreshContext(); void readHistory(null) }}><RefreshCw size={14} aria-hidden="true" />Refresh</Button></header>
    <p className="dsh-team-note">{current?.reason ?? "Read the current goal and runtime before sending. Existing drafts and original input IDs stay here."}</p>
    {current?.kind === "goal" && <form aria-label="Send input to the active goal" className="dsh-goal-input-form" onSubmit={event => void send(event)}>
      <fieldset className="dsh-goal-input-modes" disabled={sending}><legend>What should this message do?</legend>{modes.map(mode => <label key={mode.value} data-selected={snapshot.draft.mode === mode.value}><input type="radio" name={`goal-input-mode-${session.id}`} value={mode.value} checked={snapshot.draft.mode === mode.value} onChange={() => journal.setDraft(snapshot.draft.text, mode.value)} /><span><strong>{mode.label}</strong><small>{mode.detail}</small></span></label>)}</fieldset>
      <p className="dsh-team-note">These are requested modes. They do not guarantee interruption, queue position, or the turn in which your input will be used. Native admission records the actual placement.</p>
      <label className="dsh-team-field">Your input<Textarea aria-label="Goal input text" value={snapshot.draft.text} rows={4} maxLength={32_768} disabled={sending} onChange={event => journal.setDraft(event.target.value)} placeholder="Add a clarification, change direction, or supply context…" /><small>{byteCount.toLocaleString()} / {DSH_GOAL_INPUT_BYTES.toLocaleString()} UTF-8 bytes · kept as a draft here</small></label>
      <footer><Button type="button" size="sm" variant="ghost" disabled={sending || !snapshot.draft.text} onClick={() => journal.setDraft("")}>Start a new input</Button><Button type="submit" size="sm" variant="primary" disabled={!canSend}><Send size={14} aria-hidden="true" />{sending ? "Saving original input…" : alreadySubmitted ? "This draft already has an input record" : `Send ${modes.find(mode => mode.value === snapshot.draft.mode)?.label.toLowerCase()}`}</Button></footer>
    </form>}
    {current?.kind !== "goal" && snapshot.draft.text && <details className="dsh-team-history"><summary>Retained goal input draft</summary><pre tabIndex={0}>{snapshot.draft.text}</pre><p className="dsh-team-note">The destination is unavailable. This text has not been moved into an independent prompt.</p></details>}
    {[contextFailure, historyFailure, sendFailure, snapshot.persistenceError].filter(Boolean).map((failure, index) => <p key={`${index}:${failure}`} className="dsh-error" role="alert"><CircleAlert size={14} aria-hidden="true" />{failure}</p>)}
    {snapshot.persistenceNotice && <p className="dsh-team-note">{snapshot.persistenceNotice}</p>}
    <p className="dsh-team-note">Automatic checks are bounded and pause while this view is hidden. Inspect an original input to request a fresh read; it never resends the message.</p>
    <ol className="dsh-goal-input-history" aria-label="Saved original inputs">{snapshot.entries.map(entry => {
      const ticket = entry.ticket, progress = ticket?.progress, uncertain = dshGoalInputEntryUncertain(entry)
      const text = entry.request?.text ?? ticket?.text
      return <li key={entry.id} data-input-ticket={entry.id} data-state={uncertain ? "unconfirmed" : ticket?.state ?? "pending"}>
        <div className="dsh-goal-input-heading"><strong>{entry.mode} · {entry.origin.kind === "voice" ? "Voice" : "Typed"}</strong><span>{dshGoalInputEntryLabel(entry)}</span></div>
        <code>Input {entry.id}</code><p className="dsh-team-note">Original run {entry.owner.runId} · generation {entry.owner.runtimeGeneration}</p>
        {text !== undefined ? <p className="dsh-goal-input-text">{text}</p> : <p className="dsh-team-note">Text is hidden until you explicitly inspect this original input.</p>}
        {ticket?.actualFrame && <p className="dsh-team-note">Actually admitted at turn {ticket.actualFrame.turn}, step {ticket.actualFrame.step}. This is placement evidence.</p>}
        {uncertain && <div role="status" className="dsh-team-reconcile"><strong>Outcome or attribution remains unconfirmed</strong>{Object.entries(entry.uncertainty).map(([stage, detail]) => <p key={stage}>{stage}: {detail}</p>)}{entry.progressUncertainty && <p>{entry.progressUncertainty}</p>}{entry.evidenceConflict && <p>{entry.evidenceConflict}</p>}{!ticket && entry.transportError && <p>{entry.transportError}</p>}<p>The original input is retained. Refresh and inspection do not replay it.</p></div>}
        {progress && !uncertain && <section className="dsh-goal-input-response" aria-label="Native associated response"><strong>{progress.association === "shared_batch" ? `Shared response for ${progress.batchTicketIds.length} inputs` : "Response associated with this input"}</strong><p className="dsh-team-note">Turn {progress.turn}, starting at step {progress.firstStep}{progress.throughStep !== null ? `, witnessed through step ${progress.throughStep}` : " · no response step witnessed yet"}. {progress.segmentClosed ? "This response segment ended; check whether it meets your request." : "This response segment is still open."}</p>{progress.responseText && <pre tabIndex={0}>{progress.responseText}</pre>}{progress.responseTruncated && <p className="dsh-team-note">Response preview is truncated at the native byte limit.</p>}{progress.actionIds.length > 0 && <details><summary>{progress.actionIds.length} associated native action records</summary><p>These IDs identify actions in the session’s separate review controls. A response or call reference never approves them.</p><ul>{progress.actionIds.map(id => <li key={id}><code>{id}</code></li>)}</ul></details>}</section>}
        {ticket && !progress && <p className="dsh-team-note">No causal response segment is confirmed yet. The latest session reply is not substituted here.</p>}
        {entry.transportError && ticket && <p className="dsh-team-note">An earlier receipt was lost; this exact saved UUID was later found. The original transport note is retained.</p>}
        {entry.lastReadError && <p className="dsh-error" role="alert">Original input is still unreadable: {entry.lastReadError}</p>}
        <div className="dsh-goal-input-row-actions"><Button type="button" variant="outline" size="sm" disabled={!isDesktop || Boolean(checking)} onClick={() => void inspect(entry)}>{checking === entry.id ? "Inspecting original…" : "Inspect original input"}</Button>{text && <Button type="button" variant="ghost" size="sm" disabled={sending || Boolean(snapshot.draft.text)} onClick={() => journal.setDraft(text, entry.request?.mode ?? ticket?.requestedMode ?? "followup")}>Copy text into a new draft</Button>}</div>
      </li>
    })}</ol>
    {!snapshot.entries.length && <p className="dsh-team-note">{reading ? "Reading saved input history…" : hasHistory ? "No saved goal inputs in this session." : "Input history has not been loaded."}</p>}
    {cursor !== null && <Button type="button" size="sm" variant="ghost" disabled={reading} onClick={() => void readHistory(cursor)}>{reading ? "Reading…" : "Load older inputs"}</Button>}
  </section>
}
