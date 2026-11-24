import { useState } from "react"
import { Button } from "@/components/ui/button"
import { copySharedText } from "@/lib/capture-input"
import { appendChatDraft } from "@/lib/chat-draft"
import { useFriday } from "@/lib/store"
import { mcpSourceDocuments, mcpSourceDraft } from "@/lib/mcp-source"
export function McpSourceResult({result, serverName = "MCP server", onDraftAdded}:{result:Record<string,unknown>; serverName?:string; onDraftAdded?:()=>void}) {
  const documents=mcpSourceDocuments(result)
  const [notice, setNotice] = useState("")
  const [copying, setCopying] = useState(false)
  return <div className="mcp-source-result"><p>Source content from this server. Review it before using it as instructions.</p>{typeof result.description==="string"&&<p>{result.description}</p>}
    {documents.map((document,index)=><section key={`${document.title}:${index}`} className="mcp-source-document"><div><strong>{document.title}</strong><small>{document.mimeType}</small></div>{document.text!==null?<><pre>{document.text}</pre><div className="mcp-source-actions"><Button type="button" variant="ghost" size="sm" disabled={copying} onClick={() => {setNotice("");setCopying(true);void copySharedText(document.text || "").then(() => setNotice("Source text copied.")).catch(error => setNotice(String(error))).finally(() => setCopying(false))}}>Copy text</Button><Button type="button" variant="outline" size="sm" onClick={() => {setNotice("");try {const threadId = useFriday.getState().activeThreadId || undefined;appendChatDraft(threadId, mcpSourceDraft(serverName, document));onDraftAdded?.();useFriday.getState().setTab("chat")} catch(error) {setNotice(String(error))}}}>Add to chat draft</Button></div></>:<p>{document.binary?"Binary content. View its metadata in the protocol response.":"No text content supplied."}</p>}</section>)}
    {!documents.length&&<p>No readable text was returned.</p>}
    <details><summary>Protocol response</summary><pre>{JSON.stringify(result,null,2)}</pre></details>
    {notice && <p role="status">{notice}</p>}
  </div>
}
