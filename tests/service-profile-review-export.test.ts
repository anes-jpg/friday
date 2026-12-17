import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { strFromU8, unzipSync } from "fflate"

const assets = vi.hoisted(() => new Map<string, Blob>())
vi.mock("../src/lib/creative/storage", () => ({
  putAsset: async (owner: string, id: string, blob: Blob) => { assets.set(`${owner}:${id}`, blob) },
  getAsset: async (owner: string, id: string) => {
    const blob = assets.get(`${owner}:${id}`)
    if (!blob) throw new Error("Missing asset")
    return blob
  },
}))
beforeEach(() => {
  vi.resetModules()
  assets.clear()
  const values = new Map<string, string>()
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  })
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

async function setup() {
  const projects = await import("../src/lib/projects")
  const project = projects.projectFromDraft({ ...projects.emptyProjectDraft, name: "Atelier Atlas", rootPath: "C:/review-fixture", responseLanguage: "ar / fr" })
  projects.useProjects.getState().saveProject(project)
  const service = await import("../src/lib/service-workspace")
  const delivery = await import("../src/lib/service-delivery")
  return { ...projects, project, service, delivery }
}
async function unpack(blob: Blob) {
  return unzipSync(new Uint8Array(await blob.arrayBuffer()))
}
async function reviewedCopy() {
  const context = await setup()
  const brands = await import("../src/lib/brand-kit")
  const profiles = await import("../src/lib/brand-design-profile")
  const profile = profiles.emptyDesignProfile()
  profile.voice.writing = "Use direct French and Arabic sentences without exaggerated claims."
  const brand = await brands.saveBrand(context.project.id, { ...brands.emptyBrand(), name: "Atlas · أطلس", designProfile: profile }, undefined, true)
  const draft = context.service.emptyService("copy")
  draft.deliverables[0].text = "Réparations locales · إصلاحات محلية"
  const item = await context.service.saveService(context.project.id, draft)
  return { ...context, brands, brand, profile, item }
}

