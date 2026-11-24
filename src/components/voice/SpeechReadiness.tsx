import { useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { invokeCommand, isDesktop } from "@/lib/ipc"
import { useFriday } from "@/lib/store"

export interface SpeechState { status:string; error:string | null; rms:number; partial_available:boolean; startup_ms:number | null; metrics:Record<string,number> | null; generation:number }
interface RuntimeStatus { available: boolean; source: "bundled" | "external" | "missing"; error: string | null }
interface ServiceStatus { ready: boolean; error: string | null }

/** Explicit service checks never open the microphone or play audio. */
export function SpeechSetup() {
  const [retrying, setRetrying] = useState(false)
  const [retryError, setRetryError] = useState<string | null>(null)
  const readiness = useQuery({
    queryKey: ["speech-setup"], enabled: isDesktop, retry: false,
    queryFn: async () => {
      const [runtime, service] = await Promise.all([
        invokeCommand<RuntimeStatus>("get_speech_runtime_status"),
        invokeCommand<ServiceStatus>("get_speech_service_status"),
      ])
      return { runtime, service }
    },
  })
  const retry = async () => {
    setRetrying(true); setRetryError(null)
    try { await invokeCommand<ServiceStatus>("retry_speech_service") }
    catch (error) { setRetryError(String(error)) }
    finally { await readiness.refetch(); setRetrying(false) }
  }
  const failure = retryError || readiness.error?.message || readiness.data?.runtime.error || readiness.data?.service.error
  return <div className="settings-row">
    <div><span className="settings-row-title">Local speech setup</span><p>Check speech files and voice output without opening the microphone.</p></div>
    <div className="settings-row-control flex flex-col items-start gap-2" aria-live="polite">
      {!isDesktop ? <p>Available in the Windows app.</p> : <>
        {readiness.isFetching && <p role="status">Checking local speech…</p>}
        {readiness.data && <>
          <p>{readiness.data.runtime.available ? `Speech files available · ${readiness.data.runtime.source === "bundled" ? "included runtime" : "custom Python"}` : "Speech files unavailable"}</p>
          <p>{readiness.data.service.ready ? "Voice output ready" : "Voice output unavailable"}</p>
        </>}
        {failure && <p role="alert" className="settings-notice break-words">{failure}</p>}
        <button type="button" className="quiet-action" disabled={retrying || readiness.isFetching} onClick={() => void retry()}>{retrying ? "Starting local speech…" : "Retry local speech"}</button>
      </>}
    </div>
  </div>
}

export function SpeechReadiness() {
  const [error,setError]=useState<string | null>(null)
  const state=useQuery({queryKey:["speech-readiness"],enabled:isDesktop,queryFn:()=>invokeCommand<SpeechState>("get_speech_status"),refetchInterval:2000})
  useEffect(()=>{
    const onError=(event:Event)=>{if(event instanceof CustomEvent && typeof event.detail==="string")setError(event.detail)}
    window.addEventListener("friday:voice-error",onError)
    return ()=>window.removeEventListener("friday:voice-error",onError)
  },[])
  const status=state.data?.status
  if (!isDesktop || (!error && !["starting","ready","failed"].includes(status || "")))return null
  return <div className="voice-readiness" aria-live="polite">
    {status==="starting" && <p role="status">Starting local speech and opening microphone…</p>}
    {status==="ready" && <span className="instrument-label">Microphone ready · {state.data?.partial_available ? "Live transcript" : "Final transcript after speech"}</span>}
    {(error || state.data?.error) && <p role="alert">{error || state.data?.error}<button className="quiet-action ml-2" type="button" onClick={()=>{setError(null);void useFriday.getState().startVoiceCapture()}}>Retry capture</button></p>}
  </div>
}
