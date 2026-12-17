import React, { useState, useRef, useEffect, useMemo } from "react"
import { useFriday, useActiveThread, sendChatMessage, cancelActiveExecution } from "@/lib/store"
import { ChatToolTimeline } from "@/components/chat/ChatToolTimeline"
import { ChatResearchSources } from "@/components/chat/ChatResearchSources"
import { ChatWorkingStatus } from "@/components/chat/ChatWorkingStatus"
import { ConversationNavigator } from "@/components/chat/ConversationNavigator"
import { VoiceContract } from "@/components/voice/VoiceContract"
import { Button } from "@/components/ui/button"
import { FridayComposer } from "@/components/chat/FridayComposer"
import { slashCommands, exactSlash, pluginRequest, type SlashCommand } from "@/lib/slash-commands"
import { useChatDraft } from "@/lib/chat-draft"
import { OpenMotionChat } from "@/components/creative/OpenMotionChat"
import { openMotionChatCommand, type CreativeChatBrief } from "@/lib/creative-chat-contract"
import { parseChatArtifactSlash, resolveChatArtifactCommandDraft, stageChatCommandArtifact, stageChatReplyArtifact } from "@/lib/chat-artifacts"
import { ChatArtifactShelf } from "@/components/chat/ChatArtifactShelf"
import { ChatReplyActions } from "@/components/chat/ChatReplyActions"
import { ChatWorkSteps } from "@/components/chat/ChatWorkSteps"
import { fromPendingPlan } from "@/lib/chat-work-steps"
export { FridayComposer } from "@/components/chat/FridayComposer"
import {
  ArrowUpRight, FolderKanban, Bot, Sparkles, Terminal, Code2,
  Check, ShieldAlert, FileText, X, Film,
  PanelLeft, Plus, Pencil, Trash2, ChevronDown, Wrench,
  Compass, Calculator, BarChart3, Cpu, Sliders, BookOpen, ShieldCheck, Eye,
} from "lucide-react"
import { cn, ms } from "@/lib/utils"
import ReactMarkdown from "react-markdown"
import { openSavedSource, openWorkRecord } from "@/lib/work-navigation"
import { workspaceAction } from "@/lib/workspace-actions"
import remarkGfm from "remark-gfm"
import { chatApprovalDisplay, isCurrentWebsiteApproval, isToolArgumentPreview, websiteActionForMessage, websiteActionPlan } from "@/lib/chat-approval"
import { useWebsiteActions, type WebsiteAction } from "@/lib/website-actions"
import type { Message, PendingPlanBackend, ToolCall } from "@/lib/types"
import { IntelligentUIRenderer, isOpenUICode, extractOpenUIFromMarkdown } from "@/components/intelligent-ui"
import { SmoothScroll, type SmoothScrollHandle } from "@/components/providers/SmoothScroll"
import { PerspectiveTilt, SpotlightSurface, SpringChip, Magnetic } from "@/components/motion/MouseInteractions"
import { ChatHistorySidebar } from "@/components/chat/ChatHistorySidebar"
import { isDesktop } from "@/lib/ipc"
import { SourceChips } from "@/components/work/SourceChips"
import { AnswerActions } from "@/components/work/AnswerActions"
import { useDailyWork } from "@/lib/daily-work"
import { attachDroppedFile, captureAttachmentOwner } from "@/lib/workbench-files"
import { useExtensions } from "@/lib/extensions"
import { useWorkbench } from "@/lib/workbench"
import { WorkspaceCard, WorkspaceCardHeader, WorkspaceCardContent } from "@/components/workbench/WorkspaceCard"
import { WorkspaceActionCard } from "@/components/workbench/WorkspaceActionCard"

function SkillContextTray() {
  const selected = useWorkbench(s => s.selectedSkills)
  const packages = useExtensions(s => s.packages)
  if (!selected.length) return null
  return <div className="wb-skill-tray" aria-label="Selected skill context">{selected.map(id => <Button type="button" key={id} size="sm" variant="outline" onClick={() => useWorkbench.getState().selectSkill(id, false)}>{packages.find(p => p.id === id)?.name || "Missing skill"}<X />Remove</Button>)}</div>
}

function formatMessageTime(msg: { timestamp?: unknown; created_at?: unknown; time?: unknown }): string {
  const raw = msg.timestamp ?? msg.created_at ?? msg.time
  if (!raw) return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  let d: Date
  if (typeof raw === "number") {
    d = new Date(raw > 1e11 ? raw : raw * 1000)
  } else {
    d = new Date(String(raw))
  }
  return isNaN(d.getTime())
    ? new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
}


interface InteractivePlanCardProps {
  plan: PendingPlanBackend
  onConfirm: (planId: string) => void
  onCancel: (planId: string) => void
  busy?: boolean
}

