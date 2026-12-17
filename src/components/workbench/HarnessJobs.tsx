import { useCallback, useEffect, useRef, useState } from "react"
import { ChevronDown, CircleAlert, RefreshCw, Square, Terminal, WifiOff } from "lucide-react"
import { Button } from "../ui/button"
import { isDesktop } from "../../lib/ipc"
import { dshRuntimeMatchesSession, type DshSession, type DshStatus } from "../../lib/dsh-harness"
import { DSH_JOBS_PAGE_LIMIT, appendDshJobOutput, canAdvanceDshJob, canStopDshJob, createDshJobOutputBuffer, createDshJobsResponseGate, dshJobActionAnchor, dshJobStatusLabel, dshJobsViewIdentity, isDshJobConnected, isDshJobSettled, isDshJobTerminal, listDshJobs, readDshJobOutput, stopDshJob, type DshJob, type DshJobPage } from "../../lib/dsh-jobs"
import "@/styles/dsh-jobs.css"

interface Props { session: DshSession; runtime: DshStatus | undefined }
const failureText = (failure: unknown) => failure instanceof Error ? failure.message : String(failure)
const timeText = (value: number | null) => value !== null && value > 0 ? new Date(value).toLocaleString() : "Not recorded"
const evidenceText = (value: unknown) => {
  const full = JSON.stringify(value, null, 2) ?? "null"
  return full.length > 32_768 ? full.slice(0, 32_768) + "\n[Display limited to 32,768 characters. Saved native evidence is retained.]" : full
}

function JobOutput({ job, session, connected, onJob }: { job: DshJob; session: DshSession; connected: boolean; onJob: (value: DshJob) => void }) {
  const identity = JSON.stringify([session.id, session.projectId, session.sdkSessionId, job.id, job.action.id, job.runtimeGeneration])
  const gate = useRef(createDshJobsResponseGate())
  gate.current.setOwner(identity)
  const currentJob = useRef(job)
  if (canAdvanceDshJob(currentJob.current, job)) currentJob.current = job
  const currentBuffer = useRef(createDshJobOutputBuffer(job))
  const [buffer, setBuffer] = useState(currentBuffer.current)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const reading = useRef(false)

  const read = useCallback(async () => {
    if (!isDesktop || reading.current) return
    const request = gate.current.begin("output")
    const capturedJob = structuredClone(currentJob.current), after = currentBuffer.current.cursor
    reading.current = true; setLoading(true)
    try {
      const page = await readDshJobOutput({ ...session }, capturedJob, after)
      if (!gate.current.accepts(request)) return
      const next = appendDshJobOutput(currentBuffer.current, page)
      currentBuffer.current = next; setBuffer(next); setError("")
      if (canAdvanceDshJob(currentJob.current, page.job)) { currentJob.current = page.job; onJob(page.job) }
    } catch (failure) {
      if (gate.current.accepts(request)) setError(failureText(failure))
    } finally {
      if (gate.current.accepts(request)) { reading.current = false; setLoading(false) }
    }
  }, [identity, onJob])

  useEffect(() => {
    let disposed = false, timer: number | undefined
    async function poll() {
      if (disposed) return
      if (document.visibilityState !== "hidden") await read()
      if (!disposed && (currentBuffer.current.hasMore || !isDshJobTerminal(currentJob.current) || connected && !isDshJobSettled(currentJob.current))) {
        timer = window.setTimeout(() => void poll(), currentBuffer.current.hasMore ? 120 : 1200)
      }
    }
    void poll()
    return () => { disposed = true; gate.current.invalidate(); reading.current = false; if (timer !== undefined) window.clearTimeout(timer) }
  }, [identity, read, connected])

  return <section className="dsh-job-output" aria-label={"Saved output for " + job.label} aria-busy={loading}>
    <header><div><strong>Process output</strong><span>stdout and stderr · saved byte stream</span></div><Button type="button" size="sm" variant="outline" disabled={loading || !isDesktop} onClick={() => void read()}><RefreshCw size={13} aria-hidden="true" />{loading ? "Reading…" : buffer.hasMore ? "Read next output" : "Refresh output"}</Button></header>
    <p className="dsh-jobs-note" role="status">Read through byte {buffer.cursor.toLocaleString()} of {buffer.end.toLocaleString()}.{buffer.hasMore ? " More saved output is available." : ""}</p>
    {error && <p className="dsh-error" role="alert">{error} Previously loaded output remains below.</p>}
    {buffer.discardedBefore > 0 && <p className="dsh-job-gap"><CircleAlert size={13} aria-hidden="true" />The display keeps the latest 128 KiB. Earlier displayed bytes before {buffer.discardedBefore.toLocaleString()} have been removed from this view.</p>}
    {buffer.gaps.map((gap, index) => <p className="dsh-job-gap" key={String(gap.from) + ":" + gap.to + ":" + index}><CircleAlert size={13} aria-hidden="true" />Output bytes {gap.from.toLocaleString()}–{gap.to.toLocaleString()} are unavailable: {gap.reason}</p>)}
    {buffer.chunks.length ? <pre tabIndex={0} aria-label={"Process output for job " + job.id} aria-live="off">{buffer.chunks.map(chunk => <span className="dsh-job-output-chunk" data-channel={chunk.channel} key={String(chunk.start) + ":" + chunk.end}><span className="dsh-job-output-channel">[{chunk.channel}{chunk.lossy ? " · invalid bytes replaced" : ""}] </span>{chunk.text}</span>)}</pre> : <p className="dsh-jobs-note">{loading ? "Reading saved output…" : job.status === "awaiting_review" ? "The command is waiting for review. No process output has been recorded." : "No process output has been recorded for this job."}</p>}
    <p className="dsh-jobs-note">This view has its own cursor. Reading here does not consume the model’s output or rerun the command.</p>
  </section>
}

