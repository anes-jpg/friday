import { useState } from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { mockIPC } from "@tauri-apps/api/mocks"
import type { ToolCall } from "../../src/lib/types"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/workbench.css"

const threadId = "research-fixture-thread", runId = "research-fixture-run"
const sourceUrl = `${location.origin}/tests/fixtures/chat-research.html?captured=listing`
const pictureUrl = `${location.origin}/tests/fixtures/chat-research-phone.svg`
const listingUrl = `${location.origin}/buy/fixture-phone?condition=used&source=observed`
const malformed = 'Col([Text("Fixture product details"), Table(["Aspect", "Details"], [["Display", "6.5" 4K HDR OLED"], ["Weight", "186 g"]])])'
const repaired = 'Col[[Text("Fixture product details"), Table(["Aspect", "Details"], [["Display", "6.5 inch OLED"], ["Weight", "186 g"]])]]'
const escaped = 'root = Col([Text("6.5\\\" OLED"), Text("C:\\\\notes\\\\new.txt; literal \\\\n and \\\\t")])'
const receipt = {
  status: "success", url: sourceUrl, title: "Observed fixture seller page", content: "Captured details: used condition, OLED display and page-declared seller. Confirm condition and availability before buying.",
  images: [{ url: `${pictureUrl}?view=front`, alt: "Observed fixture phone front" }, { url: `${pictureUrl}?view=rear`, alt: "Observed fixture phone rear" }],
  links: [{ url: listingUrl, label: "Exact source purchase destination" }],
  products: [{ name: "Sony Xperia fixture listing", price: "42000", currency: "DZD", seller: "Page-declared fixture shop", url: listingUrl }],
  locations: [{ name: "Coordinate shop", address: "Observed address, Oran, Algeria", latitude: 35.7, longitude: -0.64 }, { name: "Address shop", address: "Rue A & B, Oran, Algeria" }],
  results: [],
}
const toolCalls: ToolCall[] = [
  { id: "observed", name: "web.extract", tier: "green", status: "ok", args: { url: sourceUrl }, output: JSON.stringify({ status: "success", extracted: JSON.stringify(receipt) }) },
  { id: "failed", name: "web.extract", tier: "green", status: "failed", args: {}, output: JSON.stringify({ ...receipt, url: `${location.origin}/failed`, title: "Failed evidence must not render", products: [{ name: "Failed seller", price: "1", currency: "DZD" }] }) },
  { id: "recap", name: "browser.crawl", tier: "green", status: "ok", args: {}, output: JSON.stringify({ status: "success", result: "Autonomous recap claims 12000 DZD, pictures and a seller without page evidence." }) },
  { id: "search", name: "web.browse", tier: "green", status: "ok", args: {}, output: JSON.stringify({ results: [{ url: `${location.origin}/search-excerpt`, title: "Indexed fixture search result", snippet: "An indexed excerpt, not an observed seller page.", images: [{ url: pictureUrl }], products: [{ name: "Search seller must not render", price: "10", currency: "DZD" }], locations: [{ address: "Search address must not render" }] }] }) },
]
const savedMessages = [
  { id: "research-fixture-user", role: "user", say: "Show the phone details, source pictures and places to buy.", created_at: 1794459600 },
  { id: `msg-${runId}-assistant`, role: "assistant", say: "The source details and seller locations are below.", show: `Captured page details remain available below the generated view.\n\n\`\`\`openui\n${malformed}\n\`\`\``, created_at: 1794459660 },
]
const history = [{ messageId: `msg-${runId}-assistant`, runId, status: "completed", actions: toolCalls.map(call => ({ id: call.id, tool: call.name, tier: "Green", status: call.status === "failed" ? "failed" : "completed", args: call.args, outcome: { tool_name: call.name, output: call.output } })) }]
const commands: string[] = []
mockIPC((command, args) => {
  commands.push(command)
  const requestedThread = args && typeof args === "object" && "threadId" in args ? args.threadId : undefined
  if (command === "get_threads") return [{ id: threadId, title: "Captured research conversation", created_at: 1794459600, updated_at: 1794459660, message_count: savedMessages.length, pinned: false }]
  if (command === "get_active_thread") return threadId
  if (command === "get_messages") return requestedThread === threadId ? savedMessages : []
  if (command === "get_thread_tool_history") return requestedThread === threadId ? history : []
  if (["workspace_save", "set_active_thread", "workspace_import", "workspace_import_daily", "get_speech_readiness"].includes(command)) return null
  throw new Error(`Unexpected research fixture command: ${command}`)
}, { shouldMockEvents: true })
const [{ ChatTab, MessageShow }, { useFriday }, { useDailyWork }, { useSettings }] = await Promise.all([
  import("../../src/surfaces/console/ChatTab"), import("../../src/lib/store"), import("../../src/lib/daily-work"), import("../../src/lib/settings"),
])
useDailyWork.setState({ ready: true, launchReady: true, error: null })
useFriday.setState({ threads: [], activeThreadId: null, orb: "thinking", chatHistoryOpen: false, micMuted: true })
useSettings.setState(state => ({ saved: { ...state.saved, appearance: { ...state.saved.appearance, motion: "reduced" } } }))
const theme = new URLSearchParams(location.search).get("theme") === "dark" ? "dark" : "bright"
document.documentElement.dataset.theme = theme
document.documentElement.classList.toggle("dark", theme === "dark")
document.documentElement.classList.toggle("light", theme === "bright")
document.documentElement.classList.add("reduce-motion")
const replaceCalls = (calls: ToolCall[]) => useFriday.setState(state => ({ threads: state.threads.map(thread => thread.id === threadId ? { ...thread, messages: thread.messages.map(message => message.id === `msg-${runId}-assistant` ? { ...message, toolCalls: calls, tool_calls: calls } : message) } : thread) }))
const duplicateCalls: ToolCall[] = [
  { ...toolCalls[0], id: "partial-observed", output: JSON.stringify({ ...receipt, status: "partial", content: "" }) },
  { ...toolCalls[3], id: "same-source-search", output: JSON.stringify({ results: [{ url: sourceUrl, title: "Indexed same-source excerpt", snippet: "Indexed excerpt cannot replace observed pictures." }] }) },
  { ...toolCalls[0], id: "thin-repeat", output: JSON.stringify({ status: "partial", url: sourceUrl, title: "Later thin capture", content: "Later short text only.", results: [] }) },
]
const fixture = {
  sourceUrl, pictureUrl, listingUrl, malformed, repaired, escaped,
  get commands() { return commands }, get busy() { return useFriday.getState().orb === "thinking" },
  duplicateCaptures() { replaceCalls(duplicateCalls) },
  richerCapture() { replaceCalls([...duplicateCalls, { ...toolCalls[0], id: "richer-repeat", output: JSON.stringify({ ...receipt, title: "Richer observed seller capture", images: [...receipt.images, { url: `${pictureUrl}?view=detail`, alt: "Observed fixture phone detail" }] }) }]) },
  productPictures() { replaceCalls([{ ...toolCalls[0], id: "product-pictures", output: JSON.stringify({ ...receipt, title: "Observed product picture capture", products: [{ ...receipt.products[0], name: "Sony Xperia 1 III" }], images: [
    { url: `${pictureUrl}?view=logo`, alt: "Site logo" },
    { url: `${pictureUrl}?view=captcha`, alt: "CAPTCHA" },
    { url: `${pictureUrl}?view=related`, alt: "Sony Xperia 5 V" },
    { url: `${pictureUrl}?view=previous`, alt: "Sony Xperia 1 II" },
    { url: `${pictureUrl}?view=front`, alt: "Sony Xperia 1 III Price Algeria" },
    { url: `${pictureUrl}?view=rear`, alt: "Sony Xperia 1 III rear" },
  ] }) }]) },
}
declare global { interface Window { chatResearchFixture: typeof fixture } }
window.chatResearchFixture = fixture
function Fixture() {
  const [view, setView] = useState<"chat" | "stream" | "repaired" | "escaped">("chat")
  const [streaming, setStreaming] = useState(true)
  return <div className="friday-workspace h-screen flex flex-col"><div className="flex flex-wrap gap-4 p-2 text-xs"><span>Synthetic research fixture — no seller contacted.</span><button type="button" onClick={() => setView("chat")}>Fixture chat</button><button type="button" onClick={() => { setStreaming(true); setView("stream") }}>Streaming view</button><button type="button" onClick={() => setStreaming(false)}>Finish stream</button><button type="button" onClick={() => setView("repaired")}>Bracket view</button><button type="button" onClick={() => setView("escaped")}>Escaped view</button></div><div className="min-h-0 flex-1 overflow-auto">{view === "chat" ? <ChatTab /> : <section className="p-4 text-[hsl(var(--ink))]" data-fixture-view={view}><MessageShow showContent={`\`\`\`openui\n${view === "escaped" ? escaped : view === "repaired" ? repaired : malformed}\n\`\`\``} streaming={view === "stream" && streaming} /></section>}</div></div>
}
const root = document.getElementById("root")
if (!root) throw new Error("Missing research fixture root")
createRoot(root).render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Fixture /></QueryClientProvider>)
