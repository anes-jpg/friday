import { create } from "zustand"
import { z } from "zod"
import { brandDraftSchema, brandRecord, brandStudioSelection, emptyBrand, readBrand, type BrandKit } from "./brand-kit"
import { assertBrandGenerationCurrent, type PreparedBrandGeneration } from "./brand-generation"
import { readBrandRecovery } from "./brand-recovery"
import type { ChatTurnOwner, ChatTurnUpdate } from "./chat-turn-lifecycle"
import { invokeCommand, isDesktop } from "./ipc"
import type { PreparedProjectRequest } from "./project-request"
import { useProjects } from "./projects"
import { useSettings, type ProviderProfile } from "./settings"
import { recordFingerprint } from "./workspace-record"

const MAX_RECEIPT_BYTES = 2_000_000
const identity = z.string().min(1).max(200)
const receiptStatus = z.enum(["prepared", "queued", "running", "dispatched", "awaiting_confirmation", "completed", "failed", "cancelled", "interrupted"])
const ownerSchema = z.object({
  requestId: identity, threadId: identity, projectId: identity.optional(),
  providerProfileId: identity.optional(), expectedProjectRoot: z.string().max(4096).optional(),
}).strict()
const destinationSchema = z.object({
  id: identity, baseUrl: z.string().max(4096), model: z.string().max(500), lightModel: z.string().max(500),
  apiMode: z.enum(["chat", "responses"]), requestHeaders: z.array(z.string().max(128)).max(16).optional(), fallback: z.boolean(),
}).strict()
const receiptSchema = z.object({
  version: z.literal(1), id: z.string().uuid(), projectId: identity, name: z.string().min(1).max(160), mode: z.enum(["identity", "bakery"]),
  draftFingerprint: z.string().max(900_000), sourceId: identity.optional(), sourceFingerprint: z.string().max(900_000).optional(),
  expectedRoot: z.string().max(4096), expectedProviderId: z.string().max(200), threadId: identity.optional(), provider: destinationSchema,
  status: receiptStatus, owner: ownerSchema.optional(), runId: identity.optional(), nativeStatus: receiptStatus.optional(),
  error: z.string().max(2000).optional(), persistenceError: z.string().max(2000).optional(),
  createdAt: z.number().int().nonnegative(), updatedAt: z.number().int().nonnegative(),
}).strict()
export type BrandGenerationReceipt = z.infer<typeof receiptSchema>
export interface ProducedBrandStudyCandidate { manifestActionId: string; relativePath: string }
type CapturedProject = Pick<PreparedProjectRequest, "projectId" | "expectedProjectRoot" | "projectProviderId" | "projectThreadId" | "provider">

export const useBrandGenerationReceipts = create<{ receipts: Record<string, BrandGenerationReceipt> }>()(() => ({ receipts: {} }))
const receiptKey = (projectId: string) => `friday-brand-produced-study-v1:${projectId}`
const message = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure)).slice(0, 2000)
const terminal = (status: string | undefined) => status === "completed" || status === "failed" || status === "cancelled" || status === "interrupted"

function providerDestination(profile: ProviderProfile) {
  return destinationSchema.parse({ id: profile.id, baseUrl: profile.baseUrl, model: profile.model, lightModel: profile.lightModel,
    apiMode: profile.apiMode, requestHeaders: profile.requestHeaders, fallback: profile.fallback })
}
function sameDestination(left: z.infer<typeof destinationSchema>, right: z.infer<typeof destinationSchema>): boolean {
  return left.id === right.id && left.baseUrl === right.baseUrl && left.model === right.model && left.lightModel === right.lightModel && left.apiMode === right.apiMode && left.fallback === right.fallback && JSON.stringify(left.requestHeaders ?? []) === JSON.stringify(right.requestHeaders ?? [])
}
function normalizedDraft(input: BrandKit): BrandKit {
  const draft = brandDraftSchema.parse(input), selected = brandStudioSelection(draft)
  return brandDraftSchema.parse(selected.mode === "identity"
    ? { ...draft, brandStudioMode: selected.mode, identityRecipe: selected.identityRecipe }
    : { ...draft, brandStudioMode: selected.mode, bakeryRecipe: selected.bakeryRecipe })
}
function normalizedFingerprint(raw: string): string {
  return JSON.stringify(normalizedDraft(brandDraftSchema.parse(JSON.parse(raw))))
}
function publish(receipt: BrandGenerationReceipt): BrandGenerationReceipt {
  useBrandGenerationReceipts.setState(state => ({ receipts: { ...state.receipts, [receipt.projectId]: receipt } }))
  return receipt
}
function persist(receipt: BrandGenerationReceipt): BrandGenerationReceipt {
  const checked = receiptSchema.parse(receipt), raw = JSON.stringify(checked)
  if (new TextEncoder().encode(raw).byteLength > MAX_RECEIPT_BYTES) throw new Error("The produced-study receipt exceeds its local storage limit.")
  localStorage.setItem(receiptKey(receipt.projectId), raw)
  return publish(checked)
}

