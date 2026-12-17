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
  it("recovers empty controlled bakery fields and both recipes across mode changes", async () => {
    const s = await setup()
    const { defaultIdentityRecipe } = await import("../src/lib/brand-identity-kit")
    const identityRecipe = defaultIdentityRecipe("MÉTIER & ورشة")
    const bakeryRecipe = { name: "", tagline: "", featuredBread: "", direction: "market-garden" as const }
    const draft = { ...s.emptyBrand(), name: "Owner-confirmed business", brandStudioMode: "bakery" as const, identityRecipe, bakeryRecipe }
    const raw = s.writeBrandRecovery(s.project.id, draft, undefined, null)
    const recovered = s.readBrandRecovery(s.project.id)
    expect(recovered?.draft).toEqual(draft)
    if (!recovered) throw new Error("Expected a recovered bakery draft")
    expect(s.brandStudioMode(recovered.draft)).toBe("bakery")

    const switched = { ...recovered.draft, brandStudioMode: "identity" as const }
    const nextRaw = s.writeBrandRecovery(s.project.id, switched, undefined, raw)
    expect(s.readBrandRecovery(s.project.id)?.draft).toEqual(switched)
    expect(s.readBrandRecovery(s.project.id)?.draft.bakeryRecipe).toEqual(bakeryRecipe)
    expect(s.rawBrandRecovery(s.project.id)).toBe(nextRaw)
    expect(s.projects.useProjects.getState().items).toEqual([])
  })

  it("opens legacy bakery-only recovery without rewriting its bytes and keeps mixed recipes on identity", async () => {
    const s = await setup()
    const { defaultIdentityRecipe } = await import("../src/lib/brand-identity-kit")
    const { defaultBakeryKitInput } = await import("../src/lib/bakery-kit")
    const bakeryRecipe = { ...defaultBakeryKitInput("Four & فرن"), tagline: 'Literal <bread> & "copy"' }
    const base = { ...s.emptyBrand(), name: "Owner-confirmed business", bakeryRecipe }
    for (const draft of [base, { ...base, identityRecipe: defaultIdentityRecipe("Atelier Atlas") }]) {
      const raw = JSON.stringify({ draft })
      localStorage.setItem(`friday-brand-recovery-v1:${s.project.id}`, raw)
      const recovered = s.readBrandRecovery(s.project.id)
      expect(recovered?.draft).toEqual(draft)
      if (!recovered) throw new Error("Expected a recovered legacy draft")
      expect(s.brandStudioMode(recovered.draft)).toBe(recovered.draft.identityRecipe ? "identity" : "bakery")
      expect(s.rawBrandRecovery(s.project.id)).toBe(raw)
    }
  })

  it("recovers an unfinished identity recipe including an empty controlled name", async () => {
    const s = await setup()
    const { defaultIdentityRecipe } = await import("../src/lib/brand-identity-kit")
    const identityRecipe = { ...defaultIdentityRecipe("MÉTIER & ورشة"), name: "", headline: "Literal <shape> & copy", paper: "#EFE8DD" }
    const draft = { ...s.emptyBrand(), name: "Saved owner name", identityRecipe }
    const raw = s.writeBrandRecovery(s.project.id, draft, undefined, null)
    expect(s.readBrandRecovery(s.project.id)?.draft.identityRecipe).toEqual(identityRecipe)
    expect(s.rawBrandRecovery(s.project.id)).toBe(raw)
    expect(s.projects.useProjects.getState().items).toEqual([])
  })

  it("persists the full client design profile through saved records and owned recovery", async () => {
    const s = await setup(), profiles = await import("../src/lib/brand-design-profile")
    const designProfile = profiles.emptyDesignProfile()
    designProfile.strategy.positioning = "Owner-authored positioning for the client brand."
    designProfile.unresolved.push({ topic: "Minimum print size", question: "Which size is legible on the smallest package?" })
    const draft = { ...s.emptyBrand(), name: "Atelier · ورشة", designProfile }
    const raw = s.writeBrandRecovery(s.project.id, draft, undefined, null)
    expect(s.readBrandRecovery(s.project.id)?.draft).toEqual(draft)
    expect(s.rawBrandRecovery(s.project.id)).toBe(raw)
    const saved = await s.saveBrand(s.project.id, draft, undefined, true)
    expect(s.readBrand(saved).designProfile).toEqual(designProfile)
    expect(s.brandContext(s.project.id)?.designProfile?.unresolved[0]).toEqual(designProfile.unresolved[0])
  })

  it("keeps partial hex edits in recovery only and preserves the saved revision", async () => {
    const kit = await setup(), profiles = await import("../src/lib/brand-design-profile")
    const projectId = kit.project.id
    const designProfile = profiles.emptyDesignProfile()
    designProfile.colors.push({ role: "Ink", value: "#14212B", usage: "Texte · نص" })
    const saved = await kit.saveBrand(projectId, { ...kit.emptyBrand(), name: "Atelier", designProfile }, undefined, true)
    const draft = kit.readBrand(saved)
    if (!draft.designProfile) throw new Error("Expected a design profile")
    let raw: string | null = null
    for (const value of ["#14212", "#", "#GG0000", "ff0011"]) {
      draft.designProfile.colors[0].value = value
      raw = kit.writeBrandRecovery(projectId, draft, saved, raw)
      expect(kit.readBrandRecovery(projectId)?.draft).toEqual(draft)
      expect(kit.brandDraftSchema.safeParse(draft).success).toBe(false)
      expect(() => profiles.snapshotDesignProfile({ projectId, brandName: draft.name, brandRevision: 2, draft: true, profile: draft.designProfile! })).toThrow(/#RRGGBB/)
      await expect(kit.saveBrand(projectId, draft, saved, true)).rejects.toThrow(/#RRGGBB/)
      expect(kit.brandRecord(projectId)).toEqual(saved)
    }
    draft.designProfile.colors[0].value = "#1234567"
    expect(() => kit.writeBrandRecovery(projectId, draft, saved, raw)).toThrow()
    expect(kit.rawBrandRecovery(projectId)).toBe(raw)
    draft.designProfile.colors[0].value = ""
    expect(kit.brandDraftSchema.safeParse(draft).success).toBe(true)
    draft.designProfile.colors[0].value = "#AC352E"
    const updated = await kit.saveBrand(projectId, draft, saved)
    expect(kit.readBrand(updated)).toMatchObject({ revision: 2, designProfile: draft.designProfile })
    expect(kit.readBrand(updated).reviewedRevision).toBeUndefined()
  })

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
