import { useEffect, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowDownToLine, ArrowUpRight, CircleAlert, RefreshCw, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { dshRuntimeMatchesSession, getDshRuntimeInstallation, installDshRuntime, startDshSession, type DshSession, type DshStatus } from "@/lib/dsh-harness"

const activePhases = new Set(["downloading", "verifying", "extracting"])

export function HarnessRuntimeSetup({ session, runtime, onChange, onCreateSession }: {
  session?: DshSession
  runtime?: DshStatus
  onChange: () => Promise<void>
  onCreateSession: () => void
}) {
  const queryClient = useQueryClient()
  const [action, setAction] = useState<"install" | "repair" | "start" | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const mounted = useRef(true)
  const selectedSession = useRef(session?.id)
  selectedSession.current = session?.id
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => { setError(""); setNotice("") }, [session?.id])
  const installation = useQuery({
    queryKey: ["dsh-runtime-installation"],
    queryFn: getDshRuntimeInstallation,
    refetchInterval: action === "install" || action === "repair" ? 700 : false,
    retry: false,
  })
  const status = installation.data
  const installing = Boolean(action || (status && activePhases.has(status.phase)))
  const running = Boolean(runtime?.running)
  const sessionConnected = dshRuntimeMatchesSession(runtime, session)
  const differentSessionProvider = Boolean(running && runtime?.initialized && session && !sessionConnected)
  const unsupported = status?.phase === "unavailable"
  const percent = status && status.totalBytes > 0 ? Math.min(100, Math.max(0, Math.floor(status.downloadedBytes / status.totalBytes * 100))) : 0

  async function run(next: "install" | "repair" | "start") {
    if (installing || running) return
    const owner = session?.id
    if (next === "start" && (!session || session.status === "archived")) return
    setAction(next)
    setError("")
    setNotice("")
    try {
      if (next === "start" && session) await startDshSession(session)
      else await installDshRuntime(next === "repair")
      await queryClient.invalidateQueries({ queryKey: ["dsh-runtime-installation"] })
      await onChange()
      if (mounted.current && (next !== "start" || owner === selectedSession.current)) {
        setNotice(next === "start" ? "Runtime connected to this session’s saved provider and workspace." : "Runtime files verified. Select a session and start when you’re ready.")
      }
    } catch (failure) {
      if (mounted.current && (next !== "start" || owner === selectedSession.current)) setError(String(failure))
      await installation.refetch()
    } finally {
      if (mounted.current) setAction(null)
    }
  }

  return <section className="dsh-runtime-setup" aria-labelledby="dsh-runtime-setup-title" aria-busy={installing} data-testid="dsh-runtime-setup">
    <div className="dsh-runtime-setup-copy">
      <h3 id="dsh-runtime-setup-title"><ShieldCheck size={15} aria-hidden="true" />{differentSessionProvider ? "Selected session needs another runtime" : running ? runtime?.initialized ? "Harness runtime connected" : "Harness runtime starting" : status?.installed ? "Runtime ready to start" : "Set up the Harness runtime"}</h3>
      <p>{status?.message || (installation.isLoading ? "Checking the local installation…" : "The runtime stays in FRIDAY’s own versioned cache.")}</p>
      {status && <small>Version {status.version} · {status.phase === "downloading" ? `${percent}% downloaded` : status.integrityVerified ? "Files verified" : status.installed ? "Files checked again before launch" : "87 MB download"}</small>}
      <small>Actions use FRIDAY’s review and cancellation controls. Undo is available when an action supplies a supported receipt.</small>
      {!running && status?.installed && <p>{session ? `Start “${session.name}” with its saved provider and folder.` : "Create or select a session before starting."}</p>}
      {differentSessionProvider && <p role="status">The active runtime uses another provider or model. Stop it above, then start this session with its saved configuration.</p>}
      {running && runtime?.model && <small>Active model: {runtime.model}</small>}
    </div>
    <div className="dsh-runtime-setup-actions">
      {!status?.installed && <Button type="button" size="sm" variant="outline" disabled={installing || running || unsupported || installation.isLoading || installation.isError} onClick={() => void run("install")}><ArrowDownToLine size={14} />{action === "install" ? "Installing…" : "Install runtime · 87 MB"}</Button>}
      {status?.installed && !running && <Button type="button" size="sm" variant="primary" disabled={installing || !session || session.status === "archived"} onClick={() => void run("start")}>{action === "start" ? "Starting…" : "Start selected session"}<ArrowUpRight size={14} /></Button>}
      {status?.installed && !running && <Button type="button" size="sm" variant="ghost" disabled={installing} onClick={() => void run("repair")}><RefreshCw size={14} />{action === "repair" ? "Repairing…" : "Repair runtime"}</Button>}
      {!session && !running && <Button type="button" size="sm" variant="ghost" disabled={installing} onClick={onCreateSession}>Create session</Button>}
      {installation.isError && <Button type="button" size="sm" variant="ghost" onClick={() => void installation.refetch()}>Check again</Button>}
    </div>
    {(error || installation.error) && <p className="dsh-error dsh-runtime-setup-feedback" role="alert"><CircleAlert size={14} aria-hidden="true" />{error || installation.error?.message}</p>}
    {notice && <p className="dsh-notice dsh-runtime-setup-feedback" role="status">{notice}</p>}
  </section>
}