/** A local receipt preserves ownership across editor unmounts; it cannot prove native production. */
export function readBrandGenerationReceipt(projectId: string): BrandGenerationReceipt | null {
  identity.parse(projectId)
  const raw = localStorage.getItem(receiptKey(projectId))
  if (raw === null) {
    const { [projectId]: removed, ...remaining } = useBrandGenerationReceipts.getState().receipts
    if (removed) useBrandGenerationReceipts.setState({ receipts: remaining })
    return null
  }
  if (new TextEncoder().encode(raw).byteLength > MAX_RECEIPT_BYTES) throw new Error("The stored produced-study receipt is too large. Its original record is retained.")
  const stored = receiptSchema.parse(JSON.parse(raw))
  if (stored.projectId !== projectId) throw new Error("The produced-study receipt belongs to another project. Its original record is retained.")
  const current = useBrandGenerationReceipts.getState().receipts[projectId]
  // An update that could not be persisted remains visibly unverified in this session.
  if (current?.id === stored.id && current.persistenceError) return current
  return current && JSON.stringify(current) === raw ? current : publish(stored)
}

/** Recheck the real recovered/saved draft at Send, before creating a conversation. */
export function assertPreparedBrandStudyDispatch(prepared: PreparedBrandGeneration): void {
  const recovered = readBrandRecovery(prepared.projectId), original = brandRecord(prepared.projectId)
  if (recovered && recovered.fingerprint !== (original ? recordFingerprint(original) : undefined)) throw new Error("The saved brand changed while this draft was open. Reopen its retained recovery before sending.")
  const draft = recovered?.draft || (original ? readBrand(original) : emptyBrand())
  assertBrandGenerationCurrent({ ...prepared, draftFingerprint: normalizedFingerprint(prepared.draftFingerprint) }, normalizedDraft(draft))
}

export function createBrandGenerationReceipt(prepared: PreparedBrandGeneration, project: CapturedProject): BrandGenerationReceipt {
  if (project.projectId !== prepared.projectId || project.expectedProjectRoot !== prepared.expectedRoot || project.projectProviderId !== prepared.expectedProviderId) throw new Error("The reviewed brand and project request do not share the same owner.")
  // Creating a missing conversation can yield after the previous draft check.
  assertPreparedBrandStudyDispatch({ ...prepared, expectedThreadId: project.projectThreadId })
  const profile = useSettings.getState().saved.profiles.find(value => value.id === project.provider.id)
  const destination = providerDestination(project.provider)
  if (!profile || !sameDestination(providerDestination(profile), destination)) throw new Error("The reviewed provider destination changed before dispatch. Prepare a fresh brand request.")
  const draft = normalizedDraft(brandDraftSchema.parse(JSON.parse(prepared.draftFingerprint))), selection = brandStudioSelection(draft)
  const name = (selection.mode === "identity" ? selection.identityRecipe.name : selection.bakeryRecipe.name).trim()
  const now = Date.now()
  return persist({
    version: 1, id: crypto.randomUUID(), projectId: prepared.projectId, name, mode: selection.mode,
    draftFingerprint: JSON.stringify(draft), sourceId: prepared.sourceId, sourceFingerprint: prepared.sourceFingerprint,
    expectedRoot: prepared.expectedRoot, expectedProviderId: prepared.expectedProviderId, threadId: project.projectThreadId,
    provider: destination,
    status: "prepared", createdAt: now, updatedAt: now,
  })
}

function assertOwner(receipt: BrandGenerationReceipt, owner: ChatTurnOwner): void {
  ownerSchema.parse(owner)
  if (owner.projectId !== receipt.projectId || owner.providerProfileId !== receipt.provider.id || owner.expectedProjectRoot !== receipt.expectedRoot || (receipt.threadId && owner.threadId !== receipt.threadId)) throw new Error("The dispatched turn does not belong to this reviewed brand request.")
  if (receipt.owner && (receipt.owner.requestId !== owner.requestId || receipt.owner.threadId !== owner.threadId || receipt.owner.projectId !== owner.projectId || receipt.owner.providerProfileId !== owner.providerProfileId || receipt.owner.expectedProjectRoot !== owner.expectedProjectRoot)) throw new Error("The produced-study request owner changed.")
}

