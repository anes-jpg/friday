import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { ChevronDown, ExternalLink, LoaderCircle, Pin, RefreshCw, Save, ShieldCheck, SlidersHorizontal, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { getHarnessWorkContextReceipts, getWorkContextPolicy, getWorkContextReceipts, getWorkMemorySnapshot, openWorkMemoryNode, previewWorkContext, saveWorkContextPolicy, useWorkContextReceipts, workMemoryKindLabels } from "@/lib/work-context"
import { sameWorkContextScope, workMemoryKinds, type HarnessWorkContextReceipt, type WorkContextPacket, type WorkContextPolicy, type WorkContextRequest, type WorkContextScope, type WorkMemoryNode, type WorkMemorySnapshot } from "@/lib/work-context-contract"
import { isDesktop } from "@/lib/ipc"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import "@/styles/work-memory.css"

export interface WorkContextInspectorProps {
  request: WorkContextRequest
  snapshot?: WorkMemorySnapshot | null
  selectedNode?: WorkMemoryNode | null
  onInspectNode?: (id: string) => void
  onPacket?: (packet: WorkContextPacket | null) => void
  compact?: boolean
  nodeActions?: ReactNode
}
function packetLabel(packet: WorkContextPacket): string {
  return packet.delivery === "submitted" ? "Submitted context" : packet.delivery === "uncertain" ? "Delivery uncertain" : packet.delivery === "prepared" ? "Prepared · not confirmed submitted" : "Preview · not sent"
}
export function WorkContextInspector({ request, snapshot, selectedNode, onInspectNode, onPacket, compact = false, nodeActions }: WorkContextInspectorProps) {
  const scopeKey = JSON.stringify(request.scope), requestKey = JSON.stringify(request)
  const owner = useRef(scopeKey), requestOwner = useRef(requestKey), epoch = useRef(0), callback = useRef(onPacket)
  owner.current = scopeKey; requestOwner.current = requestKey; callback.current = onPacket
  const [loadedPolicy, setPolicy] = useState<WorkContextPolicy | null>(null), [saved, setSaved] = useState<WorkContextPolicy | null>(null)
  const [ownSnapshot, setOwnSnapshot] = useState<WorkMemorySnapshot | null>(null), [packet, setPacket] = useState<WorkContextPacket | null>(null)
  const packetOwner = useRef("")
  const [query, setQuery] = useState(request.query), [busy, setBusy] = useState("load"), [error, setError] = useState(""), [notice, setNotice] = useState(""), [reload, setReload] = useState(0)
  const [savedReceipts, setSavedReceipts] = useState<WorkContextPacket[]>([]), [receiptError, setReceiptError] = useState("")
  const receipts = useWorkContextReceipts(state => state.packets)
  const scopedReceipts = useMemo(() => {
    const unique = new Set<string>()
    return (isDesktop ? savedReceipts : receipts).filter(value => value.delivery !== "preview" && sameWorkContextScope(value.scope, request.scope)).sort((left, right) => right.createdAt - left.createdAt).filter(value => {
      const key = value.requestId || value.fingerprint
      if (unique.has(key)) return false
      unique.add(key); return true
    }).slice(0, 12)
  }, [receipts, savedReceipts, scopeKey])
  const receipt = scopedReceipts[0]
  const policy = loadedPolicy && sameWorkContextScope(loadedPolicy.scope, request.scope) ? loadedPolicy : null
  const indexCandidate = snapshot === undefined ? ownSnapshot : snapshot
  const index = indexCandidate && sameWorkContextScope(indexCandidate.scope, request.scope) ? indexCandidate : null
  const activePacket = packet && packetOwner.current === requestKey && sameWorkContextScope(packet.scope, request.scope) ? packet : null
  const dirty = Boolean(policy && saved && sameWorkContextScope(saved.scope, request.scope) && JSON.stringify(policy) !== JSON.stringify(saved))
  useEffect(() => {
    const token = ++epoch.current, capturedScope = structuredClone(request.scope)
    setPolicy(null); setSaved(null); setPacket(null); setOwnSnapshot(null); setError(""); setNotice(""); setBusy("load")
    callback.current?.(null)
    void Promise.all([getWorkContextPolicy(capturedScope), snapshot === undefined ? getWorkMemorySnapshot(capturedScope) : Promise.resolve(null)]).then(([rules, graph]) => {
      if (token !== epoch.current || owner.current !== JSON.stringify(capturedScope)) return
      setPolicy(rules); setSaved(rules); setOwnSnapshot(graph)
    }).catch(failure => { if (token === epoch.current && owner.current === JSON.stringify(capturedScope)) setError(String(failure instanceof Error ? failure.message : failure)) }).finally(() => { if (token === epoch.current && owner.current === JSON.stringify(capturedScope)) setBusy("") })
    return () => { epoch.current++ }
  // The serialized scope is the ownership key; a parent may recreate request objects.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey, reload])
  useEffect(() => {
    let disposed = false, generation = 0
    const capturedScope = structuredClone(request.scope), capturedOwner = JSON.stringify(capturedScope)
    setSavedReceipts([]); setReceiptError("")
    const read = () => {
      if (document.hidden) return
      const token = ++generation
      void getWorkContextReceipts(capturedScope).then(values => { if (!disposed && token === generation && owner.current === capturedOwner) { setSavedReceipts(values); setReceiptError("") } }).catch(failure => { if (!disposed && token === generation && owner.current === capturedOwner) setReceiptError(String(failure instanceof Error ? failure.message : failure)) })
    }
    read()
    const timer = isDesktop ? window.setInterval(read, 6000) : null
    document.addEventListener("visibilitychange", read)
    return () => { disposed = true; if (timer !== null) window.clearInterval(timer); document.removeEventListener("visibilitychange", read) }
  // Scope serialization protects receipts from a newly selected folder.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey, reload])
  useEffect(() => { setQuery(request.query); setPacket(null); callback.current?.(null) }, [requestKey, request.query])
  const patch = (changes: Partial<WorkContextPolicy>) => {
    if (busy) return
    setPolicy(value => value ? { ...value, ...changes } : value); setPacket(null); setNotice(""); callback.current?.(null)
  }
  const rule = (mode: "automatic" | "pinned" | "excluded") => {
    if (!policy || !selectedNode) return
    const id = selectedNode.id
    patch({ pinnedNodeIds: mode === "pinned" ? [...new Set([...policy.pinnedNodeIds, id])] : policy.pinnedNodeIds.filter(value => value !== id),
      excludedNodeIds: mode === "excluded" ? [...new Set([...policy.excludedNodeIds, id])] : policy.excludedNodeIds.filter(value => value !== id) })
  }
  const act = async (preview: boolean) => {
    if (!policy || busy) return
    const capturedPolicy = structuredClone(policy), capturedRequest = structuredClone({ ...request, query }), capturedOwner = scopeKey, capturedRequestKey = requestKey, token = ++epoch.current
    setBusy(preview ? "preview" : "save"); setError(""); setNotice("")
    try {
      const current = dirty ? await saveWorkContextPolicy(capturedPolicy, saved?.revision ?? capturedPolicy.revision) : capturedPolicy
      if (token !== epoch.current || owner.current !== capturedOwner) return
      setPolicy(current); setSaved(current); setNotice(dirty ? `Context rules saved · revision ${current.revision}.` : "")
      if (preview) {
        const result = await previewWorkContext(capturedRequest)
        if (token !== epoch.current || owner.current !== capturedOwner || requestOwner.current !== capturedRequestKey) return
        if (result.policyRevision !== current.revision) throw new Error("Context rules changed while preparing this preview. Reload and preview again.")
        packetOwner.current = capturedRequestKey; setPacket(result); callback.current?.(result)
      }
    } catch (failure) { if (token === epoch.current && owner.current === capturedOwner) setError(String(failure instanceof Error ? failure.message : failure)) }
    finally { if (token === epoch.current && owner.current === capturedOwner) setBusy("") }
  }
  const open = async () => {
    if (!selectedNode) return
    const token = epoch.current, capturedOwner = scopeKey
    try { if (!await openWorkMemoryNode(selectedNode, index || undefined) && token === epoch.current && owner.current === capturedOwner) setError("This record has no available source view here. Its metadata is retained.") }
    catch (failure) { if (token === epoch.current && owner.current === capturedOwner) setError(String(failure instanceof Error ? failure.message : failure)) }
  }
  const selectedMode = selectedNode && policy?.excludedNodeIds.includes(selectedNode.id) ? "excluded" : selectedNode && policy?.pinnedNodeIds.includes(selectedNode.id) ? "pinned" : "automatic"
  const sameScope = !selectedNode || selectedNode.projectId === request.scope.projectId
  const provenance = selectedNode && index ? index.edges.filter(edge => edge.source === selectedNode.id || edge.target === selectedNode.id).slice(0, 12) : []
  return <section className={cn("work-context-inspector", compact && "is-compact")} aria-label="Additional work context">
    <header className="work-context-heading"><div><span className="instrument-label">You choose what travels</span><h3>Additional work context</h3></div><button type="button" className="work-context-icon" aria-label="Reload saved context rules" title="Reload saved rules and discard unsaved rule edits" disabled={Boolean(busy)} onClick={() => setReload(value => value + 1)}><RefreshCw size={15} /></button></header>
    <p className="work-context-scope">{request.scope.projectId ? `Folder rules · ${index?.nodes.find(node => node.id === `project:${request.scope.projectId}`)?.title || request.scope.projectId}` : "Personal rules · separate from every folder"}</p>
    <p className="work-context-help">These rules add saved work to a request. Explicit attachments, conversation history and system instructions have their own limits.</p>
    {!isDesktop && <p className="work-context-notice">Browser preview uses loaded records only. It cannot show the complete native work journal.</p>}
    {busy === "load" && <p className="work-context-loading" role="status"><LoaderCircle size={15} />Reading saved rules…</p>}
    {error && <div className="work-context-error" role="alert"><strong>Context needs attention</strong><p>{error}</p><button type="button" disabled={Boolean(busy)} onClick={() => setReload(value => value + 1)}>Reload saved rules</button></div>}
    {selectedNode && <section className="work-context-record" aria-label="Selected work record"><div className="work-context-record-meta"><span>{workMemoryKindLabels[selectedNode.kind]}</span><span>{selectedNode.available ? selectedNode.coreMemory ? "Core memory" : "Saved record" : "Unavailable for context"}</span></div><h4>{selectedNode.title}</h4><p className="work-context-source-preview">{selectedNode.excerpt || "This record contains metadata rather than readable source text."}</p><dl><div><dt>Source ID</dt><dd>{selectedNode.id}</dd></div><div><dt>Content</dt><dd>{selectedNode.contentBytes.toLocaleString()} bytes{selectedNode.updatedAt ? ` · ${new Date(selectedNode.updatedAt > 100_000_000_000 ? selectedNode.updatedAt : selectedNode.updatedAt * 1000).toLocaleDateString()}` : ""}</dd></div></dl>
      <button type="button" className="work-context-text-action" onClick={() => void open()}><ExternalLink size={13} />{selectedNode.kind === "run" ? "Open run history" : "Open source"}</button>
      {provenance.length > 0 && <details className="work-context-provenance"><summary>Saved connections <span>{provenance.length}</span></summary><ul>{provenance.map(edge => { const other = index?.nodes.find(node => node.id === (edge.source === selectedNode.id ? edge.target : edge.source)); return <li key={edge.id}><span>{edge.label}</span>{other && onInspectNode ? <button type="button" onClick={() => onInspectNode(other.id)}>{other.title}</button> : <strong>{other?.title || "Unavailable record"}</strong>}</li> })}</ul></details>}
      {policy && <div className="work-context-rule"><span>Loading rule</span>{!sameScope ? <p>This record belongs to another scope. Choose its folder above to edit its context rules.</p> : <div role="group" aria-label="Context rule for selected record"><button type="button" aria-pressed={selectedMode === "automatic"} disabled={Boolean(busy)} onClick={() => rule("automatic")}>Use rules</button><button type="button" aria-pressed={selectedMode === "pinned"} disabled={Boolean(busy) || !selectedNode.available || !selectedNode.contextEligible} onClick={() => rule("pinned")}><Pin size={12} />Pin</button><button type="button" aria-pressed={selectedMode === "excluded"} disabled={Boolean(busy)} onClick={() => rule("excluded")}><X size={12} />Exclude</button></div>}<small>Pin preserves the full record. Exclude keeps it saved but leaves it out of additional context.</small></div>}
      {nodeActions}
    </section>}
    {policy && <>
      <details className="work-context-rules" open={!compact}><summary><SlidersHorizontal size={14} />Loading & shortening rules{dirty && <span className="work-context-unsaved">Unsaved</span>}<ChevronDown size={13} /></summary><div>
        <label className="work-context-check"><input type="checkbox" checked={policy.automatic} disabled={Boolean(busy)} onChange={event => patch({ automatic: event.target.checked })} /><span><strong>Load relevant work automatically</strong><small>Match the request against saved records in this scope. Pinned records are kept even without a query match.</small></span></label>
        <label className="work-context-field"><span>Extra context budget</span><select aria-label="Additional context byte budget" value={policy.budgetBytes} disabled={Boolean(busy)} onChange={event => patch({ budgetBytes: Number(event.target.value) })}>{[4096, 8192, 16384, 32768, 65536].map(bytes => <option key={bytes} value={bytes}>{bytes / 1024} KiB</option>)}</select><small>Measures additional context bytes, not the model’s token window.</small></label>
        <label className="work-context-check"><input type="checkbox" checked={policy.compact} disabled={Boolean(busy)} onChange={event => patch({ compact: event.target.checked })} /><span><strong>Shorten eligible long sources</strong><small>Extractive excerpts keep source links and originals. Protected context is not silently shortened. This does not compact the Harness conversation.</small></span></label>
        <fieldset className="work-context-kinds"><legend>Types available for automatic loading</legend>{workMemoryKinds.map(kind => <label key={kind}><input type="checkbox" checked={policy.includedKinds.includes(kind)} disabled={Boolean(busy)} onChange={event => patch({ includedKinds: event.target.checked ? [...policy.includedKinds, kind] : policy.includedKinds.filter(value => value !== kind) })} />{workMemoryKindLabels[kind]}</label>)}</fieldset>
        <label className="work-context-field"><span>Your context instructions</span><textarea aria-label="Custom context instructions" rows={4} maxLength={12000} value={policy.customInstructions} disabled={Boolean(busy)} onChange={event => patch({ customInstructions: event.target.value })} placeholder="Keep these decisions and constraints in view…" /><small>Saved for this scope. These preferences do not grant tool permissions.</small></label>
        <div className="work-context-counts"><span>{policy.pinnedNodeIds.length} pinned</span><span>{policy.excludedNodeIds.length} excluded</span><span>Revision {policy.revision}</span></div>
      </div></details>
      <label className="work-context-field work-context-query"><span>Preview a request</span><textarea aria-label="Context preview query" value={query} rows={2} maxLength={200000} disabled={Boolean(busy)} onChange={event => { setQuery(event.target.value); setPacket(null); callback.current?.(null) }} placeholder="What are you working on next?" /><small>Changing this preview does not send or edit the conversation.</small></label>
      <div className="work-context-actions"><button type="button" disabled={Boolean(busy) || !dirty} onClick={() => void act(false)}><Save size={14} />{busy === "save" ? "Saving…" : "Save rules"}</button><button type="button" className="is-primary" disabled={Boolean(busy)} onClick={() => void act(true)}><ShieldCheck size={14} />{busy === "preview" ? "Preparing…" : dirty ? "Save & preview" : "Preview context"}</button></div>
      {notice && <p className="work-context-notice" role="status">{notice}</p>}
    </>}
    {activePacket && <PacketView packet={activePacket} onInspectNode={onInspectNode} />}
    <section className="work-context-receipt"><span className="instrument-label">Recorded requests in this scope</span>{receiptError && <p className="work-context-notice" role="status">Saved receipts could not be read: {receiptError}</p>}{receipt ? <><PacketView packet={receipt} onInspectNode={onInspectNode} />{scopedReceipts.length > 1 && <details className="work-context-history"><summary>Earlier request receipts · {scopedReceipts.length - 1}</summary>{scopedReceipts.slice(1).map(value => <PacketView key={value.requestId || value.fingerprint} packet={value} onInspectNode={onInspectNode} />)}</details>}</> : <p>No request receipt is available here. A preview is not evidence that a provider received context.</p>}</section>
    {isDesktop && <HarnessContextHistory scope={request.scope} sessionId={request.harnessSessionId} snapshot={index} onInspectNode={onInspectNode} reload={reload} />}
  </section>
}
function HarnessContextHistory({ scope, sessionId, snapshot, onInspectNode, reload }: { scope: WorkContextScope; sessionId: string | null; snapshot: WorkMemorySnapshot | null; onInspectNode?: (id: string) => void; reload: number }) {
  const ownerKey = JSON.stringify([scope, sessionId]), owner = useRef(ownerKey)
  owner.current = ownerKey
  const [history, setHistory] = useState<{ owner: string; receipts: HarnessWorkContextReceipt[]; error: string }>({ owner: "", receipts: [], error: "" })
  const active = history.owner === ownerKey ? history : null
  useEffect(() => {
    let disposed = false, generation = 0
    const captured = structuredClone(scope), capturedKey = ownerKey, capturedSession = sessionId
    const read = () => {
      if (document.hidden) return
      const token = ++generation
      void getHarnessWorkContextReceipts(captured, capturedSession).then(receipts => {
        if (!disposed && token === generation && owner.current === capturedKey) setHistory({ owner: capturedKey, receipts, error: "" })
      }).catch((failure: unknown) => {
        if (!disposed && token === generation && owner.current === capturedKey) setHistory({ owner: capturedKey, receipts: [], error: String(failure instanceof Error ? failure.message : failure) })
      })
    }
    read()
    const timer = window.setInterval(read, 6000)
    document.addEventListener("visibilitychange", read)
    return () => { disposed = true; window.clearInterval(timer); document.removeEventListener("visibilitychange", read) }
  // Exact folder and optional session identity guard every asynchronous read.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerKey, reload])
  const receipts = active?.receipts || []
  return <section className="work-context-receipt" aria-label="Recorded Harness context">
    <span className="instrument-label">Recorded Harness context</span>
    <p>Saved loading receipts for {sessionId ? "this Harness conversation" : "this scope"}. The journal keeps source identities and byte counts; supplied text stays in the Harness log.</p>
    {active?.error ? <p className="work-context-notice" role="status">Harness history could not be read: {active.error}</p> : !active ? <p role="status">Reading Harness history…</p> : !receipts.length ? <p>No retained Harness context receipts here yet.</p> : <>
      <HarnessContextReceiptView receipt={receipts[0]} snapshot={snapshot} onInspectNode={onInspectNode} />
      {receipts.length > 1 && <Collapsible className="work-context-history" key={ownerKey}>
        <CollapsibleTrigger className="work-context-text-action"><ChevronDown size={13} />Earlier Harness receipts · {receipts.length - 1}</CollapsibleTrigger>
        <CollapsibleContent className="grid min-w-0 gap-3 pt-3">{receipts.slice(1).map(value => <HarnessContextReceiptView key={value.requestId} receipt={value} snapshot={snapshot} onInspectNode={onInspectNode} />)}</CollapsibleContent>
      </Collapsible>}
      <p>Showing up to 12 recent receipts. Original source records remain separate.</p>
    </>}
  </section>
}

export function HarnessContextReceiptView({ receipt, snapshot, onInspectNode }: { receipt: HarnessWorkContextReceipt; snapshot?: WorkMemorySnapshot | null; onInspectNode?: (id: string) => void }) {
  const label = receipt.delivery === "submitted" ? "Submitted to model attempt" : receipt.delivery === "uncertain" ? "Submission uncertain" : "Prepared · no submission receipt"
  return <section className="work-context-packet" aria-label={label}>
    <header><strong>{label}</strong><span>{receipt.included.length} sources</span></header>
    <p className="work-context-budget">{receipt.usedBytes.toLocaleString()} / {receipt.budgetBytes.toLocaleString()} extra-context bytes · Rules {receipt.policyRevision}</p>
    <progress aria-label="Harness additional context byte budget used" max={receipt.budgetBytes} value={receipt.usedBytes} />
    <p className="work-context-request-id">{new Date(receipt.createdAt).toLocaleString()} · Turn {receipt.turn}, step {receipt.step}{receipt.memberBindingId ? " · Team member" : " · Main agent"}</p>
    <Collapsible key={receipt.requestId}>
      <CollapsibleTrigger className="work-context-text-action"><ChevronDown size={13} />Source & delivery details</CollapsibleTrigger>
      <CollapsibleContent>
        <p className="work-context-request-id">Session {receipt.sessionId}<br />Request {receipt.requestId}</p>
        {receipt.delivery === "submitted" && <p className="work-context-notice">Context snapshot {receipt.contextEventSeq} was followed by model attempt {receipt.requestEventSeq}. This records a submitted attempt, not a provider acknowledgement or completed result.</p>}
        {receipt.delivery === "uncertain" && <p className="work-context-notice">Delivery could not be confirmed. This receipt does not prove that the provider received the context.</p>}
        {receipt.included.length ? <ul>{receipt.included.map(source => {
          const node = snapshot?.nodes.find(value => value.id === source.nodeId)
          return <li key={source.nodeId}><div>{node && onInspectNode ? <button type="button" onClick={() => onInspectNode(node.id)}>Inspect current record: {node.title}</button> : <strong>{source.nodeId}</strong>}<span>{source.protected ? "Full · protected" : source.compacted ? "Excerpt" : "Full"} · {source.bytes.toLocaleString()} B</span></div><small>Source {source.nodeId}<br />Fingerprint {source.fingerprint}</small>{node && node.fingerprint !== source.fingerprint && <p>The current record differs from the source recorded for this request.</p>}</li>
        })}</ul> : <p>No saved sources were selected. Custom context instructions can still account for the recorded bytes.</p>}
        <p className="work-context-request-id">Context fingerprint {receipt.fingerprint}</p>
      </CollapsibleContent>
    </Collapsible>
  </section>
}
export function PacketView({ packet, onInspectNode }: { packet: WorkContextPacket; onInspectNode?: (id: string) => void }) {
  return <section className={cn("work-context-packet", packet.blocked && "is-blocked")} aria-label={packetLabel(packet)}><header><strong>{packetLabel(packet)}</strong><span>{packet.blocked ? "Blocked" : `${packet.included.length} records`}</span></header><p className="work-context-budget">{packet.usedBytes.toLocaleString()} / {packet.budgetBytes.toLocaleString()} extra-context bytes</p><progress aria-label="Additional context byte budget used" max={packet.budgetBytes} value={Math.min(packet.usedBytes, packet.budgetBytes)} />
    <p className="work-context-request-id">{new Date(packet.createdAt > 100_000_000_000 ? packet.createdAt : packet.createdAt * 1000).toLocaleString()}{packet.requestId ? ` · Request ${packet.requestId}` : ""}</p>
    {packet.compaction.method === "extractive" && <p className="work-context-notice">Extractive excerpts saved {packet.compaction.savedBytes.toLocaleString()} bytes. Original records remain unchanged.</p>}
    <details open={packet.blocked}><summary>Included <span>{packet.included.length}</span></summary>{packet.included.length ? <ul>{packet.included.map(item => <li key={item.nodeId}><div>{onInspectNode ? <button type="button" onClick={() => onInspectNode(item.nodeId)}>{item.title}</button> : <strong>{item.title}</strong>}<span>{item.protected ? "Full · protected" : item.compacted ? "Excerpt" : "Full"} · {item.bytes.toLocaleString()} B</span></div><p>{item.reason}</p><details><summary>Read supplied content</summary><pre>{item.content}</pre><small>Source fingerprint {item.fingerprint}</small></details></li>)}</ul> : <p>No saved records selected. Your custom instructions, when present, are still included.</p>}</details>
    {packet.omitted.length > 0 && <details><summary>Left out <span>{packet.omitted.length}</span></summary><ul>{packet.omitted.slice(0, 40).map(item => <li key={item.nodeId}>{onInspectNode ? <button type="button" onClick={() => onInspectNode(item.nodeId)}>{item.title}</button> : <strong>{item.title}</strong>}<p>{item.reason}</p></li>)}</ul>{packet.omitted.length > 40 && <p>Showing the first 40 omitted records.</p>}</details>}
    {packet.warnings.length > 0 && <details className="work-context-warnings"><summary>Scope & source notices <span>{packet.warnings.length}</span></summary><ul>{packet.warnings.slice(0, 20).map((warning, index) => <li key={`${index}:${warning}`}>{warning}</li>)}</ul></details>}
  </section>
}