function JobEvidence({ job }: { job: DshJob }) {
  const actionHref = "#" + encodeURIComponent(dshJobActionAnchor(job))
  const receipt = job.action.result?.receipt_id
  return <details className="dsh-job-evidence">
    <summary>Review and result evidence<ChevronDown size={13} aria-hidden="true" /></summary>
    <dl><dt>Action</dt><dd><a href={actionHref}>{job.action.id}</a></dd><dt>Request</dt><dd><code>{job.action.requestId}</code></dd>{job.action.runId && <><dt>Native run</dt><dd><code>{job.action.runId}</code></dd></>}{job.upstreamJobId && <><dt>Harness mirror</dt><dd><code>{job.upstreamJobId}</code></dd></>}{receipt && <><dt>Result receipt</dt><dd><a href={actionHref}><code>{receipt}</code></a></dd></>}<dt>Process start gate</dt><dd>{job.spawnAttempted ? "Attempt recorded" : "Native start was not attempted"}</dd><dt>Started</dt><dd>{timeText(job.startedAt)}</dd><dt>Joined</dt><dd>{timeText(job.joinedAt)}</dd><dt>Runtime</dt><dd><code>{job.action.runtimeId}</code></dd><dt>Generation</dt><dd><code>{job.runtimeGeneration}</code></dd></dl>
    <strong>Exact saved command arguments</strong><pre tabIndex={0} aria-label={"Saved command arguments for " + job.id}>{evidenceText(job.action.args)}</pre>
    {job.result !== null && <><strong>Saved job result</strong><pre tabIndex={0} aria-label={"Saved result for " + job.id}>{evidenceText(job.result)}</pre></>}
    {job.action.result !== null && <><strong>Native action result</strong><pre tabIndex={0} aria-label={"Native action result for " + job.id}>{evidenceText(job.action.result)}</pre></>}
  </details>
}

