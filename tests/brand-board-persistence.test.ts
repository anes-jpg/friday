import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

beforeEach(() => {
  vi.resetModules()
  const values = new Map<string, string>()
  vi.stubGlobal("localStorage", { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) })
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
async function setup() {
  const projects = await import("../src/lib/projects")
  const project = projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "Atelier · ورشة" })
  projects.useProjects.getState().saveProject(project)
  return { ...projects, project, brand: await import("../src/lib/brand-kit"), board: await import("../src/lib/brand-board") }
}

describe("brand board persistence and reviewed client context", () => {
  it("keeps source provenance and record metadata when editing a brand", async () => {
    const { project, brand, useProjects } = await setup()
    const first = await brand.saveBrand(project.id, { ...brand.emptyBrand(), name: "Atelier Atlas", facts: "Confirmed from supplied owner notes" })
    const original = { ...first, status: "done" as const, sourceIds: ["owner-source"], sourceLinks: ["https://example.com/owner-reference"], priority: "high" as const,
      dueDate: "2026-11-20", origin: { threadId: "brand-thread", messageId: "source-message" } }
    useProjects.getState().saveItem(original)
    const saved = await brand.saveBrand(project.id, { ...brand.readBrand(original), tone: "Direct and precise" }, original, true)
    expect(saved).toMatchObject({ status: original.status, sourceIds: original.sourceIds, sourceLinks: original.sourceLinks, priority: original.priority, dueDate: original.dueDate, origin: original.origin })
    expect(brand.readBrand(saved)).toMatchObject({ tone: "Direct and precise", revision: 2, reviewedRevision: 2 })
  })
  it("opens legacy facts and adds a board without dropping reviewed facts or names", async () => {
    const { project, brand, board } = await setup()
    const first = await brand.saveBrand(project.id, { ...brand.emptyBrand(), name: "Atelier Atlas", arabicName: "ورشة الأطلس", contacts: "Owner confirmed +213 contact", facts: "Confirmed hours", palette: "Existing ink #111111" }, undefined, true)
    expect(brand.readBrand(first).board).toBeUndefined()
    const visual = board.newBrandBoard(project.id, "#ed874c")
    const next = await brand.saveBrand(project.id, { ...brand.readBrand(first), board: visual }, first)
    expect(brand.readBrand(next)).toMatchObject({ name: "Atelier Atlas", arabicName: "ورشة الأطلس", facts: "Confirmed hours", contacts: "Owner confirmed +213 contact", board: visual, revision: 2 })
    expect(brand.readBrand(next).reviewedRevision).toBeUndefined()
    expect(brand.brandReviewIssue(project.id)).toMatch(/Review/)
  })
  it("retains the saved board when an old editor attempts to overwrite it", async () => {
    const { project, brand, board, useProjects } = await setup()
    const first = await brand.saveBrand(project.id, { ...brand.emptyBrand(), name: "Atlas", board: board.newBrandBoard(project.id) })
    const next = await brand.saveBrand(project.id, { ...brand.readBrand(first), board: { ...brand.readBrand(first).board!, baseColor: "#ff7700" } }, first, true)
    await expect(brand.saveBrand(project.id, { ...brand.readBrand(first), name: "Stale" }, first)).rejects.toThrow(/changed elsewhere/)
    expect(useProjects.getState().items.find(item => item.id === next.id)).toEqual(next)
    expect(brand.brandContext(project.id)?.board?.baseColor).toBe("#ff7700")
  })
  it("refuses a foreign-project board on save and recovery read", async () => {
    const { project, brand, board } = await setup()
    const foreign = board.newBrandBoard("another-project")
    await expect(brand.saveBrand(project.id, { ...brand.emptyBrand(), name: "Atlas", board: foreign })).rejects.toThrow(/different project/)
    const good = await brand.saveBrand(project.id, { ...brand.emptyBrand(), name: "Atlas" })
    const description = JSON.stringify({ ...brand.readBrand(good), board: foreign })
    expect(() => brand.readBrand({ ...good, description })).toThrow(/another project/)
    expect(description).toContain("another-project")
  })
  it("refuses malformed presentation data without clearing the saved source", async () => {
    const { project, brand, board, useProjects } = await setup()
    const item = await brand.saveBrand(project.id, { ...brand.emptyBrand(), name: "Atlas", board: board.newBrandBoard(project.id) })
    const invalid = { ...brand.readBrand(item), board: { ...brand.readBrand(item).board!, assetNamespace: "brand-atlas" } }
    await expect(brand.saveBrand(project.id, invalid, item)).rejects.toThrow()
    expect(useProjects.getState().items.find(record => record.id === item.id)).toEqual(item)
  })
})
