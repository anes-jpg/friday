import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

beforeEach(() => {
  vi.resetModules()
  const storage = new Map<string, string>()
  vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) })
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
async function setup() {
  const projects = await import("../src/lib/projects"), brand = await import("../src/lib/brand-kit"), recovery = await import("../src/lib/brand-recovery")
  const project = projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "Atelier · ورشة" })
  projects.useProjects.getState().saveProject(project)
  return { ...brand, ...recovery, project, projects }
}

describe("brand draft recovery ownership", () => {
  it("opens existing recovery without rewriting its bytes or losing literal names", async () => {
    const s = await setup(), draft = { ...s.emptyBrand(), name: "Atelier · ورشة", facts: "Literal <script> text" }
    const raw = JSON.stringify({ draft })
    localStorage.setItem(`friday-brand-recovery-v1:${s.project.id}`, raw)
    expect(s.readBrandRecovery(s.project.id)).toMatchObject({ draft, raw })
    expect(s.rawBrandRecovery(s.project.id)).toBe(raw)
  })

  it("writes project-bound recovery with the captured saved record fingerprint", async () => {
    const s = await setup(), saved = await s.saveBrand(s.project.id, { ...s.emptyBrand(), name: "Saved brand" })
    const draft = { ...s.readBrand(saved), facts: "Unsaved owner-confirmed facts" }
    const raw = s.writeBrandRecovery(s.project.id, draft, saved, null)
    const fingerprint = (await import("../src/lib/workspace-record")).recordFingerprint(saved)
    expect(s.readBrandRecovery(s.project.id)).toMatchObject({ version: 1, projectId: s.project.id, draft, fingerprint, raw })
    expect(s.projects.useProjects.getState().items[0]).toEqual(saved)
  })

  it("rejects stale writes, saves and removals while keeping a newer editor's bytes", async () => {
    const s = await setup(), first = s.writeBrandRecovery(s.project.id, { ...s.emptyBrand(), name: "First" }, undefined, null)
    const second = s.writeBrandRecovery(s.project.id, { ...s.emptyBrand(), name: "Second editor" }, undefined, first)
    expect(() => s.writeBrandRecovery(s.project.id, { ...s.emptyBrand(), name: "Stale editor" }, undefined, first)).toThrow(/Another editor/)
    expect(() => s.assertBrandRecoveryCurrent(s.project.id, first)).toThrow(/Another editor/)
    expect(() => s.clearBrandRecovery(s.project.id, first)).toThrow(/Another editor/)
    expect(s.rawBrandRecovery(s.project.id)).toBe(second)
    expect(s.readBrandRecovery(s.project.id)?.draft.name).toBe("Second editor")
  })

  it("treats a new recovery appearing after the editor opens as a conflict", async () => {
    const s = await setup(), newer = s.writeBrandRecovery(s.project.id, { ...s.emptyBrand(), name: "Newer" }, undefined, null)
    expect(() => s.writeBrandRecovery(s.project.id, s.emptyBrand(), undefined, null)).toThrow(/Another editor/)
    expect(() => s.clearBrandRecovery(s.project.id, null)).toThrow(/Another editor/)
    expect(s.rawBrandRecovery(s.project.id)).toBe(newer)
  })

  it("clears only the acknowledged recovery and keeps the other project's draft", async () => {
    const s = await setup(), first = s.writeBrandRecovery(s.project.id, { ...s.emptyBrand(), name: "One" }, undefined, null)
    const other = s.writeBrandRecovery("other-project", { ...s.emptyBrand(), name: "Two" }, undefined, null)
    s.clearBrandRecovery(s.project.id, first)
    expect(s.rawBrandRecovery(s.project.id)).toBeNull()
    expect(s.rawBrandRecovery("other-project")).toBe(other)
  })

  it("refuses cross-project saved records and boards before writing recovery", async () => {
    const s = await setup(), saved = await s.saveBrand(s.project.id, { ...s.emptyBrand(), name: "Saved" })
    const board = (await import("../src/lib/brand-board")).newBrandBoard("foreign-project")
    expect(() => s.writeBrandRecovery("other-project", s.readBrand(saved), saved, null)).toThrow(/another workspace/)
    expect(() => s.writeBrandRecovery(s.project.id, { ...s.emptyBrand(), board }, undefined, null)).toThrow(/another project/)
    expect(s.rawBrandRecovery(s.project.id)).toBeNull()
  })

  it("retains foreign, malformed and empty recovery bytes for export", async () => {
    const s = await setup(), key = `friday-brand-recovery-v1:${s.project.id}`
    const foreign = s.writeBrandRecovery("other-project", { ...s.emptyBrand(), name: "Other" }, undefined, null)
    for (const raw of [foreign, "{broken JSON", "", JSON.stringify({ draft: { name: "Incomplete" } })]) {
      localStorage.setItem(key, raw)
      expect(() => s.readBrandRecovery(s.project.id)).toThrow()
      expect(s.rawBrandRecovery(s.project.id)).toBe(raw)
    }
  })

  it("keeps the last durable copy when storage rejects a new draft", async () => {
    const s = await setup(), first = s.writeBrandRecovery(s.project.id, { ...s.emptyBrand(), name: "Durable" }, undefined, null)
    vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("Storage full") })
    expect(() => s.writeBrandRecovery(s.project.id, { ...s.emptyBrand(), name: "Still in editor" }, undefined, first)).toThrow(/Storage full/)
    expect(s.rawBrandRecovery(s.project.id)).toBe(first)
  })
})