export function InteractivePlanCard({ plan, onConfirm, onCancel, busy = false }: InteractivePlanCardProps) {
  const isRed = String(plan.tier).toLowerCase() === "red"
  const [confirmation, setConfirmation] = useState("")
  const planRevision = JSON.stringify({ id: plan.id, heard: plan.heard, tier: plan.tier, steps: plan.steps, diff: plan.diff })
  const [expired, setExpired] = useState(() => Boolean(plan.expires_at && plan.expires_at <= Date.now()))
  useEffect(() => {
    setConfirmation("")
    setExpired(Boolean(plan.expires_at && plan.expires_at <= Date.now()))
    if (!plan.expires_at) return
    const timer = setTimeout(() => setExpired(true), Math.max(0, plan.expires_at - Date.now()))
    return () => clearTimeout(timer)
  }, [planRevision, plan.expires_at])

  return (
    <div className="mt-3 rounded-2xl border border-black/10 dark:border-white/10 bg-[hsl(var(--surface-raised))] p-4 shadow-[0_20px_40px_-15px_rgba(0,0,0,0.6)] space-y-3.5">
      <header className="chat-approval-decision">
        <span className="chat-approval-decision-icon" aria-hidden="true">{isRed ? <ShieldAlert size={20} /> : <ShieldCheck size={20} />}</span>
        <div className="chat-approval-decision-copy">
          <h3>{plan.heard || "Review this action"}</h3>
          <p>{plan.steps[plan.current_step_index]?.description || plan.steps[0]?.description || "Review the details below before continuing."}</p>
          <span className="chat-approval-tier">{isRed ? "Explicit confirmation required" : "Review before continuing"} · {String(plan.tier).toUpperCase()}</span>
        </div>
      </header>

      <ChatWorkSteps title="Action steps" compact steps={fromPendingPlan(plan)} awaitingReview={plan.status === "awaiting_confirm"}
        description={plan.status === "awaiting_confirm" ? "Review these steps before approving. Waiting steps have not run." : undefined} />

      {/* Diff preview if present */}
      {plan.diff && (isToolArgumentPreview(plan.diff) ? <details className="text-xs text-[hsl(var(--muted))]">
        <summary className="cursor-pointer">Technical action details</summary>
        <pre className="mt-2 max-h-48 overflow-auto rounded-lg border border-[hsl(var(--line))] bg-[hsl(var(--surface))] p-3 font-mono text-xs text-[hsl(var(--ink))]">{plan.diff}</pre>
      </details> : <div className="space-y-1">
          <div className="text-[10px] font-mono uppercase tracking-wider text-[hsl(var(--muted))] flex items-center gap-1.5">
            <FileText className="size-3" />
            <span>Changes to review</span>
          </div>
          <pre className="max-h-48 overflow-auto rounded-lg bg-[hsl(var(--surface))] p-3 font-mono text-xs leading-relaxed text-[hsl(var(--ink))] border border-[hsl(var(--line))]">
            {plan.diff}
          </pre>
        </div>
      )}

      {/* Confirmation Actions */}
      {isRed && (
        <label className="block space-y-2 text-xs text-[hsl(var(--muted))]">
          <span>Type confirm to authorize this action.</span>
          <input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" spellCheck={false} disabled={busy} aria-label="Type confirm to authorize" className="w-full rounded-lg border border-[hsl(var(--line))] bg-[hsl(var(--surface))] px-3 py-2 text-sm text-[hsl(var(--ink))]" />
        </label>
      )}
      {expired && <p role="status" className="text-xs text-[hsl(var(--warning))]">This preview expired. Request a fresh plan before continuing.</p>}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-black/10 dark:border-white/10">
        <div className="text-[11px] text-[hsl(var(--muted))] font-mono">
          {isRed ? "Spoken confirmation: 'confirm'" : "Spoken confirmation: 'go ahead'"}
        </div>
        <div className="chat-approval-actions flex items-center gap-2" role="group" aria-label="Approval decision">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onCancel(plan.id)}
            disabled={busy || plan.status !== "awaiting_confirm"}
            className="h-8 px-3 rounded-lg text-xs font-mono text-[hsl(var(--muted))] hover:text-[hsl(var(--ink))] cursor-pointer"
          >
            <X className="size-3.5 mr-1" />
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => { if (!expired && (!isRed || confirmation.trim().toLowerCase() === "confirm")) onConfirm(plan.id) }}
            disabled={busy || expired || plan.status !== "awaiting_confirm" || (isRed && confirmation.trim().toLowerCase() !== "confirm")}
            variant="primary"
            className="h-8 px-3.5 rounded-lg text-xs font-medium cursor-pointer"
          >
            {isRed ? (
              <>
                <ShieldAlert className="size-3.5 mr-1.5" />
                {busy ? "Confirming…" : "Confirm action"}
              </>
            ) : (
              <>
                <Check className="size-3.5 mr-1.5" />
                Go ahead
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  )
}

