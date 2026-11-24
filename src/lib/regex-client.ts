import { regexInputError, type RegexInput, type RegexResult } from "./regex-evaluation"

export const REGEX_TIMEOUT_MS = 1_000

export function startRegexEvaluation(input: RegexInput, publish: (result: RegexResult) => void): () => void {
  let worker: Worker | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let settled = false
  const cancel = () => {
    settled = true
    clearTimeout(timer)
    worker?.terminate()
  }
  const finish = (result: RegexResult) => {
    if (settled) return
    cancel()
    publish(result)
  }
  const fail = (error: string) => finish({ matches: [], error, limited: false })
  const error = regexInputError(input)
  if (error) {
    fail(error)
    return cancel
  }
  try {
    worker = new Worker(new URL("./regex.worker.ts", import.meta.url), { type: "module" })
    worker.onmessage = (event: MessageEvent<RegexResult>) => finish(event.data)
    worker.onerror = event => {
      event.preventDefault()
      fail("Regex evaluation could not start. Try again.")
    }
    worker.onmessageerror = () => fail("Regex evaluation returned an unreadable result.")
    timer = setTimeout(() => fail("Regex evaluation exceeded 1 second. Simplify the pattern or shorten the text."), REGEX_TIMEOUT_MS)
    worker.postMessage(input)
  } catch {
    fail("Regex evaluation is unavailable in this window.")
  }
  return cancel
}