describe("manual profile reviews in delivery handoffs", () => {
  it("exports empty manual review evidence for legacy engagements without inventing a pass", async () => {
    const { project, service, delivery } = await setup()
    const item = await service.saveService(project.id, service.emptyService("copy"))
    const files = await unpack(await delivery.createDeliveryPack(project, item))
    expect(files["profile-reviews.json"]).toBeDefined()
    expect(JSON.parse(strFromU8(files["profile-reviews.json"]))).toEqual([])
    expect(JSON.parse(strFromU8(files["brief.json"]))).toHaveProperty("profileReviews", [])
    expect(JSON.parse(strFromU8(files["manifest.json"]))).toMatchObject({
      acceptance: null,
      profileReviews: { file: "profile-reviews.json", method: "manual", counts: { total: 0, current: 0, stale: 0, meetsRule: 0, needsChange: 0, notReviewed: 0 } },
    })
    expect(strFromU8(files["README.md"])).toContain("Manual profile review")
    expect(strFromU8(files["README.md"])).toContain("Not reviewed is not a passing result")
  })

  it("exports the same captured rule, target and manual evidence in the review file and brief", async () => {
    const { project, service, delivery, brand, item, profile } = await reviewedCopy()
    const initial = service.readService(item)
    const reviewed = service.recordServiceProfileReview(project, item, {
      requirementId: "voice.writing", target: { kind: "deliverable", id: initial.deliverables[0].id }, outcome: "meets-rule",
      reviewer: "Samira · سميرة", observation: "Checked both languages; each uses a direct sentence.", evidence: "Editorial review, COPY-42, paragraph 1.",
    })
    const saved = await service.saveService(project.id, reviewed, item)
    const files = await unpack(await delivery.createDeliveryPack(project, saved))
    const reviews = JSON.parse(strFromU8(files["profile-reviews.json"]))
    expect(reviews).toHaveLength(1)
    expect(reviews[0]).toMatchObject({
      brandRecordId: brand.id, brandRevision: 1, contentRevision: initial.contentRevision, current: true, staleReasons: [],
      requirement: { id: "voice.writing", value: profile.voice.writing },
      target: { kind: "deliverable", id: initial.deliverables[0].id, name: initial.deliverables[0].name },
      outcome: "meets-rule", reviewer: "Samira · سميرة", observation: "Checked both languages; each uses a direct sentence.", evidence: "Editorial review, COPY-42, paragraph 1.",
    })
    expect(JSON.parse(strFromU8(files["brief.json"]))).toHaveProperty("profileReviews", reviews)
    expect(JSON.parse(strFromU8(files["manifest.json"]))).toMatchObject({
      acceptance: null, profileReviews: { method: "manual", counts: { total: 1, current: 1, stale: 0, meetsRule: 1, needsChange: 0, notReviewed: 0 } },
    })
    expect(strFromU8(files["README.md"])).toContain("do not establish client approval")
  })

  it("keeps not-reviewed and needs-change observations distinct from conformance", async () => {
    const { project, service, delivery, item } = await reviewedCopy()
    const input = { requirementId: "voice.writing", target: { kind: "deliverable" as const, id: service.readService(item).deliverables[0].id }, reviewer: "Mina", observation: "Arabic sentence needs editorial revision.", evidence: "COPY-43, paragraph 1" }
    const first = await service.saveService(project.id, service.recordServiceProfileReview(project, item, { ...input, outcome: "not-reviewed" }), item)
    const second = await service.saveService(project.id, service.recordServiceProfileReview(project, first, { ...input, outcome: "needs-change" }), first)
    const files = await unpack(await delivery.createDeliveryPack(project, second))
    expect(JSON.parse(strFromU8(files["profile-reviews.json"]))).toMatchObject([{ outcome: "not-reviewed", current: true }, { outcome: "needs-change", current: true }])
    expect(JSON.parse(strFromU8(files["manifest.json"]))).toMatchObject({ profileReviews: { counts: { total: 2, current: 2, stale: 0, meetsRule: 0, needsChange: 1, notReviewed: 1 } } })
  })

  it("retains historical observations and excludes them from current outcome counts after a profile-only edit", async () => {
    const { project, service, delivery, brands, brand, profile, item } = await reviewedCopy()
    const reviewed = service.recordServiceProfileReview(project, item, {
      requirementId: "voice.writing", target: { kind: "deliverable", id: service.readService(item).deliverables[0].id }, outcome: "meets-rule",
      reviewer: "Mina", observation: "Both language versions checked.", evidence: "COPY-44",
    })
    const saved = await service.saveService(project.id, reviewed, item)
    const initialRevision = service.readService(saved).contentRevision
    await brands.saveBrand(project.id, { ...brands.readBrand(brand), designProfile: { ...profile, voice: { ...profile.voice, writing: "Write shorter sentences." } } }, brand, true)
    const files = await unpack(await delivery.createDeliveryPack(project, saved))
    const reviews = JSON.parse(strFromU8(files["profile-reviews.json"]))
    expect(service.readService(saved).contentRevision).toBe(initialRevision)
    expect(reviews[0]).toMatchObject({ current: false, requirement: { value: profile.voice.writing }, outcome: "meets-rule" })
    expect(reviews[0].staleReasons.length).toBeGreaterThan(0)
    expect(JSON.parse(strFromU8(files["manifest.json"]))).toMatchObject({ profileReviews: { counts: { total: 1, current: 0, stale: 1, meetsRule: 0, needsChange: 0, notReviewed: 0 } } })
    expect(strFromU8(files["README.md"])).toContain("0 current and 1 out of date")
  })

  it("makes received client acceptance stale after adding review evidence without advancing content revision", async () => {
    const { project, service, delivery, item } = await reviewedCopy()
    const accepted = await service.saveService(project.id, await delivery.recordClientAcceptance(project, item, "Owner", "Received approval email AP-45"), item)
    expect(await delivery.acceptanceIsCurrent(project, service.readService(accepted))).toBe(true)
    const review = service.recordServiceProfileReview(project, accepted, {
      requirementId: "voice.writing", target: { kind: "deliverable", id: service.readService(accepted).deliverables[0].id }, outcome: "needs-change",
      reviewer: "Mina", observation: "Found an ambiguous sentence.", evidence: "COPY-45, paragraph 1",
    })
    const saved = await service.saveService(project.id, review, accepted)
    expect(service.readService(saved).contentRevision).toBe(service.readService(accepted).contentRevision)
    expect(await delivery.acceptanceIsCurrent(project, service.readService(saved))).toBe(false)
    const files = await unpack(await delivery.createDeliveryPack(project, saved))
    expect(JSON.parse(strFromU8(files["manifest.json"]))).toMatchObject({ acceptance: null, priorAcceptanceStale: true })
    expect(strFromU8(files["README.md"])).toContain("DRAFT HANDOFF")
  })

  it("rejects an export if the reviewed profile changes while attached bytes are verified", async () => {
    const { project, service, delivery, brands, brand, profile, item } = await reviewedCopy()
    const file = await delivery.importDeliveryFile(project, item, new File(["Client copy source"], "copy.txt"))
    const attached = await service.saveService(project.id, { ...service.readService(item), files: [file] }, item)
    const reviewed = service.recordServiceProfileReview(project, attached, {
      requirementId: "voice.writing", target: { kind: "file", id: file.id }, outcome: "meets-rule",
      reviewer: "Mina", observation: "Reviewed attached source against the writing rule.", evidence: "COPY-46, source review",
    })
    const saved = await service.saveService(project.id, reviewed, attached)
    const storage = await import("../src/lib/creative/storage")
    let finish: ((blob: Blob) => void) | undefined
    vi.spyOn(storage, "getAsset").mockImplementationOnce(() => new Promise<Blob>(resolve => { finish = resolve }))
    const pending = delivery.createDeliveryPack(project, saved)
    while (!finish) await new Promise(resolve => setTimeout(resolve, 0))
    await brands.saveBrand(project.id, { ...brands.readBrand(brand), designProfile: { ...profile, voice: { ...profile.voice, writing: "Use shorter sentences." } } }, brand, true)
    finish(new Blob(["Client copy source"]))
    await expect(pending).rejects.toThrow(/profile|evidence/i)
  })

  it.each(["source", "engagement"] as const)("rejects a %s mutation during the final awaited export signature", async context => {
    const { project, service, delivery } = await setup()
    const daily = await import("../src/lib/daily-work")
    const source = daily.newCapture({ projectId: project.id, title: "Reviewed facts", text: "Original facts" })
    await daily.useDailyWork.getState().saveCapture(source)
    const draft = service.emptyService("copy")
    draft.sourceIds = [source.id]
    draft.deliverables[0].text = "Reviewed delivery text"
    const item = await service.saveService(project.id, draft)
    const digest = crypto.subtle.digest.bind(crypto.subtle)
    let calls = 0
    let finish: (() => void) | undefined
    vi.spyOn(crypto.subtle, "digest").mockImplementation((algorithm, data) => {
      calls += 1
      if (calls !== 2) return digest(algorithm, data)
      return digest(algorithm, data).then(hash => new Promise<ArrayBuffer>(resolve => { finish = () => resolve(hash) }))
    })
    const pending = delivery.createDeliveryPack(project, item)
    while (!finish) await new Promise(resolve => setTimeout(resolve, 0))
    if (context === "source") await daily.useDailyWork.getState().saveCapture({ ...source, text: "Facts changed during export" })
    else await service.saveService(project.id, { ...service.readService(item), instructions: "Changed delivery instructions" }, item)
    finish()
    await expect(pending).rejects.toThrow(/changed|evidence/i)
  })
})