function WebsiteActionConfirmation({ action }: { action: WebsiteAction }) {
  const busy = useWebsiteActions(state => state.busy.includes(action.projectId))
  const [error, setError] = useState<string | null>(null)
  const plan = websiteActionPlan(action)
  if (!plan) return null
  const perform = async (kind: "confirm" | "cancel", planId: string) => {
    setError(null)
    try {
      const store = useWebsiteActions.getState()
      const current = store.actions.find(value => value.projectId === action.projectId)
      if (planId !== action.preview?.id || !isCurrentWebsiteApproval(action, current)) throw new Error("The approval changed. Review the current action before continuing.")
      await store[kind](action.projectId)
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
  }
  return <><InteractivePlanCard key={plan.id} plan={plan} busy={busy} onConfirm={planId => void perform("confirm", planId)} onCancel={planId => void perform("cancel", planId)} />{(error || action.error) && <p role="alert" className="text-sm text-[hsl(var(--danger))]">{error || action.error}</p>}</>
}

const markdownComponents = (streaming = false) => ({
                                    a: ({ href, children }: { href?: string; children?: React.ReactNode }) => {
                                      if (href?.startsWith("#source-")) {
                                        const id = href.slice(8)
                                        return <button type="button" className="work-citation" onClick={() => openSavedSource(id)}>{children}</button>
                                      }
                                      return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
                                    },
                                    h1: ({ children }: { children?: React.ReactNode }) => (
                                      <h1 className="mt-4 mb-2 text-[16px] font-semibold tracking-tight text-[hsl(var(--ink))] border-b border-white/[0.06] pb-1.5 flex items-center gap-2">
                                        {children}
                                      </h1>
                                    ),
                                    h2: ({ children }: { children?: React.ReactNode }) => (
                                      <h2 className="mt-3.5 mb-1.5 text-[14px] font-semibold tracking-tight text-[hsl(var(--ink))]">
                                        {children}
                                      </h2>
                                    ),
                                    h3: ({ children }: { children?: React.ReactNode }) => (
                                      <h3 className="mt-3 mb-1 text-[11px] font-mono uppercase tracking-[0.08em] text-[hsl(var(--muted))] font-semibold">
                                        {children}
                                      </h3>
                                    ),
                                    p: ({ children }: { children?: React.ReactNode }) => {
                                      const extractText = (node: React.ReactNode): string => {
                                        if (!node) return ""
                                        if (typeof node === "string" || typeof node === "number") return String(node)
                                        if (Array.isArray(node)) return node.map(extractText).join("")
                                        if (React.isValidElement(node) && node.props && typeof node.props === "object" && "children" in node.props) {
                                          return extractText((node.props as { children?: React.ReactNode }).children)
                                        }
                                        return ""
                                      }
                                      const text = extractText(children).trim()
                                      if (!text || /^([><\s]|&gt;|&lt;)+$/.test(text)) return null
                                      return (
                                        <p className="mb-2.5 text-[13px] leading-relaxed text-[hsl(var(--ink))]/90 last:mb-0">
                                          {children}
                                        </p>
                                      )
                                    },
                                    ul: ({ children }: { children?: React.ReactNode }) => (
                                      <ul className="my-2.5 ml-4 list-disc space-y-1.5 text-[13px] text-[hsl(var(--ink))]/90 marker:text-[hsl(var(--muted))]">
                                        {children}
                                      </ul>
                                    ),
                                    ol: ({ children }: { children?: React.ReactNode }) => (
                                      <ol className="my-2.5 ml-4 list-decimal space-y-1.5 text-[13px] text-[hsl(var(--ink))]/90 marker:text-[hsl(var(--muted))] marker:font-mono">
                                        {children}
                                      </ol>
                                    ),
                                    li: ({ children }: { children?: React.ReactNode }) => (
                                      <li className="leading-relaxed pl-1">{children}</li>
                                    ),
                                    strong: ({ children }: { children?: React.ReactNode }) => (
                                      <strong className="font-semibold text-[hsl(var(--ink))]">{children}</strong>
                                    ),
                                    blockquote: ({ children }: { children?: React.ReactNode }) => {
                                      const extractText = (node: React.ReactNode): string => {
                                        if (!node) return ""
                                        if (typeof node === "string" || typeof node === "number") return String(node)
                                        if (Array.isArray(node)) return node.map(extractText).join("")
                                        if (React.isValidElement(node) && node.props && typeof node.props === "object" && "children" in node.props) {
                                          return extractText(node.props.children as React.ReactNode)
                                        }
                                        return ""
                                      }
                                      const text = extractText(children).trim()
                                      if (!text || /^([><\s]|&gt;|&lt;)+$/.test(text)) return null
                                      return (
                                        <blockquote className="my-3 border-l-2 border-black/20 dark:border-white/20 bg-black/5 dark:bg-white/[0.03] px-3.5 py-2 rounded-r-lg text-[12.5px] text-[hsl(var(--muted))] italic">
                                          {children}
                                        </blockquote>
                                      )
                                    },
                                    pre: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
                                    table: ({ children }: { children?: React.ReactNode }) => (
                                      <div className="my-3 w-full overflow-x-auto rounded-xl border border-white/10 bg-black/40 shadow-sm">
                                        <table className="w-full text-left text-xs border-collapse font-sans min-w-[500px]">
                                          {children}
                                        </table>
                                      </div>
                                    ),
                                    thead: ({ children }: { children?: React.ReactNode }) => (
                                      <thead className="border-b border-white/10 bg-white/5 uppercase tracking-wider text-[10.5px] font-mono text-[hsl(var(--muted))]">
                                        {children}
                                      </thead>
                                    ),
                                    th: ({ children }: { children?: React.ReactNode }) => (
                                      <th className="px-3.5 py-2.5 font-semibold text-[hsl(var(--ink))] whitespace-nowrap">
                                        {children}
                                      </th>
                                    ),
                                    td: ({ children }: { children?: React.ReactNode }) => (
                                      <td className="px-3.5 py-2 border-t border-white/5 text-[hsl(var(--ink))]/90 whitespace-normal leading-relaxed text-[12px]">
                                        {children}
                                      </td>
                                    ),
                                    tr: ({ children }: { children?: React.ReactNode }) => (
                                      <tr className="hover:bg-white/[0.03] transition-colors even:bg-white/[0.015]">
                                        {children}
                                      </tr>
                                    ),
                                    code: ({ inline, className, children, ...props }: React.HTMLAttributes<HTMLElement> & { inline?: boolean }) => {
                                      const extractCodeText = (node: React.ReactNode): string => {
                                        if (!node) return ""
                                        if (typeof node === "string" || typeof node === "number") return String(node)
                                        if (Array.isArray(node)) return node.map(extractCodeText).join("")
                                        if (React.isValidElement(node) && node.props && typeof node.props === "object" && "children" in node.props) {
                                          return extractCodeText((node.props as { children?: React.ReactNode }).children)
                                        }
                                        return ""
                                      }
                                      const codeContent = extractCodeText(children).trim()
                                      const isLang = /language-(openui|open-ui|intelligent-ui|intelligentui|generative-ui|ui)/i.test(className || "")
                                      const isSyntax = !inline && isOpenUICode(codeContent)

                                      if (!inline && (isLang || isSyntax)) {
                                        return (
                                          <PerspectiveTilt maxTilt={3} scaleOnHover={1.008}>
                                            <IntelligentUIRenderer code={codeContent} streaming={streaming} />
                                          </PerspectiveTilt>
                                        )
                                      }

                                      if (inline) {
                                        return (
                                          <code className="px-1.5 py-0.5 rounded font-mono text-[11px] bg-black/5 dark:bg-white/10 text-[hsl(var(--ink))] border border-black/10 dark:border-white/10 break-all" {...props}>
                                            {children}
                                          </code>
                                        )
                                      }

                                      if (!codeContent.includes("\n") && codeContent.length < 140) {
                                        return (
                                          <code className="inline-block px-2 py-0.5 my-1 rounded-md font-mono text-[11.5px] bg-black/5 dark:bg-white/[0.07] text-[hsl(var(--ink))] border border-black/10 dark:border-white/10 hover:bg-black/10 dark:hover:bg-white/10 transition-colors break-all" {...props}>
                                            {children}
                                          </code>
                                        )
                                      }

                                      return (
                                        <div className="my-3 rounded-xl border border-white/10 bg-black/50 p-3.5 overflow-x-auto font-mono text-xs shadow-inner">
                                          <code className={className} {...props}>{children}</code>
                                        </div>
                                      )
                                    },
                                    hr: () => <hr className="my-3.5 border-t border-white/[0.08]" />,
                                  })

export const MessageShow = React.memo(function MessageShow({ showContent, streaming = false }: { showContent: string; streaming?: boolean }) {
const extracted = extractOpenUIFromMarkdown(showContent)
                                  if (extracted.isMatch && !showContent.includes("```")) {
                                    return (
                                      <div className="space-y-3">
                                        {extracted.proseBefore && (
                                          <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents(streaming)}>
                                            {extracted.proseBefore}
                                          </ReactMarkdown>
                                        )}
                                        <PerspectiveTilt maxTilt={3} scaleOnHover={1.008}>
                                          <IntelligentUIRenderer code={extracted.code.trim()} streaming={streaming} />
                                        </PerspectiveTilt>
                                        {extracted.proseAfter && (
                                          <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents(streaming)}>
                                            {extracted.proseAfter}
                                          </ReactMarkdown>
                                        )}
                                      </div>
                                    )
                                  }

                                  return (
                                    <ReactMarkdown
                                      remarkPlugins={[remarkGfm]}
                                      components={markdownComponents(streaming)}
                                    >
                                      {showContent}
                                    </ReactMarkdown>
                                  )
})

