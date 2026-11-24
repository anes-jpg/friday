import { useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { discoverMcpRuntimes, packageRecipe, type McpRuntime } from "@/lib/mcp-setup"
import type { McpConfig, RegistryServer } from "@/lib/mcp"
import { isDesktop } from "@/lib/ipc"

export function McpGuidedSetup({metadata, onPrepared}: {metadata:RegistryServer | null; onPrepared:(recipe:Pick<McpConfig,"program"|"args">)=>void}) {
  const [runtimes,setRuntimes] = useState<McpRuntime[]>([])
  const [checked,setChecked] = useState(false)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState("")
  const [command,setCommand] = useState("")
  const generation = useRef(0)
  const packages = metadata?.packages?.filter(entry => ["npm", "pypi"].includes(entry.registryType)) || []
  return <section className="flex min-w-0 flex-col gap-4 rounded-2xl border border-[hsl(var(--line))] p-4" aria-label="Guided local setup">
    <div><h3>Guided local setup</h3><p>Find an installed runtime, then prepare a package launch recipe. Saving keeps it stopped. Connecting can download the selected package and run its code.</p></div>
    <Button type="button" variant="outline" disabled={!isDesktop || busy} onClick={() => {const request=++generation.current;setBusy(true);setError("");void discoverMcpRuntimes().then(next=>{if(request===generation.current){setRuntimes(next);setChecked(true)}}).catch(e=>{if(request===generation.current)setError(String(e))}).finally(()=>{if(request===generation.current)setBusy(false)})}}>{busy ? "Checking runtimes…" : "Find local runtimes"}</Button>
    {checked && !runtimes.length && <p>No Node.js or uv executable found. Install a runtime from its publisher, then check again.</p>}
    {runtimes.map(runtime=><div className="flex min-w-0 flex-col gap-2" key={runtime.kind}><strong>{runtime.kind === "npm" ? "Node.js" : "uv / Python"}</strong><code className="break-all text-xs">{runtime.program}</code><Button type="button" variant="ghost" onClick={()=>onPrepared({program:runtime.program,args:[]})}>Use this executable</Button></div>)}
    {!!packages.length && <><label>Package executable name<Input value={command} onChange={event=>setCommand(event.target.value)} placeholder="Name from the publisher’s setup guide" maxLength={120}/></label><p>Publisher arguments and required environment values remain visible below for review.</p>{packages.map((entry,index)=><div key={`${entry.identifier}-${index}`} className="flex min-w-0 flex-col gap-2"><strong className="break-all">{entry.identifier} · {entry.version || "Version required"}</strong><Button type="button" variant="outline" disabled={!checked || !command.trim()} onClick={()=>{setError("");try{const runtime=runtimes.find(item=>item.kind===entry.registryType);if(!runtime)throw new Error(`Install the ${entry.registryType === "npm" ? "Node.js/npm" : "uv"} runtime first`);onPrepared(packageRecipe(entry,runtime,command.trim()))}catch(e){setError(String(e))}}}>Prepare this package</Button></div>)}</>}
    {error && <p role="alert" className="wb-error">{error}</p>}
  </section>
}
