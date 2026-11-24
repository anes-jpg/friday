import { useEffect, useMemo, useState, type RefObject } from "react"
import { Search } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import type { Message } from "@/lib/types"
import { conversationSearchExcerpt, conversationSearchText, findConversationMessages } from "@/lib/chat-tool-history"
import type { SmoothScrollHandle } from "@/components/providers/SmoothScroll"

/** MessageScroller minimap reference; FRIDAY keeps its existing scroll owner. */
export function ConversationNavigator({ messages, scrollRef, threadId, onNavigate }: { messages: Message[]; scrollRef: RefObject<SmoothScrollHandle | null>; threadId?: string; onNavigate?: () => void }) {
  const entries = useMemo(() => messages.filter(message => message.content || message.say || message.show || message.toolCalls?.length || message.tool_calls?.length || message.pendingPlan || message.pending_plan), [messages])
  const [current, setCurrent] = useState("")
  const [finderThread, setFinderThread] = useState<string | null>(null)
  const [query, setQuery] = useState("")
  const scope = threadId ?? ""
  const matching = useMemo(() => findConversationMessages(entries, query), [entries, query])
  useEffect(() => { setFinderThread(null); setQuery("") }, [threadId])
  const ids = entries.map(message => message.id).join("|")
  useEffect(() => {
    const container = scrollRef.current?.getContainer()
    if (!container) return
    const entryIds = new Set(entries.map(message => message.id))
    const nodes = [...container.querySelectorAll<HTMLElement>("article[id^='message-']")].filter(node => entryIds.has(node.id.slice(8)))
    const update = () => {
      const top = container.getBoundingClientRect().top + 24
      // Message nodes remain ordered; only logarithmic geometry reads are needed.
      let low = 0, high = nodes.length
      while (low < high) {
        const middle = Math.floor((low + high) / 2)
        if (nodes[middle].getBoundingClientRect().bottom > top) high = middle
        else low = middle + 1
      }
      setCurrent((nodes[low] || nodes.at(-1))?.id.slice(8) || "")
    }
    update()
    container.addEventListener("scroll", update, { passive: true })
    return () => container.removeEventListener("scroll", update)
  }, [ids, scrollRef, threadId])
  if (entries.length < 4) return null
  const jump = (id: string) => {
    const container = scrollRef.current?.getContainer()
    const node = document.getElementById(`message-${id}`)
    if (!container || !node || !container.contains(node) || !entries.some(message => message.id === id)) return
    onNavigate?.()
    const top = container.scrollTop + node.getBoundingClientRect().top - container.getBoundingClientRect().top - 16
    scrollRef.current?.scrollTo(top, { immediate: true })
    setCurrent(id)
    setFinderThread(null)
  }
  return <nav className="conversation-navigator" aria-label="Conversation messages">
    <Dialog open={finderThread === scope} onOpenChange={open => { setFinderThread(open ? scope : null); if (open) setQuery("") }}>
      <DialogTrigger asChild><button type="button" className="conversation-find" aria-label="Find in conversation" title="Find in conversation"><Search size={15} aria-hidden="true" /><span>Find</span></button></DialogTrigger>
      <DialogContent className="conversation-finder">
        <DialogHeader><DialogTitle>Find in conversation</DialogTitle><DialogDescription>Search messages and tool names, then jump to the original turn.</DialogDescription></DialogHeader>
        <Command shouldFilter={false} className="conversation-search">
          <CommandInput aria-label="Search messages" placeholder="Search this conversation…" value={query} onValueChange={setQuery} maxLength={240} />
          <div className="conversation-search-count" role="status">{matching.length} {query.trim() ? "matching" : "saved"} message{matching.length === 1 ? "" : "s"}</div>
          <CommandList className="conversation-search-list" aria-label="Matching messages">
            <CommandEmpty>No messages match. Try a different word.</CommandEmpty>
            {matching.slice(0, 80).map(message => <CommandItem key={message.id} value={message.id} onSelect={() => jump(message.id)} className="conversation-search-result">
              <span className="conversation-search-role">{message.role === "user" ? "You" : message.role === "tool" ? "Tool" : "FRIDAY"}</span><span>{conversationSearchExcerpt(message, query)}</span>
            </CommandItem>)}
          </CommandList>
          {matching.length > 80 && <p className="conversation-search-count">Showing the first 80 matches. Refine your search to find a later turn.</p>}
        </Command>
      </DialogContent>
    </Dialog>
    <select className="conversation-jump" aria-label="Jump to message" value={current} onChange={event => jump(event.target.value)}><option value="">Jump to message</option>{entries.map((message, index) => <option value={message.id} key={message.id}>{index + 1}. {message.role === "user" ? "You" : "FRIDAY"}: {(message.say || message.content || "Tool activity").slice(0, 64)}</option>)}</select>
    <ol className="conversation-minimap">{entries.map((message, index) => {
      const text = conversationSearchText(message) || "Tool activity"
      const length = text.length > 160 ? "long" : text.length > 64 ? "medium" : "short"
      return <li key={message.id}><button type="button" onClick={() => jump(message.id)} aria-current={current === message.id ? "location" : undefined} aria-label={`Message ${index + 1}, ${message.role === "user" ? "you" : "FRIDAY"}: ${text.slice(0, 100)}`} title={text.slice(0, 160)}><span className={`minimap-line is-${length}`} /></button></li>
    })}</ol>
  </nav>
}