export const ChatTab: React.FC = () => {
  const activeThread = useActiveThread()
  const partialText = useFriday((s) => s.utterance?.partial || "")
  const orbState = useFriday((s) => s.orb)
  const micMuted = useFriday((s) => s.micMuted)
  const chatHistoryOpen = useFriday((s) => s.chatHistoryOpen)
  const toggleChatHistory = useFriday((s) => s.toggleChatHistory)
  const createThread = useFriday((s) => s.createThread)
  const renameThread = useFriday((s) => s.renameThread)
  const deleteThread = useFriday((s) => s.deleteThread)
  const hydrateThreadsFromBackend = useFriday((s) => s.hydrateThreadsFromBackend)
  const threads = useFriday((s) => s.threads)
  const aiModels = useFriday((s) => s.aiModels)
  const activeModelId = useFriday((s) => s.activeModelId)
  const setActiveModel = useFriday((s) => s.setActiveModel)
  const websiteActions = useWebsiteActions(state => state.actions)

  const [inputText, setInputText] = useChatDraft(activeThread?.id)
  const [motionRequest, setMotionRequest] = useState<CreativeChatBrief>()
  const [motionToolThreadId, setMotionToolThreadId] = useState<string>()
  const motionToolSelected = Boolean(activeThread && motionToolThreadId === activeThread.id)
  const [commandError, setCommandError] = useState("")
  const extensionPackages=useExtensions(s=>s.packages)
  const commands=useMemo(()=>slashCommands(extensionPackages),[extensionPackages])
  const [expandedMode, setExpandedMode] = useState(false)
  const [isEditingTitle, setIsEditingTitle] = useState(false)
  const [titleValue, setTitleValue] = useState("")
  const [isDeletingActive, setIsDeletingActive] = useState(false)
  const titleInputRef = useRef<HTMLInputElement>(null)
  const composerTextareaRef = useRef<HTMLTextAreaElement>(null)

  const threadMessages = activeThread?.messages || []
  const busy = orbState === "thinking" || orbState === "speaking"
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const smoothScrollRef = useRef<SmoothScrollHandle>(null)
  const followLatestRef = useRef(true)

  useEffect(() => {
    setMotionToolThreadId(current => current === activeThread?.id ? current : undefined)
  }, [activeThread?.id])

  useEffect(() => {
    hydrateThreadsFromBackend()
  }, [hydrateThreadsFromBackend])

  useEffect(() => {
    if (isEditingTitle && titleInputRef.current) {
      titleInputRef.current.focus()
      titleInputRef.current.select()
    }
  }, [isEditingTitle])

  useEffect(() => {
    if (!threadMessages.length && !partialText) return
    if (!followLatestRef.current) return
    smoothScrollRef.current?.scrollToBottom()
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [threadMessages.length, busy, partialText])
  useEffect(() => {
    followLatestRef.current = true
    const container = smoothScrollRef.current?.getContainer()
    if (!container) return
    const track = () => { followLatestRef.current = container.scrollHeight - container.scrollTop - container.clientHeight < 80 }
    container.addEventListener("scroll", track, { passive: true })
    return () => container.removeEventListener("scroll", track)
  }, [activeThread?.id])

  const handleNewChat = () => {
    useDailyWork.setState({ selectedSourceIds: [], selectedTaskId: undefined, contextProjectId: undefined })
    createThread()
    setTimeout(() => {
      composerTextareaRef.current?.focus()
    }, 50)
  }

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === "n" || e.key === "N")) {
        e.preventDefault()
        handleNewChat()
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === "h" || e.key === "H")) {
        e.preventDefault()
        toggleChatHistory()
      }
      if (e.key === "Escape" && chatHistoryOpen) {
        toggleChatHistory(false)
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [chatHistoryOpen, toggleChatHistory])

  useEffect(() => {
    const id = sessionStorage.getItem("friday-open-message")
    const node = id ? document.getElementById(`message-${id}`) : null
    if (node) { node.scrollIntoView({ behavior: "instant", block: "center" }); sessionStorage.removeItem("friday-open-message") }
  }, [threadMessages, activeThread?.id])

  const handleStartEditTitle = () => {
    if (!activeThread) return
    setTitleValue(activeThread.title)
    setIsEditingTitle(true)
  }

  const handleCommitTitle = () => {
    if (activeThread && titleValue.trim() && titleValue.trim() !== activeThread.title) {
      renameThread(activeThread.id, titleValue.trim())
    }
    setIsEditingTitle(false)
  }

  const openMotionBrief = (text = "", sourceMessageId?: string) => {
    const conversationId = activeThread?.id || createThread()
    setMotionRequest({ id: crypto.randomUUID(), conversationId, text, sourceMessageId })
  }

  const handleSend = () => {
    if (!inputText.trim()) return
    setCommandError("")
    const motionBrief = openMotionChatCommand(inputText)
    if (motionBrief !== null) {
      openMotionBrief(motionBrief); setInputText(""); return
    }
    try {
      const artifact = parseChatArtifactSlash(inputText, commands)
      if (artifact) { stageChatCommandArtifact({ kind: "chat", id: activeThread?.id || createThread() }, artifact.command, artifact.brief); setMotionToolThreadId(undefined); setInputText(""); return }
    } catch (failure) { setCommandError(failure instanceof Error ? failure.message : String(failure)); return }
    const command=exactSlash(commands,inputText)
    if(command){void handleCommand(command);return}
    if (motionToolSelected) {
      openMotionBrief(inputText.trim()); setInputText(""); return
    }
    void sendChatMessage(inputText, expandedMode, { projectId: useDailyWork.getState().contextProjectId }).catch(error => setInputText(String(error)))
    setInputText("")
  }

  const handleCommand=async(command:SlashCommand, selectedFromPicker = false)=>{
    try {
      setCommandError("")
      const action=command.action
      if (action.kind !== "openmotion") setMotionToolThreadId(undefined)
      if(action.kind === "editor" || action.kind === "work" || action.kind === "service" || action.kind === "artifact"){
        const selection = resolveChatArtifactCommandDraft(inputText, selectedFromPicker)
        stageChatCommandArtifact({ kind: "chat", id: activeThread?.id || createThread() }, command, selection.brief); setInputText(selection.nextDraft)
      } else if(action.kind === "openmotion"){
        setMotionToolThreadId(activeThread?.id || createThread())
        // Choosing from the slash button may accompany an existing draft.
        // Only the picker query itself is consumed; the brief stays editable.
        if (/^\/[a-z0-9/-]*$/i.test(inputText.trim())) setInputText("")
        composerTextareaRef.current?.focus()
      }
      else if(action.kind === "workspace"){
        const target = workspaceAction(action.actionId)
        if (!target || target.scope !== "global" || target.entry !== "navigate") throw new Error("This workspace action is no longer available.")
        openWorkRecord("", target.view)
        setInputText(resolveChatArtifactCommandDraft(inputText, selectedFromPicker).nextDraft)
      }
      else if(action.kind === "navigate"){setInputText("");useFriday.getState().setTab(action.tab)}
      else if(action.kind === "new"){setInputText("");handleNewChat()}
      else if(action.kind === "help")setInputText(commands.map(c=>`${c.name} — ${c.description}`).join("\n"))
      else {
        const request=pluginRequest(command,useExtensions.getState().packages)
        setInputText("");await sendChatMessage(request.text,expandedMode,{projectId:useDailyWork.getState().contextProjectId,toolCall:request.toolCall})
      }
    }catch(error){setCommandError(error instanceof Error ? error.message : String(error))}
  }

  const handleVoiceToggle = () => {
    const s = useFriday.getState()
    if (s.orb === "listening") {
      void s.stopVoiceCapture()
    } else {
      void s.startVoiceCapture()
    }
  }

  const quickPrompts = [
    { label: "Inspect my desktop", desc: "Read the active window and explain what is on screen", icon: Eye, cmd: "What is on my screen right now?" },
    { label: "Work on a project", desc: "Pick up your files, ideas, and next steps", icon: FolderKanban, route: "projects" as const },
    { label: "Find a business", desc: "Explore the map and start a website brief", icon: Compass, route: "map" as const },
  ]

  return (
    <div className={cn("talk-surface flex h-full w-full overflow-hidden relative", threadMessages.length === 0 && "is-empty")}>
      {/* Collapsible Chat History Sidebar */}
      <ChatHistorySidebar
        open={chatHistoryOpen}
        onClose={() => toggleChatHistory(false)}
        onNewChat={handleNewChat}
      />

      {/* Main Chat Column */}
      <div className="talk-column flex flex-col flex-1 h-full min-w-0 min-h-0 overflow-hidden relative">
        <div className="talk-toolbar">
          <div className="talk-toolbar-start">
            <Button type="button" variant="ghost" size="icon-sm" onClick={() => toggleChatHistory()} title="Conversation history (Ctrl+H)" aria-label="Toggle history panel"><PanelLeft size={17} /></Button>
            <Button type="button" variant="ghost" size="sm" onClick={handleNewChat} title="New conversation (Ctrl+N)" aria-label="Start new chat"><Plus size={16} /><span className="hidden sm:inline">New conversation</span></Button>
            {isEditingTitle ? (
              <input ref={titleInputRef} value={titleValue} aria-label="Conversation title" onChange={(e) => setTitleValue(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") handleCommitTitle(); if (e.key === "Escape") setIsEditingTitle(false) }} onBlur={handleCommitTitle} className="talk-thread-title bg-transparent border-b border-white/20 p-1" />
            ) : activeThread && threadMessages.length > 0 && <button type="button" className="talk-thread-title" onClick={handleStartEditTitle} title="Rename conversation">{activeThread.title}</button>}
          </div>
          <div className="talk-toolbar-end">
            <select value={activeModelId} onChange={(event) => { void setActiveModel(event.target.value).catch((error: unknown) => { setInputText(error instanceof Error ? error.message : String(error)) }) }} className="talk-model" aria-label="Active reasoning model">
              {aiModels.map((model) => <option key={model.id} value={model.id}>{model.name}</option>)}
            </select>
            {activeThread && threadMessages.length > 0 && (isDeletingActive ? (
              <div className="flex gap-2 text-xs"><button type="button" className="text-rose-400" onClick={() => { deleteThread(activeThread.id); setIsDeletingActive(false) }}>Delete</button><button type="button" onClick={() => setIsDeletingActive(false)}>Cancel</button></div>
            ) : <Button type="button" variant="ghost" size="icon-sm" aria-label="Delete conversation" onClick={() => setIsDeletingActive(true)}><Trash2 size={15} /></Button>)}
          </div>
        </div>
      <ConversationNavigator messages={threadMessages} threadId={activeThread?.id} scrollRef={smoothScrollRef} onNavigate={() => { followLatestRef.current = false }} />
      {/* Messages area with editorial column layout & virtual momentum smooth scroll */}
      <SmoothScroll ref={smoothScrollRef} className="talk-scroll flex-1 min-h-0 px-6 py-2" showScrollbar>
        <div className="talk-transcript mx-auto max-w-[880px] w-full space-y-8">
          {threadMessages.length === 0 ? (
            <WorkspaceCard className="talk-welcome">
              <WorkspaceCardHeader className="talk-welcome-heading">
                <div><span className="instrument-label">Your space to think & create</span><h1>Ready when<br />you are.</h1><p>Say the word. Turn an idea into your next piece of work.</p></div>
                <div className="talk-welcome-status" data-active={orbState !== "idle"} aria-label={`Voice ${orbState}`}><span className="talk-welcome-status-dot"/><span>{orbState === "idle" ? "Ready to listen" : orbState}</span></div>
              </WorkspaceCardHeader>
              <WorkspaceCardContent className="talk-welcome-actions">
                {quickPrompts.map((prompt) => <WorkspaceActionCard key={prompt.label} title={prompt.label} description={prompt.desc} icon={prompt.icon}
                  onClick={() => { if (prompt.route) useFriday.getState().setTab(prompt.route); else { setInputText(prompt.cmd ?? ""); composerTextareaRef.current?.focus() } }} />)}
              </WorkspaceCardContent>
            </WorkspaceCard>
          ) : (
            threadMessages.map((msg: Message) => {
              const savedWebsiteAction = websiteActionForMessage(msg, activeThread?.id || "", websiteActions)
              const messageDisplay = chatApprovalDisplay(msg, savedWebsiteAction)
              if (msg.role === "assistant") {
                const { sayText, showContent, plan, unboundDetails } = messageDisplay
                const calls = msg.toolCalls || msg.tool_calls
                // NEVER render an empty assistant card while thinking or if blank
                if (!sayText && !showContent && (!calls || calls.length === 0) && !plan && !unboundDetails) {
                  return null
                }
              }

              return (
                <article
                  id={`message-${msg.id}`}
                  key={msg.id}
                  className={`flex flex-col space-y-1.5 ${
                    msg.role === "user" ? "items-end" : "items-start"
                  }`}
                >
                  {/* 10px mono role/time header */}
                  <div className="flex items-center justify-between w-full font-instrument text-[10px] uppercase tracking-[.11em] text-[hsl(var(--muted))] select-none">
                    <div className="flex items-center gap-2">

                      <span className="text-[hsl(var(--ink))]">
                        {msg.role === "user" ? "Operator" : "FRIDAY"}
                      </span>
                      <span>·</span>
                      <span>{formatMessageTime(msg)}</span>
                      {msg.latency_ms && (
                        <>
                          <span>·</span>
                          <span className="text-[hsl(var(--muted))]">{msg.latency_ms}ms</span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Message Body */}
                  {msg.role === "user" ? (
                    <div className="user-entry whitespace-pre-wrap">
                      {msg.content || msg.say}
                    </div>
                  ) : (
                    <div className="assistant-entry w-full space-y-4">
                      {(() => {
                        const { sayText, showContent, unboundDetails } = messageDisplay
                        const calls = msg.toolCalls || msg.tool_calls
                        const hasCalls = Boolean(calls && calls.length > 0)

                        return (
                          <>
                            {sayText && (
                              <div className={`flex items-start gap-3 ${showContent ? "pb-3.5 border-b border-white/[0.08]" : ""}`}>
                                <div className="flex-1 text-[14.5px] leading-relaxed text-[hsl(var(--ink))] font-normal tracking-[-0.005em]">
                                  {sayText}
                                </div>
                              </div>
                            )}

                            {showContent && (
                              <div data-message-show className="space-y-3 text-[13.5px] leading-relaxed text-[hsl(var(--ink))]/90 font-sans">
                                <MessageShow showContent={showContent} />
                              </div>
                            )}
                            {hasCalls && <ChatResearchSources calls={calls!} />}
                            {unboundDetails && <><details className="text-xs text-[hsl(var(--muted))]"><summary className="cursor-pointer">Saved action details</summary><pre className="mt-2 max-h-48 overflow-auto rounded-lg border border-[hsl(var(--line))] bg-[hsl(var(--surface))] p-3 font-mono text-xs text-[hsl(var(--ink))]">{unboundDetails}</pre></details><Button variant="outline" size="sm" onClick={() => useFriday.getState().setTab("projects")}>Review in Work</Button></>}

                            {/* Collapsible tool execution summary */}
                            {hasCalls && <ChatToolTimeline calls={calls!} />}
                          </>
                        )
                      })()}

                    {/* Interactive Plan Confirmation Card */}
                    {(() => {
                      const plan = messageDisplay.plan
                      if (!plan) return null
                      if (savedWebsiteAction) return <WebsiteActionConfirmation key={plan.id} action={savedWebsiteAction} />
                      return (
                        <InteractivePlanCard
                          key={plan.id}
                          plan={plan}
                          busy={busy}
                          onConfirm={(planId) => {
                            useFriday.getState().confirmPendingPlan?.(planId)
                          }}
                          onCancel={(planId) => {
                            useFriday.getState().cancelPendingPlan?.(planId)
                          }}
                        />
                      )
                    })()}
                    {!messageDisplay.plan && <AnswerActions message={msg} threadId={activeThread?.id || ""}><ChatReplyActions videoDisabled={!isDesktop} onMakeVideo={() => openMotionBrief([messageDisplay.sayText, messageDisplay.showContent].filter(Boolean).join("\n\n"), msg.id)} onKeepArtifact={() => { try { if (activeThread) stageChatReplyArtifact({ kind: "chat", id: activeThread.id }, [messageDisplay.sayText, messageDisplay.showContent].filter(Boolean).join("\n\n"), msg.id) } catch (failure) { setCommandError(failure instanceof Error ? failure.message : String(failure)) } }} /></AnswerActions>}
                  </div>
                )}
              </article>
            )})
          )}

          {/* Live hearing transcript; activity glow belongs to the composer. */}
          {(orbState === "listening" || partialText.length > 0) && (
            <div className="rounded-[14px] border border-[hsl(var(--signal))]/40 bg-[hsl(var(--surface-raised))] p-3 flex items-center justify-between text-xs font-mono shadow-xs">
              <div className="flex items-center gap-2.5 text-[hsl(var(--signal))] min-w-0">
                <span className="hearing-signal" aria-hidden="true" />
                <span className="font-semibold uppercase tracking-wider shrink-0 text-[11px]">HEARING:</span>
                <span className="text-[hsl(var(--ink))] truncate font-sans italic">
                  "{partialText || "Listening for command..."}"
                </span>
              </div>
              {partialText && (
                <button
                  type="button"
                  onClick={() => {
                    sendChatMessage(partialText)
                    useFriday.getState().setPartial("")
                    useFriday.getState().setOrb("thinking")
                  }}
                  className="px-2.5 py-1 rounded bg-[hsl(var(--signal))]/15 hover:bg-[hsl(var(--signal))]/25 text-[hsl(var(--signal))] border border-[hsl(var(--signal))]/30 text-[10px] font-mono cursor-pointer shrink-0 ml-2"
                >
                  Execute
                </button>
              )}
            </div>
          )}

          <VoiceContract />
          {commandError && <p className="text-sm" role="alert">{commandError}</p>}
          {activeThread && <ChatArtifactShelf conversation={{ kind: "chat", id: activeThread.id }} />}
          {activeThread && <OpenMotionChat key={`motion:${activeThread.id}`} conversation={{ kind: "chat", id: activeThread.id }} request={motionRequest?.conversationId === activeThread.id ? motionRequest : undefined} onUseContext={text => {
            if (useFriday.getState().activeThreadId !== activeThread.id) return false
            setMotionToolThreadId(undefined)
            setInputText([inputText.trim(), text].filter(Boolean).join("\n\n")); composerTextareaRef.current?.focus(); return true
          }} />}
          <ChatWorkingStatus threadId={activeThread?.id} />
          <div ref={messagesEndRef} />
        </div>
      </SmoothScroll>

      {/* Composer fixed at bottom with breathing room */}
      <div className="talk-composer-wrap" data-workbench-attachment-drop onDragOver={event => event.preventDefault()} onDrop={event => {
        event.preventDefault(); event.stopPropagation()
        const files = Array.from(event.dataTransfer.files)
        const owner = captureAttachmentOwner()
        void (async () => { try { for (const file of files) await attachDroppedFile(file, owner) } catch (failure) { useDailyWork.setState({ error: String(failure) }) } })()
      }}>
        <div className="mx-auto max-w-[880px] w-full">
          <FridayComposer
            context={<><SourceChips /><SkillContextTray />{motionToolSelected && <div className="composer-tool-context" role="group" aria-label="Selected chat tool"><span><Film size={14} aria-hidden="true" />OpenMotion</span><Button type="button" size="icon-sm" variant="ghost" aria-label="Remove OpenMotion tag" onClick={() => { setMotionToolThreadId(undefined); composerTextareaRef.current?.focus() }}><X size={14} aria-hidden="true" /></Button></div>}</>}
            placeholder={motionToolSelected ? "Describe your video, then send to OpenMotion…" : undefined}
            onAttach={() => useDailyWork.getState().openCapture()}
            textareaRef={composerTextareaRef}
            value={inputText}
            onValueChange={setInputText}
            commands={commands}
            onCommand={command=>void handleCommand(command, true)}
            onSubmit={handleSend}
            onVoice={handleVoiceToggle}
            onStop={() => void cancelActiveExecution()}
            busy={busy}
            isListening={orbState === "listening" && !micMuted}
            expanded={expandedMode}
            onToggleExpanded={() => setExpandedMode((prev) => !prev)}
          />
        </div>
      </div>
    </div>
  </div>
  )
}

export default ChatTab
