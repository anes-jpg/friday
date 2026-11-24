import { useFriday } from "@/lib/store"

/** Inline slash reference; prose follows the actual request owned by this thread. */
export function ChatWorkingStatus({ threadId }: { threadId?: string }) {
  const work = useFriday(state => state.chatWork)
  const orb = useFriday(state => state.orb)
  if (!work || work.threadId !== threadId || (orb !== "thinking" && orb !== "speaking")) return null
  const label = orb === "speaking" ? "Speaking the response…" : work.label
  return <div className="chat-working-status" role="status"><span aria-hidden="true">/</span><span>{label}</span></div>
}
