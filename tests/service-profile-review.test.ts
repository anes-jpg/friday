import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

beforeEach(() => {
  vi.resetModules()
  const values = new Map<string, string>()
  vi.stubGlobal("localStorage", { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) })
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

async function setup(reviewed = true) {
  const projects = await import("../src/lib/projects"), services = await import("../src/lib/service-workspace"), brands = await import("../src/lib/brand-kit"), profiles = await import("../src/lib/brand-design-profile")
  const project = projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "Atelier Atlas", rootPath: "C:\\Clients\\Atlas" })
  projects.useProjects.getState().saveProject(project)
  const profile = profiles.emptyDesignProfile()
  profile.voice.writing = "Use short, direct sentences. العربية · Français."
  profile.strategy.audience = "Local repair customers"
  profile.colors = [{ role: "Text", value: "#14212B", usage: "Body copy" }, { role: "Accent", value: "", usage: "Pending a contrast review" }]
  profile.typography = [{ role: "Body", family: "Noto Sans", weight: "400", usage: "Readable text" }, { role: "Arabic", family: "", weight: "", usage: "Needs font selection" }]
  const brand = await brands.saveBrand(project.id, { ...brands.emptyBrand(), name: "Atlas", designProfile: profile }, undefined, reviewed)
  const draft = services.emptyService("copy")
  draft.deliverables[0].text = "Repair your daily essentials. أصلح احتياجاتك اليومية."
  const item = await services.saveService(project.id, draft)
  return { projects, services, brands, profiles, project, profile, brand, item }
}
function input(targetId: string) {
  return { requirementId: "voice.writing", target: { kind: "deliverable" as const, id: targetId }, outcome: "meets-rule" as const, observation: "Both language versions use short, direct sentences.", evidence: "Read the complete saved Arabic copy aloud; compared each sentence with the saved writing rule.", reviewer: "Mina" }
}

