import { useEffect, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowDownToLine, CircleAlert, RefreshCw, ShieldCheck, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { isDesktop } from "@/lib/ipc"
import { DSH_OFFICE_KIT_VERSION, DSH_OFFICE_NODE_VERSION, DSH_OFFICE_STATUS_QUERY_KEY, cancelDshOfficeSetup, dshOfficePollInterval, dshOfficeProgressSummary, getDshOfficeStatus, installDshOfficeResources, type DshOfficeStatus } from "@/lib/dsh-office"

type SetupAction = { kind: "install"; repair: boolean } | { kind: "cancel"; operationId: string }

export function HarnessOfficeSetup() {
  const queryClient = useQueryClient()
  const [action, setAction] = useState<SetupAction | null>(null)
  const [error, setError] = useState("")
  const pending = useRef<SetupAction | null>(null)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const installation = useQuery({
    queryKey: DSH_OFFICE_STATUS_QUERY_KEY,
    queryFn: getDshOfficeStatus,
    enabled: isDesktop,
    retry: false,
    refetchInterval: query => dshOfficePollInterval(query.state.data, action !== null),
  })
  const status = installation.data
  const working = status?.phase === "working"
  const busy = action !== null || working
  const unavailable = !isDesktop || status?.phase === "unavailable"
  const needsRepair = Boolean(status?.installed || status?.phase === "error")
  const cancelOperationId = working ? status.operationId : null
  const title = unavailable ? "Office resources unavailable" : working ? "Setting up Office resources" : status?.phase === "error" ? "Office resource setup needs attention" : status?.installed ? "Office resources installed" : "Optional Office resources"
  const summary = dshOfficeProgressSummary(status?.progress ?? null)

  async function run(next: SetupAction) {
    if (pending.current || !isDesktop) return
    const current = queryClient.getQueryData<DshOfficeStatus>(DSH_OFFICE_STATUS_QUERY_KEY)
    if (next.kind === "install" && (!current || current.phase === "working" || current.phase === "unavailable" || installation.isError)) return
    // Claim synchronously; a second click cannot start or cancel another setup.
    pending.current = next
    setAction(next)
    setError("")
    try {
      if (next.kind === "cancel") await cancelDshOfficeSetup(next.operationId)
      else await installDshOfficeResources(next.repair)
    } catch (failure) {
      if (mounted.current) setError(String(failure))
    } finally {
      try {
        // A late setup/cancel response never replaces a newer operation in cache.
        // Read the authoritative native state, including any subsequent job.
        await queryClient.invalidateQueries({ queryKey: DSH_OFFICE_STATUS_QUERY_KEY })
      } catch (failure) {
        if (mounted.current) setError(`Office resource status could not be refreshed: ${String(failure)}`)
      }
      pending.current = null
      if (mounted.current) setAction(null)
    }
  }

  return <section className="dsh-runtime-setup" aria-labelledby="dsh-office-setup-title" aria-busy={busy} data-testid="dsh-office-setup">
    <div className="dsh-runtime-setup-copy">
      <h3 id="dsh-office-setup-title"><ShieldCheck size={15} aria-hidden="true" />{title}</h3>
      <p role={status?.phase === "error" ? "alert" : undefined}>{!isDesktop ? "Optional Office resources require the Windows app." : status?.message || (installation.isLoading ? "Checking optional local Office resources…" : "Check the local resource status before setup.")}</p>
      <small>Local optional resources · Node {status?.nodeVersion || DSH_OFFICE_NODE_VERSION} · Kit {status?.version || DSH_OFFICE_KIT_VERSION} · Pinned downloads</small>
      <small>Office conversion tools are connected and verified separately.</small>
      <small>Resource setup is separate from Office file actions, their review, and supported receipt-based undo.</small>
      {status?.progress && <>
        <small role="status" aria-live="polite">{status.progress.message}</small>
        {summary && <small>{summary}</small>}
        {status.progress.artifact && <small>Resource: {status.progress.artifact}</small>}
      </>}
      {working && <small>Setup continues if you close this panel. Its current progress returns when you reopen it.</small>}
    </div>
    <div className="dsh-runtime-setup-actions">
      {!needsRepair && <Button type="button" size="sm" variant="outline" disabled={busy || unavailable || installation.isLoading || installation.isError || !status} onClick={() => void run({ kind: "install", repair: false })}><ArrowDownToLine size={14} aria-hidden="true" />{action?.kind === "install" ? "Starting setup…" : working ? "Setting up resources…" : "Set up Office resources"}</Button>}
      {needsRepair && <Button type="button" size="sm" variant="ghost" disabled={busy || unavailable || installation.isLoading || installation.isError} onClick={() => void run({ kind: "install", repair: true })}><RefreshCw size={14} aria-hidden="true" />{action?.kind === "install" ? "Starting repair…" : "Repair Office resources"}</Button>}
      {cancelOperationId && <Button type="button" size="sm" variant="outline" aria-label="Cancel Office resource setup" disabled={action !== null} onClick={() => void run({ kind: "cancel", operationId: cancelOperationId })}><X size={14} aria-hidden="true" />{action?.kind === "cancel" ? "Cancelling setup…" : "Cancel resource setup"}</Button>}
      {installation.isError && <Button type="button" size="sm" variant="ghost" disabled={action !== null} onClick={() => { setError(""); void installation.refetch() }}>Check again</Button>}
    </div>
    {(error || installation.error) && <p className="dsh-error dsh-runtime-setup-feedback" role="alert"><CircleAlert size={14} aria-hidden="true" />{error || installation.error?.message}</p>}
  </section>
}
