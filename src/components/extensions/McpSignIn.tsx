import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { invokeCommand } from "@/lib/ipc"
import { useMcp, type McpServer } from "@/lib/mcp"
import { oauthStatusSchema, readMcpOAuth, type McpOAuthStatus } from "@/lib/mcp-setup"

export function McpSignIn({server}:{server:McpServer}) {
  const [status,setStatus] = useState<McpOAuthStatus | null>(null)
  const [clientId,setClientId] = useState("")
  const [scopes,setScopes] = useState("")
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState("")
  const generation = useRef(0)
  const mutation = useRef(0)
  const operating = useRef(false)
  const ownedAttempt = useRef<string | null>(null)
  const authorized = useRef(false)
  const id=server.config.id
  useEffect(()=>{
    const request=++generation.current
    let timer:ReturnType<typeof setTimeout> | undefined
    let polling=false
    const clearPoll=()=>{if(timer!==undefined){clearTimeout(timer);timer=undefined}}
    const poll=async()=>{
      clearPoll()
      if(generation.current!==request || document.visibilityState!=="visible" || polling)return
      polling=true
      const version=mutation.current
      try{
        if(!operating.current){
          const next=await readMcpOAuth(id)
          if(generation.current!==request || document.visibilityState!=="visible")return
          if(version===mutation.current){
            const newlyAuthorized=next.state==="authorized" && !authorized.current
            authorized.current=next.state==="authorized"
            setStatus(next);setError("")
            if(newlyAuthorized)await useMcp.getState().hydrate()
          }
        }
      }
      catch(e){if(generation.current===request && version===mutation.current && document.visibilityState==="visible")setError(String(e))}
      finally{polling=false;if(generation.current===request && document.visibilityState==="visible")timer=setTimeout(()=>void poll(),1500)}
    }
    const visibilityChanged=()=>{clearPoll();if(document.visibilityState==="visible")void poll()}
    document.addEventListener("visibilitychange",visibilityChanged)
    void poll()
    return()=>{generation.current++;clearPoll();document.removeEventListener("visibilitychange",visibilityChanged);const attemptId=ownedAttempt.current;ownedAttempt.current=null;if(attemptId)void invokeCommand("mcp_oauth_cancel",{id,attemptId}).catch(()=>{})}
  },[id])
  const active=["discovering","authorizing"].includes(status?.state || "")
  const connected=["connected","connecting"].includes(server.status.state)
  const action=async(run:()=>Promise<McpOAuthStatus | void>)=>{if(operating.current)return;const request=generation.current;mutation.current++;operating.current=true;setBusy(true);setError("");try{const next=await run();if(next && request===generation.current){if(next.state!=="authorized")authorized.current=false;setStatus(next)}}catch(e){if(request===generation.current)setError(String(e))}finally{operating.current=false;if(request===generation.current)setBusy(false)}}
  const start=async()=>{
    const request=generation.current,attemptId=crypto.randomUUID()
    ownedAttempt.current=attemptId
    try{
      const next=oauthStatusSchema.parse(await invokeCommand("mcp_oauth_start",{id,attemptId,clientId:clientId.trim()||null,scopes:scopes.trim()||null}))
      if(request!==generation.current){await invokeCommand("mcp_oauth_cancel",{id,attemptId});return}
      return next
    }catch(error){if(ownedAttempt.current===attemptId)ownedAttempt.current=null;throw error}
  }
  return <section className="flex min-w-0 flex-col gap-4 rounded-2xl border border-[hsl(var(--line))] p-4" aria-label="Connection sign-in">
    <div><h3>Sign in through your browser</h3><p>Use the service’s account permissions. Credentials stay in Windows Credential Manager. Tool calls still require FRIDAY’s review.</p></div>
    {status?.issuer && <p className="break-all">Authorization server: {status.issuer}</p>}
    {!!status?.scopes.length && <p className="break-words">Requested access: {status.scopes.join(", ")}</p>}
    <p role="status">{status?.state === "authorized" ? "Signed in. Connect the server to discover its tools." : status?.state === "discovering" ? "Finding the service’s sign-in settings…" : status?.state === "authorizing" ? "Waiting for browser sign-in…" : "Sign in to a service that supports MCP OAuth."}</p>
    {!active && status?.state!=="authorized" && <details><summary>Service-specific sign-in settings</summary><div className="mt-4 flex flex-col gap-4"><label>Client ID · optional<Input value={clientId} onChange={event=>setClientId(event.target.value)} maxLength={2000}/></label><label>Access scopes · optional<Input value={scopes} onChange={event=>setScopes(event.target.value)} maxLength={2000}/></label><p>Leave blank for automatic registration and the service’s default access. Some services require their own registered client ID.</p></div></details>}
    <div className="flex flex-wrap gap-2">
      {!active && status?.state!=="authorized" && <Button type="button" variant="outline" disabled={busy || connected} onClick={()=>void action(start)}>Sign in</Button>}
      {status?.authorizationUrl && active && <Button type="button" disabled={busy || !status.attemptId} onClick={()=>void action(()=>invokeCommand("mcp_oauth_open",{id,attemptId:status.attemptId}))}>Open sign-in page</Button>}
      {active && <Button type="button" variant="ghost" disabled={busy || !status?.attemptId} onClick={()=>void action(async()=>{const attemptId=status?.attemptId;await invokeCommand("mcp_oauth_cancel",{id,attemptId});if(ownedAttempt.current===attemptId)ownedAttempt.current=null;return readMcpOAuth(id)})}>Cancel sign-in</Button>}
      {status?.state==="authorized" && <Button type="button" variant="outline" disabled={busy || connected} onClick={()=>void action(async()=>{await invokeCommand("mcp_oauth_signout",{id,revision:useMcp.getState().revision});await useMcp.getState().hydrate();return readMcpOAuth(id)})}>Remove saved sign-in</Button>}
    </div>
    {connected && <p>Disconnect before changing account access.</p>}
    {(error || status?.error) && <p role="alert" className="wb-error">{error || status?.error}</p>}
  </section>
}
