import { useEffect, useState } from "react"
const key=(id:string | undefined)=>`friday-chat-draft-v1:${id ?? "new"}`
const draftEvent = "friday-chat-draft-updated"
const memoryDrafts = new Map<string, string>()
const volatileDrafts = new Set<string>()
const draftLimit = 100_000
function read(id:string | undefined):string { if(volatileDrafts.has(key(id)))return memoryDrafts.get(key(id)) || "";try{return localStorage.getItem(key(id)) ?? ""}catch{return memoryDrafts.get(key(id)) || ""} }
function write(threadId: string | undefined, text: string) {
  memoryDrafts.set(key(threadId), text)
  try { if (text) localStorage.setItem(key(threadId), text); else localStorage.removeItem(key(threadId)); volatileDrafts.delete(key(threadId)) } catch { volatileDrafts.add(key(threadId)) }
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(draftEvent, { detail: { threadId, text } }))
}
/** A first voice turn can create a conversation while an unsent draft is open. */
export function moveDraftToNewThread(from: string, threadId: string): void {
  const text = read(from)
  if (!text || from === threadId || read(threadId)) return
  write(threadId, text)
  write(from, "")
}
export function clearSubmittedDraft(threadId: string, text: string): void {
  if (read(threadId) === text) write(threadId, "")
}
export function appendChatDraft(threadId: string | undefined, text: string): void {
  const current = read(threadId)
  const next = current ? `${current}\n\n${text}` : text
  if (next.length > draftLimit) throw new Error("This source does not fit in the chat draft. Copy it or shorten the existing draft first.")
  write(threadId, next)
}
export function useChatDraft(threadId:string | undefined):[string,(text:string)=>void] {
  const [draft,setDraft]=useState(()=>({threadId,text:read(threadId)}))
  useEffect(()=>{if(draft.threadId !== threadId)setDraft({threadId,text:read(threadId)})},[threadId,draft.threadId])
  useEffect(() => {
    const receive = (event: Event) => {
      if (!(event instanceof CustomEvent)) return
      const detail: unknown = event.detail
      if (!detail || typeof detail !== "object" || !("threadId" in detail) || !("text" in detail)) return
      if (detail.threadId === threadId && typeof detail.text === "string") setDraft({threadId, text:detail.text})
    }
    window.addEventListener(draftEvent, receive)
    return () => window.removeEventListener(draftEvent, receive)
  }, [threadId])
  const setText=(text:string)=>{const bounded=text.slice(0,draftLimit);write(threadId,bounded);setDraft({threadId,text:bounded})}
  return [draft.threadId === threadId ? draft.text : read(threadId),setText]
}
