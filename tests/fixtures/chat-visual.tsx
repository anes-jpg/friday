import { useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { Message, PendingPlanBackend, ToolCall } from "../../src/lib/types"
import type { DshSession, DshSessionMessage, DshStatus } from "../../src/lib/dsh-harness"
import type { WorkspaceProject } from "../../src/lib/projects"
import type { McpServer } from "../../src/lib/mcp"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"
import "../../src/styles/workbench.css"
import "../../src/styles/motion-system.css"
import "../../src/styles/frosted-shell.css"
import "../../src/styles/frosted-chat.css"
import "./chat-visual.css"

// Actual ChatTab and complete HarnessPanel. Only their saved inputs are synthetic.
// The default has no native bridge. The focused follow-up mode uses a rejecting
// IPC mock to observe ordinary chat routing; it never runs a provider or service.
const params = new URLSearchParams(location.search)
const motionFollowUpMode = params.get("mode") === "motion-followup"
const motionFollowUpCalls: Array<{ command: string; args: unknown }> = []
const unexpectedIpc: string[] = []
if (motionFollowUpMode) {
  const { mockIPC } = await import("@tauri-apps/api/mocks")
  mockIPC((command, payload) => {
    motionFollowUpCalls.push({ command, args: structuredClone(payload ?? {}) })
    if (command === "get_active_thread") return null
    if (command === "get_speech_status") return { recordingId:null, status:"disabled", error:null, rms:0, partial_available:false, startup_ms:null, metrics:null, generation:0 }
    if (command === "mcp_oauth_status") return { state: "idle", attemptId: null, authorizationUrl: null, issuer: null, scopes: [], error: null }
    if (command === "submit_utterance") throw new Error("Fixture stopped at the ordinary chat boundary; no provider or native action ran.")
    unexpectedIpc.push(command)
    throw new Error(`Unexpected chat follow-up fixture IPC: ${command}`)
  })
}
const theme = params.get("theme") === "light" ? "bright" : "dark"
document.documentElement.dataset.theme = theme
document.documentElement.classList.toggle("dark", theme === "dark")
const [{ ChatTab }, { HarnessPanel }, { useFriday }, { useProjects }, { useDailyWork }, { useHarnessWorkspace }, { useSettings }, artifacts, { slashCommands }] = await Promise.all([
  import("../../src/surfaces/console/ChatTab"), import("../../src/components/workbench/HarnessPanel"),
  import("../../src/lib/store"), import("../../src/lib/projects"), import("../../src/lib/daily-work"),
  import("../../src/lib/harness-workspace"), import("../../src/lib/settings"), import("../../src/lib/chat-artifacts"), import("../../src/lib/slash-commands"),
])
const threadId = "chat-visual-product", sessionId = "chat-visual-session"
const project: WorkspaceProject = { id:"chat-visual-folder", name:"Product launch", rootPath:"C:/Fixture/Product launch", threadId, directive:"Keep the launch plan concise and useful.", kind:"design", status:"active", tags:[], instructions:"", responseLanguage:"en", contextLinks:[], providerId:"visual-provider", expanded:true, created_at:"2026-12-03T10:00:00.000Z", updated_at:"2026-12-03T11:00:00.000Z" }
const richReply = [
  "### A practical launch plan", "", "Start with the release notes, verify the links, then prepare the short product video.", "",
  "| Work | Owner | Next step |", "| --- | --- | --- |", "| Release notes | Product | Review the final wording |", "| Launch page | Design | Check keyboard and mobile layouts |", "| Product video | Motion | Confirm the storyboard before rendering |", "",
  "The draft command below is source text; it has not been executed.", "", "```ts", "const launch = { title: 'A calmer workspace', reviewRequired: true };",
  `const retainedReference = '${"launch-reference-".repeat(12)}';`, "console.log(launch.title, retainedReference);", "```", "",
  "- [x] Keep the folder and conversation ownership attached.", "- [ ] Review the two draft artifacts below.", "- [ ] Publish only after the final confirmation.",
].join("\n")
const messages: Message[] = [
  { id:"visual-user-one", role:"user", content:"Help me prepare the product launch. Keep the plan useful rather than making another wall of cards.", created_at:"2026-12-03T10:10:00.000Z" },
  { id:"visual-rich-reply", role:"assistant", content:richReply, say:"I’ve organized the launch into three reviewable pieces. The drafts are kept in this conversation.", show:richReply, created_at:"2026-12-03T10:11:00.000Z" },
  { id:"visual-user-two", role:"user", content:"The website headline is approved. Keep the existing colors and make the video feel like the application, with no extra effects.", created_at:"2026-12-03T10:12:00.000Z" },
  { id:"visual-short-reply", role:"assistant", content:"The approved headline and theme stay with the draft. The next step is a quick review of the outline before any generation starts.", say:"The approved headline and theme stay with the draft. The next step is a quick review of the outline before any generation starts.", created_at:"2026-12-03T10:13:00.000Z" },
]
type WorkStepFixtureState = "review" | "executing" | "tools"
const workStepMode = params.get("mode") === "steps"
let workStepState: WorkStepFixtureState = "review"
function workStepMessages(state: WorkStepFixtureState): Message[] {
  const plan: PendingPlanBackend = {
    id:"visual-work-plan", run_id:"visual-work-run", heard:"Prepare a reviewed launch note in the Product launch workspace.",
    steps:[
      { description:"Read the saved launch brief", tier:"green", completed:state === "executing" },
      { description:`Review the destination and retain this unfinished step before proceeding: ${"UnbrokenLaunchReference".repeat(6)}`, tier:"amber", completed:false },
      { description:"Write the approved launch note to the chosen workspace", tier:"red", completed:false },
      { description:"Verify the saved copy and retain the result receipt", tier:"green", completed:false },
    ],
    // A preceding incomplete row must never become Done merely because this index advances.
    current_step_index:2, tier:"red", status:state === "executing" ? "executing" : "awaiting_confirm", undoable:false,
    diff:JSON.stringify([{ tool:"workspace.save_note", arguments:{ projectId:project.id, title:"Launch note", contents:"Reviewed synthetic fixture draft" } }], null, 2),
  }
  const calls: ToolCall[] = [
    { id:"visual-tool-pending", name:"fs.read", tier:"green", status:"pending", args:{ path:"launch/brief.md" } },
    { id:"visual-tool-running", name:"web.search", tier:"green", status:"running", args:{ query:"Check the launch source references" }, started_at:"2026-12-03T10:15:00.000Z" },
    { id:"visual-tool-ok", name:"fs.read", tier:"green", status:"ok", args:{ path:"launch/notes.md" }, output:"Saved launch notes were read. No file was changed.", duration_ms:148 },
    { id:"visual-tool-failed", name:"fs.write", tier:"red", status:"failed", args:{ path:"launch/reviewed.md", content:"Synthetic draft" }, output:"The destination was unavailable. No file was written.", duration_ms:256 },
    { id:"visual-tool-refused", name:"fs.delete", tier:"red", status:"refused", args:{ path:"launch/old-notes.md" }, output:"The requested deletion was refused. Existing notes are retained." },
    { id:"visual-tool-cancelled", name:"mcp.open_motion.video_export", tier:"red", status:"cancelled", args:{ projectId:"visual-motion-project", rev:4 }, output:"The export request was cancelled before execution." },
    { id:"visual-tool-interrupted", name:"browser.inspect", tier:"green", status:"interrupted", args:{ target:"launch preview" }, output:"Inspection was interrupted. There is no completed result." },
  ]
  return [
    { id:"visual-step-user", role:"user", content:"Prepare the launch note. Show what needs review and what actually happened.", created_at:"2026-12-03T10:14:00.000Z" },
    { id:"visual-step-assistant", role:"assistant", content:state === "tools" ? "These are recorded tool states, including work that did not finish." : "Review the saved action and its current recorded state.", ...(state === "tools" ? { toolCalls:calls } : { pendingPlan:plan }), created_at:"2026-12-03T10:15:00.000Z" },
  ]
}
let hydrationReads = 0
useFriday.setState({ threads:[{ id:threadId, title:"Product launch · draft and review", messages:workStepMode ? workStepMessages(workStepState) : messages, pinned:false, updated_at:"2026-12-03T10:13:00.000Z" }], activeThreadId:threadId, orb:"idle", chatHistoryOpen:false, chatWork:undefined,
  hydrateThreadsFromBackend:async () => { hydrationReads++ },
})
useProjects.setState({ projects:[project], items:[], activeId:project.id, ready:true, loadError:null })
useDailyWork.setState({ ready:true, launchReady:true, error:null, selectedSourceIds:[], selectedTaskId:undefined, contextProjectId:project.id })
useSettings.setState(state => ({ saved:{ ...state.saved, appearance:{ ...state.saved.appearance, theme, reducedMotion:false, motion:"system" } } }))
if (motionFollowUpMode) {
  const [{ useMcp }, { useCreativeServices, parseCreativeServices }, { openMotionCloudConfig, openMotionBindingSchema }] = await Promise.all([
    import("../../src/lib/mcp"), import("../../src/lib/creative-services"), import("../../src/lib/open-motion"),
  ])
  const config = openMotionCloudConfig("visual-motion-followup")
  const server: McpServer = { config, hasCredentials:false, status:{ state:"disconnected", sessionId:null, tools:[], error:null, serverVersion:null, resources:[], prompts:[], resourceTemplates:[] } }
  const binding = openMotionBindingSchema.parse({ version:1, engine:"openmotion", id:"41111111-2222-4333-8444-555555555555", projectId:project.id, expectedProjectRoot:project.rootPath,
    serverId:config.id, destination:JSON.stringify(["http", config.url]), externalProjectId:"61111111-2222-4333-8444-555555555555", revision:"a".repeat(64),
    currentVersionId:"retained-video-version", currentVersionNumber:4, title:"Retained launch film", boundAt:"2026-12-03T00:00:00.000Z" })
  useMcp.setState({ servers:[server], ready:true, busy:false, error:null, hydrate:async () => { motionFollowUpCalls.push({ command:"fixture:mcp-hydrate", args:{} }) } })
  useCreativeServices.setState({ ...parseCreativeServices({ version:1, entries:[], links:[{ service:"motion", connection:config, binding }] }), observations:{}, busy:[], error:null, storageError:null, saveError:null })
}
const session: DshSession = { id:sessionId, sdkSessionId:"visual-sdk-session", projectId:project.id, root:project.rootPath || null, profile:"sdk", provider:"visual-provider", model:"exact-visual-model", name:"Product launch review", status:"completed", createdAt:1796292600000, updatedAt:1796292780000, revision:1 }
const runtime: DshStatus = { runtimeId:null, providerId:null, model:null, running:false, initialized:false, profile:null, cwd:null, pendingRequests:0, diagnostics:[], eventCount:0 }
const harnessMessages: DshSessionMessage[] = messages.map((message, index) => ({ sessionId, sequence:index + 1, sdkMessageId:`visual-sdk-message-${index + 1}`, role:message.role === "user" ? "user" : "assistant", text:message.show || message.say || message.content, occurredAt:Date.parse(String(message.created_at)), truncated:false }))
const client = new QueryClient({ defaultOptions:{ queries:{ retry:false, staleTime:Infinity, refetchOnMount:false, refetchOnWindowFocus:false } } })
client.setQueryData(["dsh-status"], runtime)
client.setQueryData(["dsh-sessions"], [session])
client.setQueryData(["dsh-session-events", session.id, session.projectId], [])
client.setQueryData(["dsh-session-messages", session.id, session.projectId], { pages:[harnessMessages], pageParams:[null] })
useHarnessWorkspace.setState({ selectedSessionId:session.id, voiceTarget:null, voiceTurn:null })
artifacts.useChatArtifacts.setState({ artifacts:[], activeId:null, unreadable:false, error:null })
const documentCommand = slashCommands([]).find(command => command.name === "/document")
const codeCommand = slashCommands([]).find(command => command.name === "/code")
if (!documentCommand || !codeCommand) throw new Error("The production document/code commands are missing")
for (const conversation of workStepMode ? [] : [{ kind:"chat" as const, id:threadId }, { kind:"harness" as const, id:session.id, projectId:session.projectId, root:session.root, archived:false }]) {
  artifacts.stageChatCommandArtifact(conversation, documentCommand, "# Launch notes\n\nApproved headline, release checklist, and review notes.")
  artifacts.stageChatCommandArtifact(conversation, codeCommand, "A small launch configuration draft. Keep it editable until review.")
}
let ready = false, activeSurface = params.get("surface") === "harness" ? "harness" : "chat"
const fixture = {
  snapshot:() => ({ ready, surface:activeSurface, hydrationReads, workStepState:workStepMode ? workStepState : null, messageCount:useFriday.getState().threads[0]?.messages.length || 0, artifactCount:artifacts.useChatArtifacts.getState().artifacts.length, artifacts:structuredClone(artifacts.useChatArtifacts.getState().artifacts), nativeUnavailable:!("__TAURI_INTERNALS__" in window || "__TAURI__" in window || "__TAURI_IPC__" in window), motionFollowUpMode, calls:structuredClone(motionFollowUpCalls), unexpectedIpc:[...unexpectedIpc] }),
  working:(value:boolean) => useFriday.setState({ orb:value ? "thinking" : "idle", chatWork:value ? { threadId, label:"Preparing the reviewed launch outline…" } : undefined }),
  append:() => useFriday.getState().pushMessage(threadId, { id:"visual-latest-reply", role:"assistant", content:"The latest draft is ready to review. Your earlier reading position stays where you left it.", created_at:"2026-12-03T10:14:00.000Z" }, false),
  conversation:(value:"first" | "second") => {
    const id = value === "first" ? threadId : "chat-visual-second"
    useFriday.setState(current => ({ activeThreadId:id, threads:current.threads.some(thread => thread.id === id) ? current.threads : [...current.threads, { id, title:"Another conversation", messages:[], pinned:false, updated_at:"2026-12-04T00:00:00.000Z" }] }))
  },
  steps:(state:WorkStepFixtureState) => {
    if (!workStepMode) throw new Error("Work-step inputs are available only in the focused steps fixture")
    workStepState = state
    useFriday.setState(current => ({ orb:"idle", chatWork:undefined, threads:current.threads.map(thread => thread.id === threadId ? { ...thread, messages:workStepMessages(state) } : thread) }))
  },
}
declare global { interface Window { chatVisualFixture:typeof fixture } }
window.chatVisualFixture = fixture
function Fixture() {
  const [surface] = useState(activeSurface)
  useEffect(() => { ready = true; activeSurface = surface; return () => { ready = false } }, [surface])
  return <main className="chat-visual-fixture friday-workspace"><p className="chat-visual-caption">Synthetic {workStepMode ? "recorded review and tool states" : "saved conversations"} · production {surface === "chat" ? "ChatTab" : "HarnessPanel"} · no AI, native runtime or external service</p><div className="chat-visual-frame" data-pane={params.get("pane") === "dock" ? "dock" : "wide"}><div className="chat-visual-content">{surface === "chat" ? <ChatTab /> : <HarnessPanel />}</div></div></main>
}
const root = document.getElementById("root")
if (!root) throw new Error("The visual fixture root is missing")
createRoot(root).render(<QueryClientProvider client={client}><Fixture /></QueryClientProvider>)
