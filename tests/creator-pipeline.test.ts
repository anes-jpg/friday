import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

describe("creator pipeline and captions", () => {
  beforeEach(() => {
    vi.resetModules()
    const values = new Map<string, string>()
    vi.stubGlobal("localStorage", { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) })
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it("parses numbered SRT with CRLF, BOM, Unicode and exact timing", async () => {
    const { parseSrt } = await import("../src/lib/creative/captions")
    expect(parseSrt("\uFEFF1\r\n00:00:00,125 --> 00:00:01,250\r\n<b>Bonjour</b> Lagos\r\n\r\n2\r\n00:00:01,250 --> 00:00:02,000\r\nإطلاق قريب")).toEqual([
      { start: .125, end: 1.25, text: "Bonjour Lagos" }, { start: 1.25, end: 2, text: "إطلاق قريب" },
    ])
  })
  it("retains editable captions near the ten-minute end",async()=>{
    const {newCreative,parseCreative}=await import("../src/lib/creative/schema")
    const {applySrtCaptions}=await import("../src/lib/creative/captions")
    const saved=parseCreative(applySrtCaptions(newCreative("Long captions"),"00:09:58,000 --> 00:10:00,000\nFin · نهاية"))
    expect(saved.video.tracks.overlay[0].elements[0].startTime).toBe(598*120_000)
  })

  it("rejects overlapping, invalid and oversized caption input", async () => {
    const { parseSrt } = await import("../src/lib/creative/captions")
    for (const source of ["", "00:00:00,000 --> 00:00:01,000\n", "00:61:00,000 --> 00:62:00,000\nNo", "00:00:01,000 --> 00:00:00,000\nNo", "00:00:00,000 --> 00:10:00,001\nLong", "00:00:00,000 --> 00:00:02,000\nOne\n\n00:00:01,000 --> 00:00:03,000\nTwo", "x".repeat(64_001)]) expect(() => parseSrt(source)).toThrow()
  })

  it("turns captions into editable and persistent OpenCut clips without changing ordinary titles", async () => {
    const { newCreative, parseCreative } = await import("../src/lib/creative/schema")
    const { applySrtCaptions } = await import("../src/lib/creative/captions")
    const { videoRenderDocument } = await import("../src/lib/opencut/render")
    const { newClip } = await import("../src/lib/opencut/timeline")
    const { mediaTime } = await import("../src/lib/opencut/time")
    const original = newCreative("Clip")
    original.video.tracks.overlay.push({ id: crypto.randomUUID(), name: "Title", type: "text", muted: false, hidden: false, elements: [newClip("text", "Heading", 2, mediaTime({ ticks: 0 }))] })
    const once = applySrtCaptions(original, "00:00:00,000 --> 00:00:01,000\nCaption one")
    const twice = applySrtCaptions(once, "00:00:00,000 --> 00:00:01,500\nRevised caption")
    const saved = parseCreative(JSON.parse(JSON.stringify(twice)))
    expect(saved.video.tracks.overlay).toHaveLength(2)
    expect(saved.video.tracks.overlay[0].elements[0].params.caption).toBe(true)
    expect(saved.video.tracks.overlay[1].elements[0].params.caption).toBeUndefined()
    expect(original.video.tracks.overlay).toHaveLength(1)
    const layers = videoRenderDocument(saved).motion.layers
    expect(layers.at(-1)).toMatchObject({ caption: true, text: "Revised caption", start: 0, end: 1.5 })
  })

  it("preserves existing empty overlay tracks and enforces the total clip bound", async () => {
    const { newCreative } = await import("../src/lib/creative/schema")
    const { applySrtCaptions } = await import("../src/lib/creative/captions")
    const { newClip } = await import("../src/lib/opencut/timeline")
    const { mediaTime, TICKS_PER_SECOND } = await import("../src/lib/opencut/time")
    const document = newCreative("Clip")
    document.video.tracks.overlay.push({ id: crypto.randomUUID(), name: "Empty", type: "text", muted: false, hidden: false, elements: [] })
    expect(applySrtCaptions(document, "00:00:00,000 --> 00:00:01,000\nCaption").video.tracks.overlay).toHaveLength(2)
    document.video.tracks.overlay[0].elements = Array.from({ length: 64 }, (_, i) => newClip("text", "Title", 1, mediaTime({ ticks: i * TICKS_PER_SECOND })))
    expect(() => applySrtCaptions(document, "00:00:00,000 --> 00:00:01,000\nCaption")).toThrow(/room for 0/)
  })

  it("saves scripts and calendar dates in the originating durable project task", async () => {
    const { emptyCreatorDraft, saveCreatorPlan, creatorContent } = await import("../src/lib/creator-pipeline")
    const { useProjects, emptyProjectDraft, projectFromDraft } = await import("../src/lib/projects")
    const first = projectFromDraft({ ...emptyProjectDraft, name: "Creator" }), second = projectFromDraft({ ...emptyProjectDraft, name: "Other" })
    useProjects.getState().saveProject(first); useProjects.getState().saveProject(second)
    const saved = await saveCreatorPlan(first.id, { ...emptyCreatorDraft(), title: "Launch clip", brief: "Announce opening", script: "Welcome to Lagos.", channel: "Website", dueDate: "2026-11-20" })
    expect(saved).toMatchObject({ projectId: first.id, type: "task", dueDate: "2026-11-20", status: "todo" })
    expect(creatorContent(saved).script).toBe("Welcome to Lagos.")
    expect(useProjects.getState().activeId).toBe(second.id)
    vi.resetModules()
    const reloaded = (await import("../src/lib/projects")).useProjects.getState().items.find(item => item.id === saved.id)
    expect(reloaded?.dueDate).toBe("2026-11-20")
    expect(reloaded?.description).toContain("Welcome to Lagos.")
  })

  it("rejects stale saved plans, invalid dates and missing projects", async () => {
    const { emptyCreatorDraft, creatorDate, saveCreatorPlan } = await import("../src/lib/creator-pipeline")
    const { useProjects, emptyProjectDraft, projectFromDraft } = await import("../src/lib/projects")
    const project = projectFromDraft({ ...emptyProjectDraft, name: "Creator" }); useProjects.getState().saveProject(project)
    const draft = { ...emptyCreatorDraft(), title: "Launch clip" }, original = await saveCreatorPlan(project.id, draft)
    useProjects.getState().saveItem({ ...original, title: "Changed elsewhere" })
    await expect(saveCreatorPlan(project.id, draft, original)).rejects.toThrow(/changed elsewhere/)
    expect(() => creatorDate("2026-02-30")).toThrow(/valid publishing date/)
    expect(() => creatorDate("2026-13-01")).toThrow(/valid publishing date/)
    await expect(saveCreatorPlan("deleted", draft)).rejects.toThrow(/removed/)
  })

  it("retains and isolates unfinished creator drafts", async () => {
    const { emptyCreatorDraft, readCreatorRecovery, writeCreatorRecovery, clearCreatorRecovery } = await import("../src/lib/creator-pipeline")
    writeCreatorRecovery("one", { ...emptyCreatorDraft(), title: "Draft", script: "Unfinished story" })
    expect(readCreatorRecovery("one")?.draft.script).toBe("Unfinished story")
    expect(readCreatorRecovery("two")).toBeNull()
    clearCreatorRecovery("one"); expect(readCreatorRecovery("one")).toBeNull()
  })

  it("recognizes the same saved plan after schema parsing reorders its fields", async () => {
    const creator = await import("../src/lib/creator-pipeline")
    const { useProjects, emptyProjectDraft, projectFromDraft } = await import("../src/lib/projects")
    const project = projectFromDraft({ ...emptyProjectDraft, name: "Creator" }); useProjects.getState().saveProject(project)
    const draft = { ...creator.emptyCreatorDraft(), title: "Saved film", dueDate: "2026-11-20" }
    const original = await creator.saveCreatorPlan(project.id, draft)
    creator.writeCreatorRecovery(project.id, { ...draft, script: "Recovered edit" }, original)
    const saved = useProjects.getState().items.find(item => item.id === original.id)!
    expect(creator.readCreatorRecovery(project.id)?.originalFingerprint).toBe(creator.creatorRecordFingerprint(saved))
    await expect(creator.saveCreatorPlan(project.id, { ...draft, script: "Saved again" }, original)).resolves.toMatchObject({ id: original.id })
  })
})
