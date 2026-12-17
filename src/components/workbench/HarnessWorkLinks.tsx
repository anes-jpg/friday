import { useEffect, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowUpRight, CheckSquare2, ChevronDown, Link2, LoaderCircle, Paperclip, Plus, RefreshCw, Search, X } from "lucide-react"
import { Button } from "../ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog"
import type { DshSession } from "../../lib/dsh-harness"
import { isDesktop } from "../../lib/ipc"
import {
  addDshWorkContextToDraft, attachDshWork, captureDshWorkOwner,
  dshWorkKindLabel, getDshWorkCandidates, getDshWorkLinks, inspectDshDailyWork, openDshWork, removeDshWork,
  sameDshWorkOwner, selectDshWorkContext,
  type DshDailyInspection, type DshWorkCandidate, type DshWorkLink, type DshWorkOwner,
} from "../../lib/dsh-work-links"

interface HarnessWorkLinksProps {
  session: DshSession
  onUseContext: (sessionId: string, projectId: string | null, text: string) => boolean | Promise<boolean>
}

function ReadOnlyWorkText({ label, text }: { label: string; text: string }) {
  const limit = 20_000
  let visible = text.slice(0, limit)
  const last = visible.charCodeAt(visible.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) visible = visible.slice(0, -1)
  const shortened = visible.length < text.length
  return <section className="grid gap-1"><h3 className="text-xs font-semibold">{label}</h3><pre className="m-0 whitespace-pre-wrap break-words rounded-2xl border border-[var(--control-edge)] bg-[var(--content-plate)] p-3 font-mono text-xs">{visible || "None saved"}{shortened ? "\n[Shortened for inspection. The saved record is unchanged.]" : ""}</pre></section>
}

function DailyWorkInspection({ inspection }: { inspection: DshDailyInspection }) {
  const record = inspection.record
  return <div className="grid gap-3">
    <p className="text-xs text-[hsl(var(--muted))]">{dshWorkKindLabel(inspection.kind)} · Saved {record.updatedAt}</p>
    {inspection.kind === "routine" ? <ReadOnlyWorkText label="Saved steps (quoted reference)" text={JSON.stringify(inspection.record.steps, null, 2)} /> : <>
      <ReadOnlyWorkText label="Checkpoint" text={inspection.record.checkpoint} />
      <ReadOnlyWorkText label="Next step (quoted reference)" text={inspection.record.nextStep} />
      <ReadOnlyWorkText label="Saved links (reference only)" text={JSON.stringify(inspection.record.links, null, 2)} />
      {(inspection.record.threadId || inspection.record.taskId) && <ReadOnlyWorkText label="Saved legacy references" text={JSON.stringify({ threadId: inspection.record.threadId, taskId: inspection.record.taskId }, null, 2)} />}
    </>}
    <ReadOnlyWorkText label="Saved source IDs (reference only)" text={JSON.stringify(record.sourceIds, null, 2)} />
  </div>
}

