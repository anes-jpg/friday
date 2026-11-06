import { useEffect, useState } from "react"
const key=(id:string | undefined)=>`friday-chat-draft-v1:${id ?? "new"}`
function read(id:string | undefined):string { try{return localStorage.getItem(key(id)) ?? ""}catch{return ""} }
export function useChatDraft(threadId:string | undefined):[string,(text:string)=>void] {
  const [draft,setDraft]=useState(()=>({threadId,text:read(threadId)}))
  useEffect(()=>{if(draft.threadId !== threadId)setDraft({threadId,text:read(threadId)})},[threadId,draft.threadId])
  const setText=(text:string)=>{try{if(text)localStorage.setItem(key(threadId),text.slice(0,100_000));else localStorage.removeItem(key(threadId))}catch{/* Retain the in-memory draft when browser storage is unavailable. */}setDraft({threadId,text})}
  return [draft.threadId === threadId ? draft.text : read(threadId),setText]
}
