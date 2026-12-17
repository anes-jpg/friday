import { beforeEach, describe, expect, it, vi } from "vitest"
import { webcrypto } from "node:crypto"
import { defaultWorkContextPolicy, type WorkContextScope } from "../src/lib/work-context-contract"
import { buildLoadedWorkMemorySnapshot, captureBrowserWorkContext, getWorkContextReceipts, prepareLoadedWorkContext, readBrowserWorkContextPolicy, recordWorkContextPacket, saveBrowserWorkContextPolicy, useWorkContextReceipts, type LoadedWorkMemoryData, type WorkContextStorage } from "../src/lib/work-context"

const loaded = vi.hoisted(() => ({ current: null as LoadedWorkMemoryData | null }))
vi.mock("../src/lib/store", () => ({ useFriday: { getState: () => ({ threads: loaded.current?.threads || [], facts: loaded.current?.facts || [], automations: loaded.current?.automations || [] }) } }))
vi.mock("../src/lib/projects", () => ({ useProjects: { getState: () => ({ projects: loaded.current?.projects || [], items: loaded.current?.items || [] }) } }))
vi.mock("../src/lib/daily-work", () => ({ useDailyWork: { getState: () => ({ captures: loaded.current?.captures || [], routines: loaded.current?.routines || [], resumes: loaded.current?.resumes || [] }) } }))
vi.mock("../src/lib/workbench", () => ({ useWorkbench: { getState: () => ({ documents: loaded.current?.documents || [] }) } }))

const personal = { projectId: null, expectedProjectRoot: null }
const folder = { projectId: "launch", expectedProjectRoot: "C:\\Work\\Launch" }
function fixture(): LoadedWorkMemoryData {
  return {
    projects: [{ id: "launch", name: "Launch", directive: "Ship a useful launch", rootPath: folder.expectedProjectRoot, kind: "general", status: "active", tags: [], instructions: "Preserve verified decisions.", responseLanguage: "en", contextLinks: [], providerId: "", expanded: true, created_at: "2026-12-03T12:00:00Z", updated_at: "2026-12-03T12:00:00Z", threadId: "thread" }],
    items: [{ id: "task", projectId: "launch", type: "task", title: "Publish launch notes", description: "Check the release notes.", status: "todo", sourceIds: ["source"] }, { id: "personal", projectId: "", type: "note", title: "Shopping notes", description: "Apples and coffee", status: "todo" }],
    captures: [{ id: "source", projectId: "launch", title: "Launch reference", sourceKind: "idea", text: "Release notes and reviewed launch details.", capturedAt: "2026-12-03T12:00:00Z", inbox: false }],
    routines: [], resumes: [], threads: [{ id: "thread", title: "Launch discussion", message_count: 2, messages: [{ id: "message", role: "assistant", content: "Review the launch notes.", created_at: "2026-12-03T12:00:00Z", projectId: "launch", sourceIds: ["source"] }] }],
    facts: [{ id: "fact", subject: "Launch decision", value: "Keep the reviewed copy.", tier: "semantic", confidence: 1, source_message_id: "message", created_at: "2026-12-03T12:00:00Z", pinned: false }], documents: [], automations: [],
  }
}
function storage(): WorkContextStorage {
  const values = new Map<string, string>()
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value) } }
}
const request = (scope: WorkContextScope = folder, selectedNodeIds: string[] = []) => ({ scope, query: "launch reference", selectedNodeIds, threadId: "thread", harnessSessionId: null })
beforeEach(() => { vi.stubGlobal("crypto", webcrypto); vi.stubGlobal("localStorage", storage()); loaded.current = fixture(); useWorkContextReceipts.setState({ packets: [] }) })