function Jobs({ session, runtime, identity }: Props & { identity: string }) {
  const gate = useRef(createDshJobsResponseGate())
  gate.current.setOwner(identity)
  const [page, setPage] = useState<DshJobPage | null>(null)
  const pageRef = useRef<DshJobPage | null>(null)
  const knownJobs = useRef(new Map<string, DshJob>())
  const [offset, setOffset] = useState(0)
  const [selected, setSelected] = useState<DshJob | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [notices, setNotices] = useState<Record<string, string>>({})
  const [stopErrors, setStopErrors] = useState<Record<string, string>>({})
  const [pending, setPending] = useState<string[]>([])
  const pendingRef = useRef(new Set<string>())
  const live = dshRuntimeMatchesSession(runtime, session)
  const settleStopMessages = useCallback((job: DshJob) => {
    if (!isDshJobSettled(job)) return
    setStopErrors(values => {
      if (!values[job.id]) return values
      const next = { ...values }
      delete next[job.id]
      return next
    })
    setNotices(values => values[job.id]
      ? { ...values, [job.id]: "Latest saved native evidence shows " + dshJobStatusLabel(job.status).toLowerCase() + (job.spawnAttempted ? "; process settlement is recorded." : "; native process start was not attempted.") }
      : values)
  }, [])
  const remember = useCallback((job: DshJob) => {
    const known = knownJobs.current.get(job.id)
    if (known && !canAdvanceDshJob(known, job)) return
    knownJobs.current.set(job.id, job)
    settleStopMessages(job)
    setSelected(previous => previous?.id === job.id && canAdvanceDshJob(previous, job) ? job : previous)
    const previous = pageRef.current
    if (previous) {
      const next = { ...previous, items: previous.items.map(value => value.id === job.id && canAdvanceDshJob(value, job) ? job : value) }
      pageRef.current = next
      setPage(next)
    }
  }, [settleStopMessages])
  const loadSaved = useCallback(async (requestedOffset: number, quiet = false) => {
    if (!isDesktop) return
    const request = gate.current.begin("list")
    if (!quiet) setLoading(true)
    try {
      const next = await listDshJobs({ ...session }, requestedOffset)
      if (!gate.current.accepts(request)) return
      const merged = { ...next, items: next.items.map(job => {
        const known = knownJobs.current.get(job.id)
        if (known && !canAdvanceDshJob(known, job)) return known
        knownJobs.current.set(job.id, job)
        settleStopMessages(job)
        return job
      }) }
      pageRef.current = merged
      setPage(merged)
      setSelected(previous => {
        if (!previous) return next.items.find(job => !isDshJobTerminal(job)) || next.items[0] || null
        const current = next.items.find(job => job.id === previous.id)
        return current && canAdvanceDshJob(previous, current) ? current : previous
      })
      setError("")
      if (!next.items.length && requestedOffset > 0) setOffset(Math.max(0, Math.floor((next.total - 1) / DSH_JOBS_PAGE_LIMIT) * DSH_JOBS_PAGE_LIMIT))
    } catch (failure) {
      if (gate.current.accepts(request)) setError(failureText(failure))
    } finally { if (gate.current.accepts(request)) setLoading(false) }
  }, [identity, settleStopMessages])
  useEffect(() => {
    let disposed = false, timer: number | undefined
    async function poll(initial: boolean) {
      if (disposed) return
      if (initial || document.visibilityState !== "hidden") await loadSaved(offset, !initial)
      if (!disposed && (live || pageRef.current?.items.some(job => !isDshJobTerminal(job)))) timer = window.setTimeout(() => void poll(false), 1600)
    }
    void poll(true)
    return () => { disposed = true; gate.current.begin("list"); if (timer !== undefined) window.clearTimeout(timer) }
  }, [identity, offset, loadSaved])
  useEffect(() => () => gate.current.invalidate(), [identity])

  async function stop(job: DshJob) {
    const latest = knownJobs.current.get(job.id) || job
    if (!canStopDshJob(latest, session) || pendingRef.current.has(job.id)) return
    const captured = structuredClone(latest), request = gate.current.begin("stop:" + job.id)
    pendingRef.current.add(job.id); setPending([...pendingRef.current])
    setStopErrors(values => ({ ...values, [job.id]: "" }))
    try {
      const result = await stopDshJob({ ...session }, captured)
      if (!gate.current.accepts(request)) return
      const known = knownJobs.current.get(result.id)
      if (known && !canAdvanceDshJob(known, result)) {
        setNotices(values => ({ ...values, [job.id]: "A later saved native update is already shown. The older stop reply was ignored." }))
        return
      }
      remember(result)
      setNotices(values => ({ ...values, [job.id]: isDshJobSettled(result) ? "Native job settled as " + dshJobStatusLabel(result.status).toLowerCase() + "." : "Stop request recorded. Waiting for native process settlement; the job is not yet finished." }))
      void loadSaved(offset, true)
    } catch (failure) {
      if (gate.current.accepts(request)) {
        const known = knownJobs.current.get(job.id)
        const message = known && isDshJobSettled(known)
          ? "The stop reply could not be read: " + failureText(failure) + " Latest saved native status: " + dshJobStatusLabel(known.status).toLowerCase() + "."
          : "The stop result is unconfirmed: " + failureText(failure) + " Refresh this job before assuming it stopped."
        setStopErrors(values => ({ ...values, [job.id]: message }))
      }
    } finally {
      if (gate.current.accepts(request)) { pendingRef.current.delete(job.id); setPending([...pendingRef.current]) }
    }
  }

  return <section className="dsh-jobs" aria-label="Background jobs" aria-busy={loading}>
    <header><div><Terminal size={15} aria-hidden="true" /><strong>Background work</strong><span className="dsh-jobs-state">{live ? "Owned session jobs" : <><WifiOff size={13} aria-hidden="true" />Saved jobs · runtime offline</>}</span></div><Button type="button" size="sm" variant="ghost" disabled={!isDesktop || loading} onClick={() => void loadSaved(offset)} aria-label="Refresh background jobs"><RefreshCw size={14} aria-hidden="true" />Refresh</Button></header>
    <p className="dsh-jobs-note">Reviewed commands keep their own process, output and result history here. New commands still require their native action review.</p>
    {!isDesktop && <p className="dsh-jobs-note">Background jobs require the FRIDAY Windows app. Browser preview does not run commands.</p>}
    {error && <p className="dsh-error" role="alert">{error}{page ? " Previously loaded saved jobs remain visible." : ""}</p>}
    {isDesktop && !page && loading && <p className="dsh-jobs-note" role="status">Loading saved jobs…</p>}
    {page && !page.items.length && <p className="dsh-jobs-note">No saved background jobs in this session. Ask for a project command; its exact native review appears before it can run.</p>}
    {page && page.items.length > 0 && <>
      <div className="dsh-job-list" aria-label="Saved background jobs">{page.items.map(job => <article className="dsh-job-card" data-status={job.status} data-selected={selected?.id === job.id} key={job.id}>
        <button type="button" className="dsh-job-select" aria-pressed={selected?.id === job.id} aria-label={"Open job: " + job.label} onClick={() => setSelected(previous => previous?.id === job.id && !canAdvanceDshJob(previous, job) ? previous : job)}><span><strong>{job.label}</strong><span className="dsh-job-status" data-active={!isDshJobTerminal(job) && job.status !== "awaiting_review"}>{dshJobStatusLabel(job.status)}</span></span><small>{job.action.tool} · {job.outputEnd.toLocaleString()} output bytes · {isDshJobConnected(job, session, runtime) ? "Current runtime" : "Saved runtime"}</small><code>{job.id}</code></button>
        {canStopDshJob(job, session) && <Button type="button" size="sm" variant="outline" disabled={pending.includes(job.id)} aria-label={"Request stop for " + job.label} onClick={() => void stop(job)}><Square size={12} aria-hidden="true" />{pending.includes(job.id) ? "Requesting stop…" : job.status === "stopping" ? "Retry stop" : "Stop"}</Button>}
        {notices[job.id] && <p className="dsh-jobs-note" role="status">{notices[job.id]}</p>}
        {stopErrors[job.id] && <p className="dsh-error" role="alert">{stopErrors[job.id]}</p>}
      </article>)}</div>
      <footer className="dsh-jobs-pagination"><span>Showing {Math.min(page.offset + 1, page.total).toLocaleString()}–{(page.offset + page.items.length).toLocaleString()} of {page.total.toLocaleString()} saved jobs</span><Button type="button" variant="ghost" size="sm" disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - DSH_JOBS_PAGE_LIMIT))}>Previous</Button><Button type="button" variant="ghost" size="sm" disabled={loading || offset + page.items.length >= page.total || offset + DSH_JOBS_PAGE_LIMIT > 100_000} onClick={() => setOffset(offset + DSH_JOBS_PAGE_LIMIT)}>Next</Button></footer>
    </>}
    {selected && <section className="dsh-job-detail" aria-label={"Background job: " + selected.label}>
      <header><div><strong>{selected.label}</strong><span className="dsh-job-status">{dshJobStatusLabel(selected.status)}</span></div>{canStopDshJob(selected, session) && <Button type="button" size="sm" variant="outline" disabled={pending.includes(selected.id)} aria-label={"Request stop for selected job " + selected.label} onClick={() => void stop(selected)}><Square size={12} aria-hidden="true" />{pending.includes(selected.id) ? "Requesting stop…" : selected.status === "stopping" ? "Retry stop" : "Stop job"}</Button>}<span className="dsh-jobs-note">{selected.action.root}</span></header>
      {selected.status === "awaiting_review" && <p className="dsh-job-review">This exact command is waiting for approval. <a href={"#" + encodeURIComponent(dshJobActionAnchor(selected))}>Open its native action review</a>.</p>}
      {selected.status === "stopping" && <p className="dsh-job-review" role="status">Stop was requested. This job stays unfinished until native process settlement is recorded.</p>}
      {selected.status === "interrupted" && <p className="dsh-job-review">This saved job was interrupted. It has not been silently restarted.</p>}
      {isDshJobTerminal(selected) && !isDshJobSettled(selected) && <p className="dsh-job-review" role="status">Process settlement is unconfirmed. A missing process ID does not prove no process ran. Inspect the original work if needed; saved evidence is retained and this job will not be replayed.</p>}
      {selected.error && <p className={selected.status === "failed" ? "dsh-error" : "dsh-jobs-note"} role={selected.status === "failed" ? "alert" : "status"}>{selected.error}</p>}
      {notices[selected.id] && <p className="dsh-jobs-note" role="status">{notices[selected.id]}</p>}
      {stopErrors[selected.id] && <p className="dsh-error" role="alert">{stopErrors[selected.id]}</p>}
      {!page?.items.some(job => job.id === selected.id) && <p className="dsh-jobs-note">This selected job is outside the current list page. Its output remains attached to its original saved job.</p>}
      <JobOutput key={selected.id + ":" + selected.runtimeGeneration} job={selected} session={session} connected={isDshJobConnected(selected, session, runtime)} onJob={remember} />
      <JobEvidence job={selected} />
    </section>}
  </section>
}

export function HarnessJobs({ session, runtime }: Props) {
  const identity = dshJobsViewIdentity(session, runtime)
  return <Jobs key={identity} identity={identity} session={session} runtime={runtime} />
}
