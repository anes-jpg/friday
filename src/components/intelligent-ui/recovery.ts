import type { OpenUISourceStatus } from "./types"

/** Bound untrusted input. Completion belongs to the caller's actual stream lifecycle. */
export function inspectOpenUISource(source: string): { status: OpenUISourceStatus; complete: boolean; error?: string } {
  if (source.length > 200_000) return { status: "invalid", complete: false, error: "This generated view exceeds the 200 KB preview limit." }
  const stack: string[] = []
  let quote = ""
  let escaped = false
  let comment = false
  let lastSignificant = ""
  for (let i = 0; i < source.length; i++) {
    const char = source[i]
    if (comment) { if (char === "\n") comment = false; continue }
    if (quote) { if (escaped) escaped = false; else if (char === "\\") escaped = true; else if (char === quote) quote = ""; continue }
    if (char === "#" || (char === "/" && source[i + 1] === "/")) { comment = true; continue }
    if (!/\s/.test(char)) lastSignificant = char
    if (char === '"' || char === "'") { quote = char; continue }
    if (["(", "[", "{"].includes(char)) { stack.push(char); if (stack.length > 48) return { status: "invalid", complete: false, error: "This generated view is nested too deeply." } }
    if (")]}".includes(char)) {
      const expected: Record<string, string> = { ")": "(", "]": "[", "}": "{" }
      if (stack.pop() !== expected[char]) return { status: "invalid", complete: false, error: "The generated view has mismatched brackets. Open the source to repair it." }
    }
  }
  if (quote || stack.length || lastSignificant === "=") return { status: "incomplete", complete: false, error: "This generated view is incomplete. Its source is available to inspect or repair." }
  return { status: "complete", complete: true }
}
