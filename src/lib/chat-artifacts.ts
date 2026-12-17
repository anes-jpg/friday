import { create } from "zustand"
import { z } from "zod"
import { creativeSchema, newCreative, parseCreative, type CreativeDocument } from "./creative/schema"
import { creativeArchive, downloadBlob } from "./creative/archive"
import { getAsset, putAsset, saveCreative } from "./creative/storage"
import { useCreative } from "./creative/store"
import { resolveCreativeChatDestination, type CreativeChatConversation } from "./creative-chat-contract"
import { saveDurableItem, useProjects } from "./projects"
import type { SlashCommand } from "./slash-commands"
import { openWorkRecord } from "./work-navigation"
import { workspaceActionIssue, workspaceWorkflow } from "./workspace-actions"
import { isDesktop } from "./ipc"

export const CHAT_ARTIFACT_STORAGE_KEY = "friday-chat-artifacts-v1"
export const artifactFormats = ["markdown", "code", "csv", "mermaid", "json", "text"] as const
export type ChatArtifactFormat = typeof artifactFormats[number]
const filenameSchema = z.string().trim().min(1).max(160).refine(value => !/[<>:"/\\|?*\u0000-\u001f]/.test(value) && !/[. ]$/.test(value) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value), "Choose a filename without paths or reserved characters.")
const filePayload = z.object({ kind: z.literal("file"), format: z.enum(artifactFormats), filename: filenameSchema, content: z.string().max(500_000) }).strict()
const studioPayload = z.object({ kind: z.literal("studio"), view: z.enum(["nodes", "web", "scene", "motion", "video"]), document: creativeSchema }).strict()
const toolPayload = z.object({ kind: z.literal("tool"), commandId: z.string().min(1).max(200), commandName: z.string().min(1).max(200), brief: z.string().max(20_000) }).strict()
export const chatArtifactSchema = z.object({
  id: z.string().uuid(), revision: z.number().int().nonnegative(), title: z.string().trim().min(1).max(120),
  conversation: z.object({ kind: z.enum(["chat", "harness"]), id: z.string().min(1).max(200) }).strict(),
  sourceMessageId: z.string().max(300).optional(), projectId: z.string().nullable(), expectedProjectRoot: z.string().nullable(),
  createdAt: z.number().finite(), updatedAt: z.number().finite(),
  payload: z.discriminatedUnion("kind", [filePayload, studioPayload, toolPayload]),
  saved: z.object({ kind: z.enum(["note", "studio"]), id: z.string(), projectId: z.string(), expectedProjectRoot: z.string(), sourceRevision: z.number().int().nonnegative(), savedAt: z.number(), destinationChanged: z.boolean().optional() }).strict().optional(),
}).strict()
export type ChatArtifact = z.infer<typeof chatArtifactSchema>
const sessionSchema = z.object({ version: z.literal(1), artifacts: z.array(chatArtifactSchema).max(24) }).strict()
export function parseChatArtifacts(raw: string | null): ChatArtifact[] {
  if (!raw) return []
  if (new TextEncoder().encode(raw).length > 4_000_000) throw new Error("Temporary chat drafts exceed the 4 MB recovery limit.")
  const parsed = sessionSchema.parse(JSON.parse(raw))
  if (new Set(parsed.artifacts.map(value => value.id)).size !== parsed.artifacts.length) throw new Error("Temporary chat drafts contain duplicate identities.")
  return parsed.artifacts
}
function initial() {
  try { return { artifacts: parseChatArtifacts(typeof localStorage === "undefined" ? null : localStorage.getItem(CHAT_ARTIFACT_STORAGE_KEY)), unreadable: false, error: null as string | null } }
  catch { return { artifacts: [] as ChatArtifact[], unreadable: true, error: "Saved chat drafts could not be read. Their original recovery data has been kept." } }
}
interface ArtifactsStore {
  artifacts: ChatArtifact[]; activeId: string | null; unreadable: boolean; error: string | null
  add: (artifact: ChatArtifact) => void
  update: (id: string, revision: number, patch: Pick<ChatArtifact, "payload" | "title">) => void
  recordSave: (id: string, receipt: NonNullable<ChatArtifact["saved"]>) => void
  open: (id: string) => void; close: (id: string) => void; remove: (id: string) => void; retry: () => void
}
export const useChatArtifacts = create<ArtifactsStore>((set, get) => {
  const commit = (artifacts: ChatArtifact[]) => {
    if (get().unreadable) throw new Error(get().error || "Repair saved chat drafts before replacing them.")
    const raw = JSON.stringify(sessionSchema.parse({ version: 1, artifacts }))
    parseChatArtifacts(raw)
    // Retain the live draft even when device storage is full; export remains available.
    set({ artifacts })
    try { localStorage.setItem(CHAT_ARTIFACT_STORAGE_KEY, raw); set({ error: null }) }
    catch (failure) { const message = "This chat draft is only in memory. Device storage could not save it; export it or retry before closing FRIDAY."; set({ error: message }); throw new Error(message, { cause: failure }) }
  }
  return {
    ...initial(), activeId: null,
    add: artifact => {
      if (get().artifacts.length >= 24) throw new Error("Save or remove a temporary card before creating more than 24. Existing drafts were kept.")
      const parsed = chatArtifactSchema.parse(artifact)
      if (get().artifacts.some(value => value.id === parsed.id)) throw new Error("This temporary card already exists.")
      commit([...get().artifacts, parsed])
    },
    update: (id, revision, patch) => {
      const prior = get().artifacts.find(value => value.id === id)
      if (!prior || prior.revision !== revision) throw new Error("This chat draft changed. Reopen its current card before replacing it.")
      const next = chatArtifactSchema.parse({ ...prior, ...patch, revision: revision + 1, updatedAt: Date.now() })
      if (prior.title === next.title && JSON.stringify(prior.payload) === JSON.stringify(next.payload)) { if (get().error) commit(get().artifacts); return }
      commit(get().artifacts.map(value => value.id === id ? next : value))
    },
    recordSave: (id, saved) => {
      if (!get().artifacts.some(value => value.id === id)) throw new Error("The workspace copy was saved, but its original chat card is no longer available.")
      commit(get().artifacts.map(value => value.id === id ? chatArtifactSchema.parse({ ...value, saved }) : value))
    },
    open: id => {
      if (get().activeId && get().activeId !== id) throw new Error("Close the current temporary editor before opening another card.")
      if (!get().artifacts.some(value => value.id === id)) throw new Error("This temporary card is unavailable.")
      set({ activeId: id })
    },
    close: id => { if (get().activeId === id) set({ activeId: null }) },
    remove: id => { if (get().activeId === id) throw new Error("Close this temporary editor before removing its card."); commit(get().artifacts.filter(value => value.id !== id)) },
    retry: () => commit(get().artifacts),
  }
})
export function artifactsForConversation(artifacts: readonly ChatArtifact[], conversation: Pick<CreativeChatConversation, "kind" | "id">): ChatArtifact[] {
  return artifacts.filter(value => value.conversation.kind === conversation.kind && value.conversation.id === conversation.id).sort((a, b) => a.createdAt - b.createdAt)
}
export function parseChatArtifactSlash(value: string, commands: SlashCommand[]): { command: SlashCommand; brief: string } | null {
  const match = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(value.trim())
  if (!match) return null
  const command = commands.find(candidate => candidate.name.toLowerCase() === `/${match[1].toLowerCase()}`)
  if (!command || !["editor", "work", "service", "artifact"].includes(command.action.kind)) return null
  return { command, brief: match[2] || "" }
}
export function resolveChatArtifactCommandDraft(inputText: string, selectedFromPicker: boolean): { brief: string; nextDraft: string } {
  const isSlashQuery = /^\/[a-z0-9/-]*$/i.test(inputText.trim())
  return { brief: isSlashQuery ? "" : inputText, nextDraft: selectedFromPicker && !isSlashQuery ? inputText : "" }
}
const fileDefaults: Record<ChatArtifactFormat, { filename: string; content: string; title: string }> = {
  markdown: { filename: "document.md", content: "", title: "Document draft" },
  code: { filename: "snippet.txt", content: "", title: "Code draft" },
  csv: { filename: "table.csv", content: "Name,Value\n", title: "Table draft" },
  mermaid: { filename: "diagram.mmd", content: "flowchart TD\n", title: "Diagram source" },
  json: { filename: "data.json", content: "{}\n", title: "JSON draft" },
  text: { filename: "draft.txt", content: "", title: "Text draft" },
}
function stage(conversation: CreativeChatConversation, title: string, payload: ChatArtifact["payload"], sourceMessageId?: string) {
  if (!useProjects.getState().ready || useProjects.getState().loadError) throw new Error("Wait for the workspace folders to load before creating a chat draft.")
  const destination = resolveCreativeChatDestination(conversation, useProjects.getState().projects, null)
  if (destination.issue) throw new Error(destination.issue)
  const timestamp = Date.now()
  useChatArtifacts.getState().add(chatArtifactSchema.parse({ id: crypto.randomUUID(), revision: 0, title: title.slice(0, 120),
    conversation: { kind: conversation.kind, id: conversation.id }, sourceMessageId,
    projectId: destination.project?.id || null, expectedProjectRoot: destination.project?.rootPath ?? null,
    createdAt: timestamp, updatedAt: timestamp, payload }))
}
export function stageChatCommandArtifact(conversation: CreativeChatConversation, command: SlashCommand, brief = ""): void {
  const action = command.action
  const briefLimit = action.kind === "editor" ? 100_000 : action.kind === "work" || action.kind === "service" ? 20_000 : action.kind === "artifact" ? 500_000 : null
  if (briefLimit !== null && brief.length > briefLimit) throw new Error(`This draft is too long for ${command.name} (${briefLimit} characters maximum). Your text was kept; shorten it or split it into smaller drafts.`)
  if (action.kind === "editor") {
    const document = newCreative(brief.trim().split("\n")[0]?.slice(0, 100) || `${command.name.slice(1)} draft`)
    document.web.description = brief
    document.graph.nodes[0].prompt = brief
    stage(conversation, document.name, { kind: "studio", view: action.view, document: parseCreative(document) })
  } else if (action.kind === "artifact") {
    const seed = fileDefaults[action.format]
    stage(conversation, seed.title, { kind: "file", format: action.format, filename: seed.filename, content: brief || seed.content })
  } else if (action.kind === "work" || action.kind === "service") stage(conversation, command.description.slice(0, 120), { kind: "tool", commandId: command.id, commandName: command.name, brief })
  else throw new Error("This command uses its existing navigation or reviewed execution flow.")
}
export function stageChatReplyArtifact(conversation: CreativeChatConversation, text: string, sourceMessageId?: string): void {
  const block = /```([\w+-]*)[^\S\n]*\n([\s\S]*?)```/.exec(text)
  const language = block?.[1].toLowerCase()
  const format: ChatArtifactFormat = language === "json" ? "json" : language === "csv" ? "csv" : language === "mermaid" ? "mermaid" : block ? "code" : "markdown"
  const extensions: Record<string, string> = { javascript: "js", js: "js", typescript: "ts", ts: "ts", tsx: "tsx", jsx: "jsx", python: "py", py: "py", rust: "rs", html: "html", css: "css", sql: "sql", sh: "sh", powershell: "ps1", svg: "svg" }
  const filename = format === "code" && language && extensions[language] ? `reply.${extensions[language]}` : fileDefaults[format].filename
  stage(conversation, "Saved reply draft", { kind: "file", format, filename, content: block?.[2] ?? text }, sourceMessageId)
}
export function artifactText(artifact: ChatArtifact): string {
  return artifact.payload.kind === "file" ? artifact.payload.content : artifact.payload.kind === "tool" ? `${artifact.payload.commandName}\n\n${artifact.payload.brief}` : JSON.stringify(artifact.payload.document, null, 2)
}
export async function exportChatArtifact(id: string): Promise<void> {
  const artifact = useChatArtifacts.getState().artifacts.find(value => value.id === id)
  if (!artifact) throw new Error("This temporary card is unavailable.")
  const captured = structuredClone(artifact)
  if (captured.payload.kind === "studio") downloadBlob(await creativeArchive(captured.payload.document), `${captured.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")}.friday.zip`)
  else {
    const mime = captured.payload.kind === "file" && captured.payload.format === "json" ? "application/json" : captured.payload.kind === "file" && captured.payload.format === "csv" ? "text/csv" : "text/plain"
    downloadBlob(new Blob([artifactText(captured)], { type: `${mime};charset=utf-8` }), captured.payload.kind === "file" ? captured.payload.filename : `${captured.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")}.md`)
  }
}
const saving = new Set<string>()
export function chatArtifactDestination(destination: { projectId: string; expectedProjectRoot: string }) {
  const state = useProjects.getState(), project = state.projects.find(value => value.id === destination.projectId)
  if (!state.ready || state.loadError || !project || project.status === "archived" || (project.rootPath || "") !== destination.expectedProjectRoot) throw new Error("The chosen workspace changed. Select its current folder before saving.")
  return project
}
export function openChatArtifactWorkflow(id: string, destination: { projectId: string; expectedProjectRoot: string }): void {
  const artifact = useChatArtifacts.getState().artifacts.find(value => value.id === id)
  if (artifact?.payload.kind !== "tool") throw new Error("This card is not a workspace workflow.")
  const payload = artifact.payload
  const workflow = workspaceWorkflow(payload.commandId, payload.brief)
  if (!workflow) throw new Error("This workspace command is no longer available.")
  const project = chatArtifactDestination(destination)
  const issue = workspaceActionIssue(workflow.action, { desktop: isDesktop, ready: true, project })
  if (issue) throw new Error(issue)
  openWorkRecord(destination.projectId, workflow.action.view, undefined, workflow.request || undefined)
}
export async function saveChatArtifactToWorkspace(id: string, destination: { projectId: string; expectedProjectRoot: string }): Promise<NonNullable<ChatArtifact["saved"]>> {
  if (saving.has(id)) throw new Error("This chat card is already being saved.")
  const artifact = useChatArtifacts.getState().artifacts.find(value => value.id === id)
  if (!artifact) throw new Error("This temporary card is unavailable.")
  const captured = structuredClone(artifact)
  const checkDestination = () => {
    return chatArtifactDestination(destination)
  }
  checkDestination(); saving.add(id)
  try {
    let receipt: NonNullable<ChatArtifact["saved"]>
    if (captured.payload.kind === "studio") {
      const original = captured.payload.document
      const document = parseCreative({ ...original, id: crypto.randomUUID(), projectId: destination.projectId, workflow: undefined, revision: 0 })
      for (const asset of document.assets) { const bytes = await getAsset(original.id, asset.id, asset.mime); checkDestination(); if (bytes.size !== asset.bytes) throw new Error(`The saved media changed: ${asset.name}. Export or repair the original draft before copying it.`); await putAsset(document.id, asset.id, bytes) }
      checkDestination()
      const saved = await saveCreative(document, null)
      useCreative.setState(state => ({ documents: [saved, ...state.documents.filter(value => value.id !== saved.id)] }))
      receipt = { kind: "studio", id: saved.id, ...destination, sourceRevision: captured.revision, savedAt: Date.now() }
    } else {
      const saved = await saveDurableItem({ id: crypto.randomUUID(), projectId: destination.projectId, type: "note", title: captured.title,
        description: artifactText(captured), status: "todo", ...(captured.conversation.kind === "chat" && captured.sourceMessageId ? { origin: { threadId: captured.conversation.id, messageId: captured.sourceMessageId } } : {}) })
      receipt = { kind: "note", id: saved.id, ...destination, sourceRevision: captured.revision, savedAt: Date.now() }
    }
    // Durable writes cannot be rolled back after acknowledgement. Keep their
    // identity if ownership changed, but never present an ordinary save result.
    let destinationChanged = false
    try { checkDestination() } catch { destinationChanged = true; receipt = { ...receipt, destinationChanged: true } }
    // A receipt describes the captured revision, even if the live card was edited.
    try { useChatArtifacts.getState().recordSave(id, receipt) }
    catch (failure) { throw new Error(`The workspace copy was saved (${receipt.id}), but its chat checkpoint could not be saved. Keep the card open; do not repeat Save to recover it. ${String(failure)}`) }
    if (destinationChanged) throw new Error(`A workspace copy was saved (${receipt.id}), but the destination changed while saving. Inspect that copy before saving again; it belongs to the captured folder, not a newly selected destination.`)
    return receipt
  } finally { saving.delete(id) }
}
