import type { Message } from "./types"

/** Decode the response envelope once; preserve escapes inside code and OpenUI. */
export function parseMessageDisplay(message: Pick<Message, "say" | "show" | "content">): { sayText: string; showContent: string } {
  let sayText = (message.say || "").trim()
  let showContent = (message.show || (message.content !== message.say ? message.content : "") || "").trim()
  const candidate = showContent || sayText
  const envelope = candidate.replace(/^```json\s*\n([\s\S]*?)\n```$/i, "$1").trim()
  if (envelope.startsWith("{") && envelope.endsWith("}")) {
    try {
      const parsed: unknown = JSON.parse(envelope)
      if (parsed && typeof parsed === "object" && "say" in parsed && "show" in parsed
          && typeof parsed.say === "string" && typeof parsed.show === "string") {
        sayText = parsed.say.trim()
        showContent = parsed.show.trim()
      }
    } catch {
      // Partial streamed text remains readable until a complete envelope arrives.
    }
  }
  sayText = cleanProse(sayText)
  const seen = new Set<string>()
  showContent = showContent.split(/(```[^\n]*\n[\s\S]*?```)/g).map((part, index) => {
    if (index % 2) {
      if (seen.has(part)) return ""
      seen.add(part)
      return part
    }
    return cleanProse(part).split(/\n{2,}/).filter(paragraph => {
      if (paragraph.length < 40) return true
      if (seen.has(paragraph)) return false
      seen.add(paragraph)
      return true
    }).join("\n\n")
  }).join("\n\n").trim()
  if (sayText && (showContent === sayText || showContent === `### Result\n${sayText}`)) showContent = ""
  else if (sayText && showContent.startsWith(sayText)) showContent = showContent.slice(sayText.length).trim()
  return { sayText, showContent }
}

function cleanProse(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/\[Instruction:[\s\S]*?\]/gi, "").trim()
}
