import { useEffect, useState } from "react"
import { invokeCommand, isDesktop } from "@/lib/ipc"
import { Button } from "@/components/ui/button"
import { Smartphone, Wifi, AlertCircle, RefreshCw, Monitor } from "lucide-react"
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert"
import { WorkspaceCard, WorkspaceCardHeader, WorkspaceCardContent, WorkspaceCardFooter } from "@/components/workbench/WorkspaceCard"

type CompanionStatus = { running: boolean; address: string; localAddress: string; tailscaleAddress: string | null; tailscaleHttpsAddress: string | null; tailscaleMessage: string; pin: string; pinExpiresAt: number; devices: { id: string; name: string }[]; error: string | null }
export function CompanionSettings() {
  const [status, setStatus] = useState<CompanionStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [notice, setNotice] = useState("")
  const copyAddress = async (address: string) => {
    try { await navigator.clipboard.writeText(address); setCopied(address) }
    catch { setError("Could not copy the address. Select it and copy it manually.") }
  }
  useEffect(() => {
    if (!isDesktop) return
    let disposed = false
    const refresh = async () => {
      try { const next = await invokeCommand<CompanionStatus>("get_companion_status"); if (!disposed) setStatus(next) }
      catch (failure) { if (!disposed) setError(String(failure)) }
    }
    void refresh()
    const timer = window.setInterval(() => { void refresh() }, 2000)
    return () => { disposed = true; window.clearInterval(timer) }
  }, [])
  const act = async (command: "start_companion" | "stop_companion" | "update_companion" | "prepare_companion", deviceId?: string) => {
    setBusy(true); setError(null); setNotice(command === "prepare_companion" ? "Preparing companion packages. This may take a few minutes." : "")
    try {
      await invokeCommand(command, { deviceId })
      setStatus(await invokeCommand<CompanionStatus>("get_companion_status"))
      if (command === "prepare_companion") setNotice("Companion setup is ready. Enable it to pair your phone.")
    } catch (failure) { setNotice(""); setError(String(failure)) }
    finally { setBusy(false) }
  }
  if (!isDesktop) return <WorkspaceCard><WorkspaceCardHeader><Monitor size={24} /><h3>Pair from the Windows app</h3><p>Your phone connects to FRIDAY running on your PC. Open Android companion in the Windows app to set it up.</p></WorkspaceCardHeader></WorkspaceCard>
  const failure = error || status?.error
  return <div className="companion-settings">
    <WorkspaceCard>
    <WorkspaceCardHeader><div className="companion-card-title"><Smartphone size={24} /><div><h3>Your phone, connected</h3><p>{status?.running ? "Companion is available for pairing" : "Set up once, then pair your Android phone"}</p></div><span className="companion-state" data-active={Boolean(status?.running)}>{status?.running ? "Running" : "Offline"}</span></div></WorkspaceCardHeader>
    <WorkspaceCardContent><p className="settings-help">Send instructions, review approvals, and view desktop snapshots over Wi-Fi, a hotspot, or your private Tailscale network.</p></WorkspaceCardContent>
    <WorkspaceCardFooter>
      <Button disabled={busy} onClick={() => { void act(status?.running ? "stop_companion" : "start_companion") }}>{busy ? "Updating…" : status?.running ? "Stop companion" : "Enable companion"}</Button>
      {status?.running && <Button variant="outline" disabled={busy} onClick={() => { void act("update_companion") }}>New pairing code</Button>}
      {!status?.running && <Button variant="outline" disabled={busy} onClick={() => { void act("prepare_companion") }}><RefreshCw />Repair setup</Button>}
    </WorkspaceCardFooter>
    {!status?.running && <WorkspaceCardContent><p className="companion-setup-note">Repair setup downloads the required companion packages into a separate local environment. Python 3.11 or newer must be installed.</p></WorkspaceCardContent>}
    </WorkspaceCard>
    {notice && <p role="status" className="settings-help">{notice}</p>}
    {failure && <Alert className="companion-error"><AlertCircle /><AlertTitle>Companion needs attention</AlertTitle><AlertDescription><p>{failure.includes("ModuleNotFoundError") || failure.includes("companion-requirements") ? "The companion packages are missing. Choose Repair setup, then try enabling it again." : failure.split("\n")[0]}</p><details><summary>Technical details</summary><pre>{failure}</pre></details></AlertDescription></Alert>}
    {status?.running && <>
      <WorkspaceCard><WorkspaceCardHeader><h3><Wifi size={18} />Connect your phone</h3><p>Enter an address below in the Android app, then enter the pairing code.</p></WorkspaceCardHeader><WorkspaceCardContent>
      {[
        { label: "MagicDNS HTTPS address", address: status.tailscaleHttpsAddress, help: "Use this private address with Tailscale connected on your PC and phone." },
        { label: "Wi-Fi / hotspot address", address: status.localAddress || status.address, help: "Use while the phone is connected to this PC's local network." },
        { label: "Tailscale IP address", address: status.tailscaleAddress, help: "An alternative while Tailscale is connected on both devices." },
      ].filter(connection => connection.address).map(connection => <div key={connection.label} className="settings-row flex-wrap gap-4">
        <div className="min-w-0"><span className="settings-row-title">{connection.label}</span><p>{connection.help}</p></div>
        <div className="flex min-w-0 flex-wrap items-center gap-2"><code className="break-all select-text">{connection.address}</code><Button variant="outline" onClick={() => { void copyAddress(connection.address || "") }} aria-label={`Copy ${connection.label}`}>{copied === connection.address ? "Copied" : "Copy"}</Button></div>
      </div>)}
      <p className="settings-help" role="status">{status.tailscaleMessage || "Checking Tailscale…"}</p>
      <div className="settings-row"><div><span className="settings-row-title">Pairing code</span><p>Expires at {new Date(status.pinExpiresAt * 1000).toLocaleTimeString()}. The code changes after pairing.</p></div><code>{status.pin}</code></div>
      </WorkspaceCardContent></WorkspaceCard>
      <WorkspaceCard><WorkspaceCardHeader><h3>Paired phones</h3></WorkspaceCardHeader><WorkspaceCardContent>
      <p className="settings-help">Stopping the companion revokes every phone's access and cancels its active requests. Pair again after restarting it.</p>
      {status.devices.length === 0 ? <p className="settings-help">No phones paired yet.</p> : status.devices.map(device => <div key={device.id} className="settings-row"><span className="settings-row-title">{device.name}</span><Button variant="outline" disabled={busy} onClick={() => { void act("update_companion", device.id) }}>Revoke access</Button></div>)}
      </WorkspaceCardContent></WorkspaceCard>
    </>}
  </div>
}
