import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from "react"
import { useInfiniteQuery } from "@tanstack/react-query"
import ReactMarkdown, { type ExtraProps } from "react-markdown"
import remarkGfm from "remark-gfm"
import { ArrowDown, History, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { getDshSessionMessages, type DshSession } from "@/lib/dsh-harness"
import { researchUrl } from "@/lib/research-evidence"
import { HarnessAnswerActions } from "./HarnessAnswerActions"
import { OpenMotionChat } from "@/components/creative/OpenMotionChat"
import type { CreativeChatBrief } from "@/lib/creative-chat-contract"
import { stageChatReplyArtifact } from "@/lib/chat-artifacts"
import { ChatArtifactShelf } from "@/components/chat/ChatArtifactShelf"
import { ChatReplyActions } from "@/components/chat/ChatReplyActions"

const InsideMessageLink = createContext(false)
const MessageFootnoteScope = createContext("")

function MessageLink({ node: _node, href, target: _target, rel: _rel, children, ...props }: ComponentProps<"a"> & ExtraProps) {
  const scope = useContext(MessageFootnoteScope)
  const fragment = href?.startsWith("#") ? href : undefined
  const destination = fragment || researchUrl(href)
  const describedBy = props["aria-describedby"]?.split(/\s+/).map(id => id === "footnote-label" ? `${scope}footnote-label` : id).join(" ")
  return <InsideMessageLink.Provider value>{destination
    ? <a {...props} aria-describedby={describedBy} href={destination} target={fragment ? undefined : "_blank"} rel={fragment ? undefined : "noopener noreferrer"}>{children}</a>
    : <span>{children}</span>}</InsideMessageLink.Provider>
}

function MessageHeading({ node: _node, id, ...props }: ComponentProps<"h5"> & ExtraProps) {
  const scope = useContext(MessageFootnoteScope)
  return <h5 {...props} id={id === "footnote-label" ? `${scope}footnote-label` : id} />
}

function MessageImage({ src, alt }: ComponentProps<"img"> & ExtraProps) {
  const linked = useContext(InsideMessageLink)
  const destination = researchUrl(src)
  const label = alt ? `Image: ${alt}` : "Linked image"
  // Linked images retain their document destination; standalone images need an explicit click.
  return linked || !destination ? <span>{label}</span> : <a href={destination} target="_blank" rel="noopener noreferrer">{alt ? `Open image: ${alt}` : "Open linked image"}</a>
}

/** Session-scoped content; SDK system prompts, reasoning and tool payloads stay out of this view. */
export function HarnessTranscript({ session, connected, onUseContext, onUseVideoContext, videoDraftIssue, commandRequest }: { session: DshSession; connected: boolean; onUseContext: (sessionId: string, projectId: string | null, text: string) => boolean | Promise<boolean>; onUseVideoContext?: (sessionId: string, projectId: string | null, text: string) => boolean | Promise<boolean>; videoDraftIssue?: string | null; commandRequest?: CreativeChatBrief }) {
  const viewport = useRef<HTMLOListElement>(null)
  const followingLatest = useRef(true)
  const prependAnchor = useRef<{ height: number; top: number } | null>(null)
  const [showLatest, setShowLatest] = useState(false)
  const [motionRequest, setMotionRequest] = useState<CreativeChatBrief>()
  const [artifactError, setArtifactError] = useState("")
  useEffect(() => { if (commandRequest?.conversationId === session.id) setMotionRequest(commandRequest) }, [commandRequest?.id, session.id])
  const history = useInfiniteQuery({
    queryKey: ["dsh-session-messages", session.id, session.projectId],
    initialPageParam: null as number | null,
    queryFn: ({ pageParam }) => getDshSessionMessages(session.id, session.projectId, pageParam, 32),
    getNextPageParam: page => {
      const first = page[0]
      return first && first.sequence > 1 ? first.sequence : undefined
    },
    refetchInterval: connected ? 1800 : false,
    refetchIntervalInBackground: false,
    retry: false,
  })
  const messages = [...new Map((history.data?.pages.flat() || []).map(message => [message.sequence, message])).values()].sort((left, right) => left.sequence - right.sequence)
  const firstSequence = messages[0]?.sequence
  const lastSequence = messages.at(-1)?.sequence
  const headingId = `dsh-conversation-${session.id}`

  useLayoutEffect(() => {
    const list = viewport.current
    if (!list) return
    const anchor = prependAnchor.current
    if (anchor) {
      list.scrollTop = anchor.top + list.scrollHeight - anchor.height
      prependAnchor.current = null
    } else if (followingLatest.current) {
      list.scrollTop = list.scrollHeight
    }
  }, [firstSequence, lastSequence, messages.length])

  function trackScroll() {
    const list = viewport.current
    if (!list) return
    const latest = list.scrollHeight - list.clientHeight - list.scrollTop <= 32
    followingLatest.current = latest
    setShowLatest(!latest)
  }

  async function loadEarlier() {
    const list = viewport.current
    if (list) prependAnchor.current = { height: list.scrollHeight, top: list.scrollTop }
    followingLatest.current = false
    setShowLatest(true)
    const result = await history.fetchNextPage()
    if (result.isError) prependAnchor.current = null
  }

  function jumpToLatest() {
    followingLatest.current = true
    if (viewport.current) {
      viewport.current.scrollTop = viewport.current.scrollHeight
      viewport.current.focus({ preventScroll: true })
    }
    setShowLatest(false)
  }

  return <section className="dsh-transcript" aria-labelledby={headingId} aria-busy={history.isFetching}>
    <header><div><span className="instrument-label">Saved conversation</span><h4 id={headingId}>Your work and replies</h4></div><Button type="button" size="icon-sm" variant="ghost" disabled={history.isFetching} aria-label="Refresh session conversation" onClick={() => void history.refetch()}><RefreshCw size={14} aria-hidden="true" /></Button></header>
    {history.isError && <p className="dsh-error" role="alert">Conversation could not be loaded: {history.error.message}</p>}
    {messages.length === 0 && <p className="dsh-transcript-empty" role="status">{history.isPending ? "Loading this session’s conversation…" : "Prompts and replies appear here as the Harness records them."}</p>}
    <ol className="dsh-transcript-messages" ref={viewport} tabIndex={0} aria-label="Session conversation messages" onScroll={trackScroll}>
      {history.hasNextPage && <li className="dsh-transcript-history"><Button type="button" size="sm" variant="ghost" disabled={history.isFetching} onClick={() => void loadEarlier()}><History size={14} aria-hidden="true" />{history.isFetchingNextPage ? "Loading earlier messages…" : "Load earlier messages"}</Button></li>}
      {messages.map(message => <li className="dsh-transcript-message" data-role={message.role} key={`${message.sessionId}:${message.sdkMessageId}`}>
        <header><strong>{message.role === "user" ? "You" : "FRIDAY"}</strong><time dateTime={new Date(message.occurredAt).toISOString()}>{new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(message.occurredAt)}</time></header>
        {message.role === "user" ? <p className="dsh-transcript-user-text" dir="auto">{message.text}</p> : <div className="dsh-transcript-answer" dir="auto"><MessageFootnoteScope.Provider value={`dsh-${session.id}-${message.sequence}-`}><ReactMarkdown skipHtml remarkPlugins={[remarkGfm]} remarkRehypeOptions={{ clobberPrefix: `dsh-${session.id}-${message.sequence}-` }} components={{
          a: MessageLink,
          img: MessageImage,
          h1: MessageHeading,
          h2: MessageHeading,
          h3: MessageHeading,
        }}>{message.text}</ReactMarkdown></MessageFootnoteScope.Provider></div>}
        {message.truncated && <p className="dsh-transcript-limit">This message exceeds the conversation display limit. The saved Harness session remains the source for its complete content.</p>}
        {message.role === "assistant" && <HarnessAnswerActions session={session} message={message} onUseContext={onUseContext}><ChatReplyActions videoDisabled={session.status === "archived"} onMakeVideo={() => setMotionRequest({ id: crypto.randomUUID(), conversationId: session.id, text: message.text, sourceMessageId: message.sdkMessageId })} onKeepArtifact={() => { try { stageChatReplyArtifact({ kind: "harness", id: session.id, projectId: session.projectId, root: session.root, archived: session.status === "archived" }, message.text, message.sdkMessageId); setArtifactError("") } catch (failure) { setArtifactError(failure instanceof Error ? failure.message : String(failure)) } }} /></HarnessAnswerActions>}
      </li>)}
    </ol>
    {artifactError && <p className="dsh-error" role="alert">{artifactError}</p>}
    <ChatArtifactShelf conversation={{ kind: "harness", id: session.id, projectId: session.projectId, root: session.root, archived: session.status === "archived" }} />
    <OpenMotionChat key={`motion:${session.id}`} conversation={{ kind: "harness", id: session.id, projectId: session.projectId, root: session.root, archived: session.status === "archived" }} request={motionRequest} followUpIssue={videoDraftIssue} onUseContext={text => (onUseVideoContext || onUseContext)(session.id, session.projectId, text)} />
    {showLatest && <Button type="button" size="sm" variant="ghost" onClick={jumpToLatest}><ArrowDown size={14} aria-hidden="true" />Latest reply</Button>}
    {connected && <p className="dsh-transcript-footnote">New replies appear when the Harness records a message. An enqueue receipt alone does not mean the work is finished.</p>}
  </section>
}
