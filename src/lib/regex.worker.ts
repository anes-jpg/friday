import { evaluateRegex, type RegexInput, type RegexResult } from "./regex-evaluation"

const worker = self as unknown as {
  onmessage: ((event: MessageEvent<RegexInput>) => void) | null
  postMessage: (result: RegexResult) => void
}
worker.onmessage = event => worker.postMessage(evaluateRegex(event.data))