describe("loaded work graph and context", () => {
  it("indexes real metadata relationships and discloses unloaded conversation content", async () => {
    const source = fixture(), before = JSON.stringify(source)
    const graph = await buildLoadedWorkMemorySnapshot(personal, source)
    expect(graph.nodes.map(node => node.id)).toEqual(expect.arrayContaining(["project:launch", "task:task", "capture:source", "conversation:thread", "message:message", "memory:fact"]))
    expect(graph.edges).toEqual(expect.arrayContaining([expect.objectContaining({ source: "task:task", target: "capture:source", kind: "uses_source" }), expect.objectContaining({ source: "memory:fact", target: "message:message", kind: "originated_from" })]))
    expect(graph.warnings.join(" ")).toMatch(/only records currently loaded|not loaded/)
    expect(graph.nodes.find(node => node.id === "memory:fact")?.projectId).toBe("launch")
    expect(JSON.stringify(source)).toBe(before)
  })
  it("scopes the folder graph and rejects a moved root", async () => {
    const graph = await buildLoadedWorkMemorySnapshot(folder, fixture())
    expect(graph.nodes.every(node => node.projectId === "launch")).toBe(true)
    expect(graph.nodes.some(node => node.id === "note:personal")).toBe(false)
    await expect(buildLoadedWorkMemorySnapshot({ ...folder, expectedProjectRoot: "C:\\Other" }, fixture())).rejects.toThrow(/root changed/)
  })
  it("does not invent ownership for a fact whose source message is unloaded", async () => {
    const data = fixture(); data.facts[0].source_message_id = "unloaded-message"
    const graph = await buildLoadedWorkMemorySnapshot(personal, data)
    expect(graph.nodes.find(node => node.id === "memory:fact")).toMatchObject({ available: false, contextEligible: false, projectId: null })
  })
  it("never borrows folder material for personal context, even when explicitly selected", async () => {
    const packet = await prepareLoadedWorkContext(request(personal, ["capture:source"]), defaultWorkContextPolicy(personal), fixture())
    expect(packet.blocked).toBe(true)
    expect(packet.included).toEqual([])
    expect(packet.text).not.toContain("reviewed launch details")
    expect(packet.omitted.find(value => value.nodeId === "capture:source")?.reason).toMatch(/another context scope/)
  })
  it("keeps automatic loading off by default and explains explicit selections", async () => {
    const empty = await prepareLoadedWorkContext(request(), defaultWorkContextPolicy(folder), fixture())
    expect(empty.included).toEqual([])
    const selected = await prepareLoadedWorkContext(request(folder, ["capture:source"]), defaultWorkContextPolicy(folder), fixture())
    expect(selected).toMatchObject({ blocked: false, delivery: "preview", requestId: null })
    expect(selected.included[0]).toMatchObject({ nodeId: "capture:source", protected: true, compacted: false, reason: "Selected for this request." })
  })
  it("uses explainable query matches and honors excluded records", async () => {
    const policy = { ...defaultWorkContextPolicy(folder), automatic: true, excludedNodeIds: ["capture:source"] }
    const packet = await prepareLoadedWorkContext(request(), policy, fixture())
    expect(packet.included.some(value => value.nodeId === "task:task")).toBe(true)
    expect(packet.included.every(value => value.reason.includes("Matches request terms"))).toBe(true)
    expect(packet.omitted.find(value => value.nodeId === "capture:source")?.reason).toMatch(/Excluded/)
  })
  it("blocks protected overflow and preserves custom instructions rather than trimming them", async () => {
    const data = fixture(); data.captures[0].text = "Protected launch source. ".repeat(400)
    const policy = { ...defaultWorkContextPolicy(folder), budgetBytes: 4096, customInstructions: "Always preserve verified decisions." }
    const packet = await prepareLoadedWorkContext(request(folder, ["capture:source"]), policy, data)
    expect(packet.blocked).toBe(true)
    expect(packet.text).toContain(policy.customInstructions)
    expect(packet.omitted.find(value => value.nodeId === "capture:source")?.reason).toMatch(/Protected context/)
  })
  it("labels extractive shortening and never changes original saved sources", async () => {
    const data = fixture(); data.captures[0].text = "launch source detail ".repeat(400)
    const original = data.captures[0].text
    const packet = await prepareLoadedWorkContext(request(), { ...defaultWorkContextPolicy(folder), automatic: true }, data)
    expect(packet.compaction.method).toBe("extractive")
    expect(packet.included.find(value => value.nodeId === "capture:source")?.content).toContain("Extractive excerpt; original source is unchanged")
    expect(data.captures[0].text).toBe(original)
  })
  it("saves rules with revision checks and rejects stale policy writes", () => {
    const db = storage(), policy = defaultWorkContextPolicy(folder)
    const saved = saveBrowserWorkContextPolicy({ ...policy, automatic: true }, 0, db)
    expect(saved.revision).toBe(1)
    expect(readBrowserWorkContextPolicy(folder, db)).toEqual(saved)
    expect(() => saveBrowserWorkContextPolicy(policy, 0, db)).toThrow(/another view/)
    expect(readBrowserWorkContextPolicy(folder, db)).toEqual(saved)
  })
  it("does not overwrite malformed stored rules", () => {
    const values = new Map<string, string>(), db = { getItem: (key: string) => values.get(key) ?? "{bad", setItem: (key: string, value: string) => { values.set(key, value) } }
    expect(() => saveBrowserWorkContextPolicy(defaultWorkContextPolicy(folder), 0, db)).toThrow()
    expect(values.size).toBe(0)
  })
  it("retains only bounded owner-recorded receipts and rejects previews as receipts", async () => {
    const preview = await prepareLoadedWorkContext(request(), defaultWorkContextPolicy(folder), fixture())
    recordWorkContextPacket(preview)
    expect(useWorkContextReceipts.getState().packets).toEqual([])
    for (let i = 0; i < 15; i++) recordWorkContextPacket({ ...preview, requestId: `request-${i}`, delivery: "submitted" })
    expect(useWorkContextReceipts.getState().packets).toHaveLength(12)
    expect(useWorkContextReceipts.getState().packets[0].requestId).toBe("request-14")
  })
  it("captures browser sources, scope and rules before the first asynchronous boundary", async () => {
    const capturedRequest = request(personal, ["note:personal"])
    const result = captureBrowserWorkContext(capturedRequest)
    capturedRequest.scope = folder
    loaded.current!.items.find(item => item.id === "personal")!.description = "Changed after the send began"
    saveBrowserWorkContextPolicy({ ...defaultWorkContextPolicy(personal), excludedNodeIds: ["note:personal"] }, 0, localStorage)
    const packet = await result
    expect(packet).toMatchObject({ scope: personal, delivery: "prepared", policyRevision: 0, requestId: null, blocked: false })
    expect(packet.included.find(item => item.nodeId === "note:personal")?.content).toContain("Apples and coffee")
    expect(packet.text).not.toContain("Changed after the send began")
  })
  it("returns cloned receipt history only for the exact requested scope", async () => {
    const folderPacket = await prepareLoadedWorkContext(request(), defaultWorkContextPolicy(folder), fixture())
    const personalPacket = await prepareLoadedWorkContext(request(personal), defaultWorkContextPolicy(personal), fixture())
    recordWorkContextPacket({ ...folderPacket, delivery: "submitted", requestId: "folder-request" })
    recordWorkContextPacket({ ...personalPacket, delivery: "prepared", requestId: "personal-request" })
    const receipts = await getWorkContextReceipts(folder)
    expect(receipts.map(packet => packet.requestId)).toEqual(["folder-request"])
    receipts[0].text = "Altered local inspection copy"
    expect(useWorkContextReceipts.getState().packets.find(packet => packet.requestId === "folder-request")?.text).not.toBe("Altered local inspection copy")
  })
})