describe("manual profile conformance evidence", () => {
  it("exposes exact mapped policies and all color/type rows without silently dropping incomplete roles", async () => {
    const { project, profile } = await setup(), readiness = await import("../src/lib/service-readiness"), { serviceIds } = await import("../src/lib/service-catalog")
    for (const workflow of serviceIds) {
      const report = readiness.serviceProfileReadinessForProject(project.id, workflow), rules = readiness.serviceProfileRulesForProject(project.id, workflow)
      expect(rules.map(({ id, label, status }) => ({ id, label, status }))).toEqual(report.requirements)
    }
    const rules = readiness.serviceProfileRulesForProject(project.id, "website")
    expect(rules.find(rule => rule.id === "voice.writing")?.value).toBe(profile.voice.writing)
    expect(JSON.parse(rules.find(rule => rule.id === "colors.complete-role")!.value)).toEqual(profile.colors)
    expect(JSON.parse(rules.find(rule => rule.id === "typography.complete-role")!.value)).toEqual(profile.typography)
    expect(readiness.serviceProfileRulesForProject("missing", "copy").every(rule => rule.status === "open")).toBe(true)
  })

  it("keeps old service drafts and acceptance fingerprints free of a new default property", async () => {
    const { project, services, item } = await setup(), delivery = await import("../src/lib/service-delivery")
    const draft = services.readService(item)
    expect(draft).not.toHaveProperty("profileReviews")
    const before = await delivery.deliverySignature(project, draft)
    expect(await delivery.deliverySignature(project, services.serviceSchema.parse(draft))).toBe(before)
  })

  it("captures the exact saved rule, reviewer and target without advancing content revision or inferring acceptance", async () => {
    const { project, services, brand, brands, item, profile } = await setup(), reviews = await import("../src/lib/service-profile-review")
    const original = services.readService(item), draft = services.recordServiceProfileReview(project, item, input(original.deliverables[0].id))
    expect(draft.profileReviews).toHaveLength(1)
    expect(draft.profileReviews?.[0]).toMatchObject({ projectId: project.id, rootPath: project.rootPath, brandRecordId: brand.id, brandRevision: brands.readBrand(brand).revision, contentRevision: original.contentRevision, requirement: { id: "voice.writing", label: "Voice · Writing style", value: profile.voice.writing }, target: { kind: "deliverable", id: original.deliverables[0].id, name: original.deliverables[0].name }, outcome: "meets-rule", reviewer: "Mina" })
    expect(draft.acceptance).toBeUndefined()
    expect(services.serviceMaterial(draft)).toBe(services.serviceMaterial(original))
    const saved = await services.saveService(project.id, draft, item)
    expect(services.readService(saved).contentRevision).toBe(original.contentRevision)
    expect(reviews.assessServiceProfileReviews(project, services.readService(saved))).toMatchObject([{ current: true, staleReasons: [] }])
  })

  it("requires saved profile values and current internal review for conclusive outcomes", async () => {
    const { project, services, brands, item, brand } = await setup(false), target = services.readService(item).deliverables[0].id
    expect(() => services.recordServiceProfileReview(project, item, input(target))).toThrow(/internal.*review/i)
    const unreviewed = services.recordServiceProfileReview(project, item, { ...input(target), outcome: "not-reviewed", reviewer: "", observation: "", evidence: "" })
    expect(unreviewed.profileReviews?.[0].outcome).toBe("not-reviewed")
    await brands.saveBrand(project.id, { ...brands.readBrand(brand), designProfile: undefined }, brand, true)
    expect(() => services.recordServiceProfileReview(project, item, input(target))).toThrow(/saved design profile/i)
  })

  it("refuses missing observations, unknown or blank rules, empty deliverables and unsupported targets", async () => {
    const { project, services, item } = await setup(), draft = services.readService(item), valid = input(draft.deliverables[0].id)
    for (const field of ["reviewer", "observation", "evidence"] as const) expect(() => services.recordServiceProfileReview(project, item, { ...valid, [field]: "  " })).toThrow()
    for (const requirementId of ["made-up.rule", "voice.terminology"]) expect(() => services.recordServiceProfileReview(project, item, { ...valid, requirementId })).toThrow(/recorded.*rule|rule.*recorded/i)
    expect(() => services.recordServiceProfileReview(project, item, { ...valid, target: { kind: "deliverable", id: draft.deliverables[1].id } })).toThrow(/nonempty|non-empty|saved.*deliverable/i)
    expect(() => services.recordServiceProfileReview(project, item, { ...valid, target: { kind: "file", id: crypto.randomUUID() } })).toThrow(/attachment|target/i)
    expect(() => services.recordServiceProfileReview(project, item, { ...valid, observation: "x".repeat(4001) })).toThrow()
  })

  it("refuses foreign projects, stale editors, changed roots and an unreadable workspace", async () => {
    const { projects, project, services, item } = await setup(), valid = input(services.readService(item).deliverables[0].id)
    const foreign = projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "Other client" })
    projects.useProjects.getState().saveProject(foreign)
    expect(() => services.recordServiceProfileReview(foreign, item, valid)).toThrow(/workspace|engagement|project/i)
    expect(() => services.recordServiceProfileReview({ ...project, rootPath: "C:\\Other" }, item, valid)).toThrow(/workspace|root|project/i)
    const latest = await services.saveService(project.id, { ...services.readService(item), brief: "New brief" }, item)
    expect(() => services.recordServiceProfileReview(project, item, valid)).toThrow(/changed|saved/i)
    projects.useProjects.setState({ loadError: "Storage unavailable" })
    expect(() => services.recordServiceProfileReview(project, latest, valid)).toThrow(/Storage unavailable|workspace/i)
  })

  it("keeps historical profile evidence stale when the reviewed profile changes without changing service content", async () => {
    const { project, services, brands, brand, item } = await setup(), reviews = await import("../src/lib/service-profile-review")
    const recorded = services.recordServiceProfileReview(project, item, input(services.readService(item).deliverables[0].id)), saved = await services.saveService(project.id, recorded, item), draft = services.readService(saved)
    const originalReview = structuredClone(draft.profileReviews![0]), currentBrand = brands.readBrand(brand)
    await brands.saveBrand(project.id, { ...currentBrand, designProfile: { ...currentBrand.designProfile!, voice: { ...currentBrand.designProfile!.voice, writing: "Use a more formal voice." } } }, brand, true)
    const assessed = reviews.assessServiceProfileReviews(project, draft)[0]
    expect(assessed.current).toBe(false)
    expect(assessed.staleReasons.join(" " )).toMatch(/brand revision|profile rule/i)
    expect(draft.profileReviews![0]).toEqual(originalReview)
    expect(services.readService(saved).contentRevision).toBe(1)
  })

  it("preserves saved history when later saves try to delete, replace or reorder it", async () => {
    const { projects, project, services, item } = await setup()
    const first = await services.saveService(project.id, services.recordServiceProfileReview(project, item, input(services.readService(item).deliverables[0].id)), item)
    const saved = await services.saveService(project.id, services.recordServiceProfileReview(project, first, { ...input(services.readService(first).deliverables[0].id), outcome: "needs-change", observation: "The closing sentence needs a shorter revision." }), first)
    const draft = services.readService(saved), history = structuredClone(draft.profileReviews!)
    for (const profileReviews of [undefined, [], history.slice(1), [{ ...history[0], observation: "Rewritten observation" }, history[1]], [...history].reverse()]) {
      await expect(services.saveService(project.id, { ...draft, profileReviews }, saved)).rejects.toThrow(/saved.*history|history.*saved/i)
      expect(services.readService(projects.useProjects.getState().items.find(value => value.id === saved.id)!)).toEqual(draft)
    }
  })

  it("allows later progress and content edits to retain stale evidence unchanged", async () => {
    const { project, services, brands, brand, item } = await setup(), reviews = await import("../src/lib/service-profile-review")
    const saved = await services.saveService(project.id, services.recordServiceProfileReview(project, item, input(services.readService(item).deliverables[0].id)), item)
    const draft = services.readService(saved), history = structuredClone(draft.profileReviews!), currentBrand = brands.readBrand(brand)
    await brands.saveBrand(project.id, { ...currentBrand, tone: "A newly saved tone" }, brand, true)
    const progress = await services.saveService(project.id, { ...draft, steps: draft.steps.map(() => true) }, saved), progressDraft = services.readService(progress)
    expect(progressDraft.contentRevision).toBe(draft.contentRevision)
    expect(progressDraft.profileReviews).toEqual(history)
    expect(reviews.assessServiceProfileReviews(project, progressDraft)[0].current).toBe(false)
    const edited = await services.saveService(project.id, { ...progressDraft, brief: "A changed brief for the next revision" }, progress), editedDraft = services.readService(edited)
    expect(editedDraft.contentRevision).toBe(draft.contentRevision + 1)
    expect(editedDraft.profileReviews).toEqual(history)
    expect(reviews.assessServiceProfileReviews(project, editedDraft)[0].staleReasons).toContain("The deliverable content revision changed.")
  })

  it("marks conclusive evidence stale if the current internal review is withdrawn", async () => {
    const { projects, project, services, brands, brand, item } = await setup(), reviews = await import("../src/lib/service-profile-review")
    const saved = await services.saveService(project.id, services.recordServiceProfileReview(project, item, input(services.readService(item).deliverables[0].id)), item)
    const draft = services.readService(saved), currentBrand = brands.readBrand(brand)
    projects.useProjects.setState(state => ({ items: state.items.map(value => value.id === brand.id ? { ...value, description: JSON.stringify({ ...currentBrand, reviewedRevision: undefined, reviewedAt: undefined }) } : value) }))
    expect(reviews.assessServiceProfileReviews(project, draft)[0]).toMatchObject({ current: false, staleReasons: ["Internal brand review is needed."] })
    expect(() => services.recordServiceProfileReview(project, saved, input(draft.deliverables[0].id))).toThrow(/internal.*review/i)
  })

  it("detects changed rule data even if a corrupted import kept its brand revision", async () => {
    const { projects, project, services, brands, brand, item } = await setup(), reviews = await import("../src/lib/service-profile-review")
    const draft = services.recordServiceProfileReview(project, item, input(services.readService(item).deliverables[0].id)), currentBrand = brands.readBrand(brand)
    const changed = { ...brand, description: JSON.stringify({ ...currentBrand, designProfile: { ...currentBrand.designProfile!, voice: { ...currentBrand.designProfile!.voice, writing: "Changed without a new revision" } } }) }
    projects.useProjects.setState(state => ({ items: state.items.map(value => value.id === brand.id ? changed : value) }))
    expect(reviews.assessServiceProfileReviews(project, draft)[0]).toMatchObject({ current: false, staleReasons: expect.arrayContaining(["The saved profile rule changed."]) })
  })

  it("detects changed content, deleted targets, replaced brands and changed project roots", async () => {
    const { projects, project, services, brands, brand, item } = await setup(), reviews = await import("../src/lib/service-profile-review")
    const draft = services.recordServiceProfileReview(project, item, input(services.readService(item).deliverables[0].id))
    expect(reviews.assessServiceProfileReviews(project, { ...draft, contentRevision: draft.contentRevision + 1 })[0].current).toBe(false)
    expect(reviews.assessServiceProfileReviews(project, { ...draft, deliverables: draft.deliverables.slice(1) })[0].staleReasons.join(" " )).toMatch(/target/i)
    projects.useProjects.setState(state => ({ items: state.items.map(value => value.id === brand.id ? { ...brand, id: "replacement-brand" } : value) }))
    expect(reviews.assessServiceProfileReviews(project, draft)[0].staleReasons.join(" " )).toMatch(/brand record/i)
    projects.useProjects.setState(state => ({ projects: state.projects.map(value => value.id === project.id ? { ...value, rootPath: "C:\\Moved" } : value) }))
    expect(reviews.assessServiceProfileReviews(project, draft)[0].staleReasons.join(" " )).toMatch(/root|workspace/i)
    expect(brands.readBrand(brand).designProfile).toBeDefined()
  })

  it("captures existing attachment metadata and detects its removal", async () => {
    const { project, services, item } = await setup(), reviews = await import("../src/lib/service-profile-review")
    const file = { id: crypto.randomUUID(), name: "آراء العميل.txt", path: "آراء العميل.txt", mime: "text/plain", bytes: 12, sha256: "a".repeat(64), addedAt: new Date().toISOString() }
    const saved = await services.saveService(project.id, { ...services.readService(item), files: [file] }, item)
    const draft = services.recordServiceProfileReview(project, saved, { ...input(file.id), target: { kind: "file", id: file.id } })
    expect(draft.profileReviews?.[0].target).toEqual({ kind: "file", id: file.id, name: file.name })
    expect(reviews.assessServiceProfileReviews(project, draft)[0].current).toBe(true)
    expect(reviews.assessServiceProfileReviews(project, { ...draft, files: [] })[0].current).toBe(false)
  })

  it("bounds history and rejects duplicate review identifiers", async () => {
    const { project, services, item } = await setup()
    const draft = services.recordServiceProfileReview(project, item, input(services.readService(item).deliverables[0].id)), review = draft.profileReviews![0]
    const full = { ...draft, profileReviews: Array.from({ length: 60 }, () => ({ ...review, id: crypto.randomUUID() })) }
    const saved = await services.saveService(project.id, full, item)
    expect(() => services.recordServiceProfileReview(project, saved, input(draft.deliverables[0].id))).toThrow(/full|60/i)
    expect(() => services.serviceSchema.parse({ ...draft, profileReviews: [review, review] })).toThrow(/unique/i)
    expect(() => services.serviceSchema.parse({ ...draft, profileReviews: [...full.profileReviews, { ...review, id: crypto.randomUUID() }] })).toThrow()
  })

  it("rejects a new review if the profile changes while waiting in the shared save queue", async () => {
    const { projects, project, services, brands, brand, item } = await setup(), native = await import("../src/lib/workspace-native")
    const draft = services.recordServiceProfileReview(project, item, input(services.readService(item).deliverables[0].id)), currentBrand = brands.readBrand(brand)
    let release!: () => void
    const gate = native.durableWorkspaceWrite(() => new Promise<void>(resolve => { release = resolve }))
    while (!release) await new Promise(resolve => setTimeout(resolve, 0))
    const pending = services.saveService(project.id, draft, item)
    projects.useProjects.setState(state => ({ items: state.items.map(value => value.id === brand.id ? { ...value, description: JSON.stringify({ ...currentBrand, revision: currentBrand.revision + 1 }) } : value) }))
    release(); await gate
    await expect(pending).rejects.toThrow(/profile|brand|review/i)
    expect(services.readService(projects.useProjects.getState().items.find(value => value.id === item.id)!)).not.toHaveProperty("profileReviews")
  })

  it("rejects a new review if the project root changes while waiting in the shared save queue", async () => {
    const { projects, project, services, item } = await setup(), native = await import("../src/lib/workspace-native")
    const draft = services.recordServiceProfileReview(project, item, input(services.readService(item).deliverables[0].id))
    let release!: () => void
    const gate = native.durableWorkspaceWrite(() => new Promise<void>(resolve => { release = resolve }))
    while (!release) await new Promise(resolve => setTimeout(resolve, 0))
    const pending = services.saveService(project.id, draft, item)
    projects.useProjects.setState(state => ({ projects: state.projects.map(value => value.id === project.id ? { ...value, rootPath: "C:\\Moved" } : value) }))
    release(); await gate
    await expect(pending).rejects.toThrow(/review.*context|root/i)
    expect(services.readService(projects.useProjects.getState().items.find(value => value.id === item.id)!)).not.toHaveProperty("profileReviews")
  })

  it("includes explicit manual review currentness in the captured service request", async () => {
    const { project, services, item } = await setup(), daily = await import("../src/lib/daily-work")
    const draft = services.recordServiceProfileReview(project, item, input(services.readService(item).deliverables[0].id)), saved = await services.saveService(project.id, draft, item)
    const prepared = await services.prepareServiceRequest(project, saved), snapshot = JSON.parse(daily.useDailyWork.getState().captures.find(value => value.id === prepared.sourceId)!.text)
    expect(snapshot.profileReviews).toMatchObject([{ current: true, outcome: "meets-rule", reviewer: "Mina", staleReasons: [] }])
    expect(prepared.request).toMatch(/manual.*evidence/i)
    expect(prepared.request).toMatch(/client approval/i)
  })
})
