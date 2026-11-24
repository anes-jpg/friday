export interface RegexInput {
  pattern: string
  flags: string
  text: string
}

export interface RegexResult {
  matches: { match: string; index: number; groups: (string | undefined)[] }[]
  error: string | null
  limited: boolean
}

export const MAX_REGEX_INPUT = 100_000
export const MAX_REGEX_PATTERN = 4_096
export const MAX_REGEX_MATCHES = 500
const MAX_RESULT_SIZE = 200_000

export function regexInputError(input: RegexInput): string | null {
  if (input.text.length > MAX_REGEX_INPUT) return "Test text is limited to 100,000 characters."
  if (input.pattern.length > MAX_REGEX_PATTERN) return "Patterns are limited to 4,096 characters."
  if (input.flags.length > 10) return "Too many regex flags."
  return null
}

// Execute only in a disposable worker: even one RegExp.exec can backtrack forever.
export function evaluateRegex(input: RegexInput): RegexResult {
  const error = regexInputError(input)
  if (error) return { matches: [], error, limited: false }
  try {
    const regex = new RegExp(input.pattern, input.flags)
    const unicode = input.flags.includes("u") || input.flags.includes("v")
    const matches: RegexResult["matches"] = []
    let size = 0
    let match: RegExpExecArray | null
    while ((match = regex.exec(input.text)) !== null) {
      size += match.reduce((total, value) => total + (value?.length ?? 0) + 1, 0)
      if (matches.length >= MAX_REGEX_MATCHES || size > MAX_RESULT_SIZE) {
        return { matches, error: null, limited: true }
      }
      matches.push({ match: match[0], index: match.index, groups: match.slice(1) })
      if (!regex.global) break
      if (match[0] === "") {
        // AdvanceStringIndex: never leave lastIndex inside a surrogate pair.
        const codePoint = input.text.codePointAt(regex.lastIndex)
        regex.lastIndex += unicode && codePoint !== undefined && codePoint > 0xffff ? 2 : 1
      }
    }
    return { matches, error: null, limited: false }
  } catch (error) {
    return { matches: [], error: error instanceof Error ? error.message : String(error), limited: false }
  }
}