/** Late updates belong to their receipt, never whichever project or request is selected later. */
export function acceptBrandGenerationUpdate(receiptId: string, event: ChatTurnUpdate): void {
  const known = Object.values(useBrandGenerationReceipts.getState().receipts).find(receipt => receipt.id === receiptId)
  if (!known) return
  try {
    const current = readBrandGenerationReceipt(known.projectId)
    if (!current || current.id !== receiptId) return
    assertOwner(current, event.owner)
    if (event.kind !== "dispatched" && !current.owner) throw new Error("The brand request was not dispatched by its recorded owner.")
    if (event.kind !== "dispatched" && event.runId && current.runId && event.runId !== current.runId) throw new Error("The produced study cannot move to a different native run.")
    const bound = { ...current, owner: ownerSchema.parse(event.owner), threadId: event.owner.threadId, updatedAt: Date.now(), persistenceError: undefined }
    if (event.kind === "dispatched") {
      if (current.owner) return
      persist({ ...bound, status: "dispatched" })
      return
    }
    const runId = event.runId || current.runId
    if (event.kind === "run") {
      // The actual run event wins over a later transport return. Failed/cancelled
      // owners are never revived by a late completion or a queued event.
      const nativeStatus = terminal(current.nativeStatus) ? current.nativeStatus! : event.status
      const status = ["failed", "cancelled", "interrupted"].includes(current.status) ? current.status : nativeStatus
      persist({ ...bound, runId, nativeStatus, status })
    } else {
      const status = ["failed", "cancelled", "interrupted"].includes(current.status) ? current.status
        : ["failed", "cancelled", "interrupted"].includes(event.status) ? event.status
        : terminal(current.nativeStatus) ? current.nativeStatus! : event.status
      persist({ ...bound, runId, status, error: event.error?.slice(0, 2000) || current.error })
    }
  } catch (failure) {
    if (event.kind === "dispatched") throw failure
    const latest = useBrandGenerationReceipts.getState().receipts[known.projectId]
    if (latest?.id === receiptId) publish({ ...latest, persistenceError: `Produced-study ownership is unverified: ${message(failure)}` })
  }
}

function assertReceiptProjectCurrent(receipt: BrandGenerationReceipt): void {
  const current = readBrandGenerationReceipt(receipt.projectId), workspace = useProjects.getState()
  if (!current || current.id !== receipt.id || current.persistenceError || receipt.persistenceError) throw new Error("This produced-study receipt was replaced or could not be kept. Prepare a new reviewed request.")
  if (!workspace.ready || workspace.loadError) throw new Error(workspace.loadError || "Wait for the project workspace to open.")
  const project = workspace.projects.find(value => value.id === receipt.projectId)
  if (!project || workspace.activeId !== receipt.projectId) throw new Error("Select the originating project to review this produced study.")
  if ((project.rootPath || "") !== receipt.expectedRoot || project.providerId !== receipt.expectedProviderId || project.threadId !== receipt.threadId) throw new Error("The originating project folder, provider or conversation changed. This produced study is stale.")
  const profile = useSettings.getState().saved.profiles.find(value => value.id === receipt.provider.id)
  const route = profile && providerDestination(profile)
  if (!route || !sameDestination(route, receipt.provider)) throw new Error("The reviewed provider destination changed. This produced study is stale.")
  const original = brandRecord(receipt.projectId)
  if (receipt.sourceId ? !original || original.id !== receipt.sourceId || recordFingerprint(original) !== receipt.sourceFingerprint : Boolean(original)) throw new Error("The saved brand changed after this generation. Reopen the current draft before reviewing the result.")
}

export function assertBrandGenerationReceiptCurrent(receipt: BrandGenerationReceipt, projectId: string, input: BrandKit): void {
  if (projectId !== receipt.projectId) throw new Error("This produced study belongs to another project.")
  assertReceiptProjectCurrent(receipt)
  if (JSON.stringify(normalizedDraft(input)) !== receipt.draftFingerprint) throw new Error("The displayed brand draft changed after this generation. Its result is retained for the originating draft.")
}

