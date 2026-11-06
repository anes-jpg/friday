/** Bound untrusted generated input before entering the recursive parser. */
export function inspectOpenUISource(source: string): { complete: boolean; error?: string } {
  if (source.length > 200_000) return { complete: false, error: "This generated view exceeds the 200 KB preview limit." }
  const stack: string[] = []
  let quote = ""
  let escaped = false
  let comment = false
  for (let i = 0; i < source.length; i++) {
    const char = source[i]
    if (comment) { if (char === "\n") comment = false; continue }
    if (quote) { if (escaped) escaped = false; else if (char === "\\") escaped = true; else if (char === quote) quote = ""; continue }
    if (char === "#" || (char === "/" && source[i + 1] === "/")) { comment = true; continue }
    if (char === '"' || char === "'") { quote = char; continue }
    if (["(", "[", "{"].includes(char)) { stack.push(char); if (stack.length > 48) return { complete: false, error: "This generated view is nested too deeply." } }
    if (")]}".includes(char)) {
      const expected: Record<string, string> = { ")": "(", "]": "[", "}": "{" }
      if (stack.pop() !== expected[char]) return { complete: false, error: "The generated view has mismatched brackets. Open the source to repair it." }
    }
  }
  if (quote || stack.length) return { complete: false, error: "This generated view is incomplete. Waiting for the rest of the response; you can inspect its source." }
  return { complete: true }
}