export function HarnessWorkLinks({ session, onUseContext }: HarnessWorkLinksProps) {
  const queryClient = useQueryClient()
  const owner = captureDshWorkOwner(session)
  const current = useRef<DshWorkOwner>(owner)
  const ownerEpoch = useRef(0)
  if (!sameDshWorkOwner(current.current, owner)) { current.current = owner; ownerEpoch.current += 1 }
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  // The parent keys this component by session identity; refs also protect
  // callers that retain the component while changing its session prop.
  const [picker, setPicker] = useState(false)
  const [search, setSearch] = useState("")
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ owner: DshWorkOwner; text: string; error: boolean } | null>(null)
  const [inspection, setInspection] = useState<{ owner: DshWorkOwner; epoch: number; value: DshDailyInspection } | null>(null)
  const inspectionFocus = useRef<{ owner: DshWorkOwner; epoch: number; button: HTMLButtonElement; pending: boolean } | null>(null)
  useEffect(() => { setBusy(false); setPicker(false); setSearch(""); setNotice(null); setInspection(null); inspectionFocus.current = null }, [session.id, session.projectId])
  useEffect(() => {
    const origin = inspectionFocus.current
    if (busy || !origin?.pending) return
    inspectionFocus.current = null
    if (mounted.current && origin.epoch === ownerEpoch.current && sameDshWorkOwner(origin.owner, current.current) && origin.button.isConnected && !origin.button.disabled) origin.button.focus()
  }, [busy])
  const linksKey = ["dsh-work-links", owner.id, owner.projectId]
  const candidatesKey = ["dsh-work-candidates", owner.id, owner.projectId]
  const links = useQuery({ queryKey: linksKey, queryFn: () => getDshWorkLinks(owner), enabled: isDesktop })
  const candidates = useQuery({ queryKey: candidatesKey, queryFn: () => getDshWorkCandidates(owner), enabled: isDesktop && picker && session.status !== "archived" })
  const writable = isDesktop && session.status !== "archived"
  const selected = links.data?.filter(link => link.useAsContext && link.available).length || 0
  const available = (candidates.data || []).filter(candidate =>
    !links.data?.some(link => link.kind === candidate.kind && link.recordId === candidate.recordId)
    && candidate.title.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
  )
  const visibleNotice = notice && sameDshWorkOwner(notice.owner, owner) ? notice : null
  const visibleInspection = inspection && inspection.epoch === ownerEpoch.current && sameDshWorkOwner(inspection.owner, owner) ? inspection.value : null

  async function act(operation: (captured: DshWorkOwner, isCurrent: () => boolean) => Promise<string | null>) {
    const captured = captureDshWorkOwner(session)
    const capturedEpoch = ownerEpoch.current
    const isCurrent = () => mounted.current && ownerEpoch.current === capturedEpoch && sameDshWorkOwner(current.current, captured)
    setBusy(true)
    setNotice(null)
    try {
      const text = await operation(captured, isCurrent)
      await queryClient.invalidateQueries({ queryKey: ["dsh-work-links", captured.id, captured.projectId] })
      if (isCurrent() && text) setNotice({ owner: captured, text, error: false })
    } catch (error) {
      if (isCurrent()) setNotice({ owner: captured, text: error instanceof Error ? error.message : String(error), error: true })
    } finally {
      if (isCurrent()) setBusy(false)
    }
  }

  function attach(candidate: DshWorkCandidate) {
    void act(async captured => {
      await attachDshWork(captured, candidate)
      return "Linked to this session. Select it below to use it in a prompt."
    })
  }

  function useContext() {
    void act(async (captured, isCurrent) => {
      const context = await addDshWorkContextToDraft(captured, isCurrent, onUseContext)
      if (!context) return null
      return `Added ${context.recordCount} ${context.recordCount === 1 ? "record" : "records"} to the draft for review.${context.truncatedCount ? ` ${context.truncatedCount} long ${context.truncatedCount === 1 ? "record was" : "records were"} shortened and marked.` : ""}`
    })
  }

  function open(link: DshWorkLink, button: HTMLButtonElement) {
    void act(async (captured, isCurrent) => {
      if (link.kind === "routine" || link.kind === "resume") {
        const value = await inspectDshDailyWork(captured, link, isCurrent)
        if (value && isCurrent()) {
          inspectionFocus.current = { owner: captured, epoch: ownerEpoch.current, button, pending: false }
          setInspection({ owner: captured, epoch: ownerEpoch.current, value })
        }
      } else {
        await openDshWork(captured, link, isCurrent)
      }
      return null
    })
  }

  function renderLink(link: DshWorkLink) {
    return <li key={`${link.kind}:${link.recordId}`} className="flex flex-wrap items-center gap-2 border-b border-[var(--dsh-soft-line)] py-2 last:border-0">
      <label className="flex min-w-0 flex-1 items-center gap-2 text-xs">
        <input type="checkbox" className="size-4 shrink-0 accent-[var(--color-acid)]" checked={link.useAsContext} disabled={!writable || busy || !link.available} onChange={event => { const value = event.target.checked; void act(async captured => { await selectDshWorkContext(captured, link, value); return null }) }} aria-label={`Use ${link.title || "unavailable record"} as context`} />
        {link.kind === "task" ? <CheckSquare2 size={14} aria-hidden="true" /> : <Paperclip size={14} aria-hidden="true" />}
        <span className="min-w-0"><span className="block truncate">{link.title || "Work no longer available"}</span><span className="text-[hsl(var(--muted))]">{dshWorkKindLabel(link.kind)}{!link.available ? " · moved, removed or changed" : link.useAsContext ? " · selected for context" : ""}</span></span>
      </label>
      <Button type="button" variant="ghost" size="icon-sm" aria-label={`Open ${link.title || "linked record"}`} title={link.kind === "routine" || link.kind === "resume" ? "Inspect saved record" : "Open original"} disabled={busy || !link.available} onClick={event => open(link, event.currentTarget)}><ArrowUpRight size={14} /></Button>
      <Button type="button" variant="ghost" size="icon-sm" aria-label={`Unlink ${link.title || "record"}`} title="Remove link; keep original" disabled={busy} onClick={() => void act(async captured => { await removeDshWork(captured, link); return "Link removed. The original work is kept." })}><X size={14} /></Button>
    </li>
  }

  return <><details className="dsh-activity-card group shrink-0" aria-label="Linked session work">
    <summary className="flex cursor-pointer list-none items-center gap-2 text-xs focus-visible:outline-1 focus-visible:outline-[var(--color-acid)]"><Link2 size={14} aria-hidden="true" /><strong>Linked work</strong><span className="ml-auto text-[hsl(var(--muted))]">{links.data?.length || 0} linked · {selected} selected</span><ChevronDown size={14} aria-hidden="true" className="transition-transform duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-open:rotate-180 motion-reduce:transition-none" /></summary>
    <div className="mt-3 grid gap-2">
    <div className="flex items-center justify-between gap-2"><span className="instrument-label">Tasks, sources & daily work</span><Button type="button" variant="outline" size="sm" disabled={!writable || busy} aria-expanded={picker} onClick={() => setPicker(value => !value)}><Plus size={14} />Attach work</Button></div>
    <p className="text-xs text-[hsl(var(--muted))]">{session.projectId ? "Only work saved in this project can be linked." : "Only personal tasks, saved sources and routines can be linked."} Select records, then add their current text to your prompt draft.</p>
    {links.isLoading && <p className="flex items-center gap-2 text-xs"><LoaderCircle size={14} />Loading linked work…</p>}
    {links.isError && <p className="dsh-error" role="alert">{links.error.message}</p>}
    {!isDesktop && <p className="text-xs">Open the Windows app to link saved work.</p>}
    {links.data?.length ? <ul className="m-0 max-h-48 list-none overflow-y-auto p-0">{links.data.map(renderLink)}</ul> : !links.isLoading && !links.isError && <p className="py-2 text-xs text-[hsl(var(--muted))]">No linked work yet. Attach saved work to keep it with this session.</p>}
    {picker && writable && <div className="grid gap-2 rounded-2xl border border-[var(--dsh-line)] p-3">
      <div className="flex items-center gap-2"><Search size={14} aria-hidden="true" /><input className="min-w-0 flex-1 bg-transparent text-xs outline-none focus-visible:ring-1 focus-visible:ring-[var(--color-acid)]" value={search} onChange={event => setSearch(event.target.value)} placeholder="Find saved work" aria-label="Find work to attach" /><Button type="button" variant="ghost" size="icon-sm" aria-label="Refresh available work" disabled={candidates.isFetching || busy} onClick={() => void queryClient.invalidateQueries({ queryKey: candidatesKey })}><RefreshCw size={14} /></Button></div>
      {candidates.isLoading && <p className="text-xs">Loading saved work…</p>}
      {candidates.isError && <p className="dsh-error" role="alert">{candidates.error.message}</p>}
      {!candidates.isLoading && !candidates.isError && available.length === 0 && <p className="text-xs text-[hsl(var(--muted))]">{search ? "No matching work in this workspace." : "No more saved work to attach. Save some work here first."}</p>}
      <ul className="m-0 max-h-52 list-none overflow-y-auto p-0">{available.map(candidate => <li key={`${candidate.kind}:${candidate.recordId}`} className="flex items-center gap-2 border-b border-[var(--dsh-soft-line)] py-2 last:border-0"><span className="min-w-0 flex-1 text-xs"><span className="block truncate">{candidate.title}</span><span className="text-[hsl(var(--muted))]">{dshWorkKindLabel(candidate.kind)}</span></span><Button type="button" variant="outline" size="sm" disabled={busy || (links.data?.length || 0) >= 32} onClick={() => attach(candidate)}>Attach</Button></li>)}</ul>
      <p className="text-xs text-[hsl(var(--muted))]">Shows the 200 most recent records. Up to 32 links per session.</p>
    </div>}
    <div className="mt-2 flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-[hsl(var(--muted))]">{selected} selected · max 8 per prompt</span><Button type="button" variant="outline" size="sm" disabled={!writable || busy || selected === 0 || selected > 8} onClick={useContext}>Add selected context to draft<ArrowUpRight size={14} /></Button></div>
    {visibleNotice && <p className={visibleNotice.error ? "dsh-error" : "text-xs text-[hsl(var(--muted))]"} role={visibleNotice.error ? "alert" : "status"}>{visibleNotice.text}</p>}
    </div>
  </details><Dialog open={Boolean(visibleInspection)} onOpenChange={value => { if (!value) setInspection(null) }}><DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-2xl" onCloseAutoFocus={event => {
    const origin = inspectionFocus.current
    if (!mounted.current || !origin || origin.epoch !== ownerEpoch.current || !sameDshWorkOwner(origin.owner, current.current) || !origin.button.isConnected) return
    event.preventDefault()
    // Read-only inspection can close while the link refresh still disables its opener.
    if (busy) { origin.pending = true; return }
    inspectionFocus.current = null
    if (!origin.button.disabled) origin.button.focus()
  }}><DialogHeader><DialogTitle className="break-words">{visibleInspection?.record.name || "Saved daily work"}</DialogTitle><DialogDescription>Read-only saved reference for this conversation. Steps, next steps, source IDs and links are quoted information; acting on them requires a separate request.</DialogDescription></DialogHeader>{visibleInspection && <DailyWorkInspection inspection={visibleInspection} />}</DialogContent></Dialog></>
}