function nativeOwner(receipt: BrandGenerationReceipt) {
  assertReceiptProjectCurrent(receipt)
  const latest = useBrandGenerationReceipts.getState().receipts[receipt.projectId]
  if (!isDesktop) throw new Error("Reviewing produced study files requires the Windows app and its recorded local run.")
  if (receipt.mode !== "identity" || !["running", "awaiting_confirmation", "completed"].includes(latest.status) || !latest.owner || !latest.runId || !latest.expectedRoot.trim()) throw new Error("This identity generation has no inspectable local run in an attached project folder.")
  return { runId: latest.runId, requestId: latest.owner.requestId, projectId: latest.projectId, threadId: latest.owner.threadId,
    providerProfileId: latest.owner.providerProfileId ?? null, projectRoot: latest.expectedRoot }
}

/** Keep the producing request current through review decoding and explicit adoption. */
export function assertProducedBrandStudyCurrent(receipt: BrandGenerationReceipt, projectId: string, input: BrandKit): void {
  assertBrandGenerationReceiptCurrent(receipt, projectId, input)
  nativeOwner(receipt)
}
const candidateSchema = z.object({ manifestActionId: identity, relativePath: z.string().min(1).max(4096) }).strict()

export async function listProducedBrandStudies(receipt: BrandGenerationReceipt): Promise<ProducedBrandStudyCandidate[]> {
  const owner = nativeOwner(receipt)
  const result = await invokeCommand<unknown>("list_produced_brand_studies", { input: owner })
  const after = nativeOwner(receipt)
  if (JSON.stringify(owner) !== JSON.stringify(after)) throw new Error("The producing request changed while its files were inspected.")
  return z.array(candidateSchema).max(32).parse(result)
}

const fileSchema = z.object({
  name: z.string().min(1).max(180), mime: z.enum(["application/json", "image/svg+xml"]),
  bytes: z.array(z.number().int().nonnegative().max(255)).min(1).max(1_000_000), sha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict()
const resolvedSchema = z.object({
  runId: identity, requestId: identity, projectId: identity, threadId: identity, providerProfileId: identity.nullable(),
  projectRoot: z.string().min(1).max(4096), canonicalProjectRoot: z.string().min(1).max(8192), manifestActionId: identity, manifestPath: z.string().min(1).max(8192), files: z.array(fileSchema).min(4).max(7),
}).strict()

/** Resolve exact recorded bytes for read-only review; this helper never adopts assets. */
export async function loadProducedBrandStudy(receipt: BrandGenerationReceipt, input: ProducedBrandStudyCandidate): Promise<File[]> {
  const owner = nativeOwner(receipt), candidate = candidateSchema.parse(input)
  const resolved = resolvedSchema.parse(await invokeCommand<unknown>("resolve_produced_brand_study", { input: { ...owner, manifestActionId: candidate.manifestActionId } }))
  if (JSON.stringify(owner) !== JSON.stringify(nativeOwner(receipt))) throw new Error("The producing request changed while its files were read.")
  if (resolved.runId !== owner.runId || resolved.requestId !== owner.requestId || resolved.projectId !== owner.projectId || resolved.threadId !== owner.threadId || resolved.providerProfileId !== owner.providerProfileId || resolved.projectRoot !== owner.projectRoot || resolved.manifestActionId !== candidate.manifestActionId) throw new Error("The resolved files do not belong to the recorded producing request.")
  const names = resolved.files.map(file => file.name.toLowerCase())
  if (new Set(names).size !== names.length || resolved.files.some(file => /[\u0000-\u001f\u007f/\\:*?"<>|]/u.test(file.name) || file.name.trim() !== file.name)) throw new Error("The produced study contains duplicate or invalid leaf filenames.")
  const manifests = resolved.files.filter(file => file.mime === "application/json")
  if (manifests.length !== 1 || manifests[0].name !== "identity-study.json" || manifests[0].bytes.length > 24_000 || resolved.files.some(file => file.mime === "image/svg+xml" && !/\.svg$/i.test(file.name))) throw new Error("The produced study must contain its bounded identity-study.json and distinct SVG masters.")
  const files: File[] = []
  for (const file of resolved.files) {
    const bytes = Uint8Array.from(file.bytes)
    const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice().buffer))].map(value => value.toString(16).padStart(2, "0")).join("")
    if (digest !== file.sha256) throw new Error(`The produced file ${file.name} failed its original-byte hash check.`)
    if (JSON.stringify(owner) !== JSON.stringify(nativeOwner(receipt))) throw new Error("The producing request changed while its original bytes were verified.")
    files.push(new File([bytes], file.name, { type: file.mime }))
  }
  return files
}
