import { z } from "zod"
import { useProjects, type ProjectItem } from "./projects"
import { recordFingerprint, saveWorkspaceRecord } from "./workspace-record"
import { BRAND_TAG } from "./service-catalog"
import { brandBoardSchema } from "./brand-board"
import { bakeryKitRecipeSchema, defaultBakeryKitInput, type BakeryKitInput } from "./bakery-kit"
import { identityRecipeSchema, defaultIdentityRecipe, type IdentityRecipe } from "./brand-identity-kit"
import { designProfileSchema } from "./brand-design-profile"

export { BRAND_TAG } from "./service-catalog"
export const BRAND_STUDIO_MODES = ["bakery", "identity"] as const
export type BrandStudioMode = (typeof BRAND_STUDIO_MODES)[number]
export function brandStudioMode(brand: Pick<BrandKit, "brandStudioMode" | "identityRecipe" | "bakeryRecipe">): BrandStudioMode {
  return brand.brandStudioMode || (brand.bakeryRecipe && !brand.identityRecipe ? "bakery" : "identity")
}
export type BrandStudioSelection = { mode: "identity"; identityRecipe: IdentityRecipe } | { mode: "bakery"; bakeryRecipe: BakeryKitInput }
/** Match the untouched recipe shown by the editor without mutating its draft. */
export function brandStudioSelection(brand: BrandKit): BrandStudioSelection {
  if (brandStudioMode(brand) === "bakery") return { mode: "bakery", bakeryRecipe: brand.bakeryRecipe || defaultBakeryKitInput(brand.name) }
  return { mode: "identity", identityRecipe: brand.identityRecipe || { ...defaultIdentityRecipe(brand.name), tagline: brand.board?.tagline || "", industry: brand.board?.industry || "", audience: brand.board?.audience || "" } }
}
const brandClientApprovalSchema = z.object({
  id: z.string().uuid(),
  brandRevision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  approvedBy: z.string().trim().min(1).max(160),
  evidence: z.string().trim().min(1).max(4000),
  recordedAt: z.string().datetime(),
}).strict()
export const BRAND_CLIENT_APPROVAL_HISTORY_LIMIT = 40
export const brandSchema = z.object({
  version: z.literal(1), revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  name: z.string().trim().min(1).max(160), arabicName: z.string().max(160), frenchName: z.string().max(160),
  contacts: z.string().max(4000), facts: z.string().max(8000), tone: z.string().max(2000), languages: z.string().max(160),
  palette: z.string().max(500), typography: z.string().max(500), assets: z.string().max(4000),
  board: brandBoardSchema.optional(),
  brandStudioMode: z.enum(BRAND_STUDIO_MODES).optional(),
  bakeryRecipe: bakeryKitRecipeSchema.optional(),
  identityRecipe: identityRecipeSchema.optional(),
  designProfile: designProfileSchema.optional(),
  clientApprovalHistory: z.array(brandClientApprovalSchema).max(BRAND_CLIENT_APPROVAL_HISTORY_LIMIT).optional(),
  reviewedRevision: z.number().int().positive().optional(), reviewedAt: z.string().datetime().optional(),
})
export type BrandKit = z.infer<typeof brandSchema>
export type BrandClientApproval = z.infer<typeof brandClientApprovalSchema>
export type BrandClientApprovalState = { status: "unrecorded"; latest?: undefined } | { status: "current" | "stale"; latest: BrandClientApproval }
export function clientBrandApprovalState(brand: Pick<BrandKit, "revision" | "clientApprovalHistory">): BrandClientApprovalState {
  const latest = brand.clientApprovalHistory?.at(-1)
  if (!latest) return { status: "unrecorded" }
  return { status: latest.brandRevision === brand.revision ? "current" : "stale", latest }
}
export const brandDraftSchema = brandSchema.extend({name:z.string().max(160)})
export const emptyBrand = (): BrandKit => ({version:1, revision:1, name:"", arabicName:"", frenchName:"", contacts:"", facts:"", tone:"", languages:"Arabic / French", palette:"", typography:"", assets:""})
export function brandRecord(projectId: string) { return useProjects.getState().items.find(item => item.projectId === projectId && item.tag === BRAND_TAG) }
export function readBrand(item: ProjectItem): BrandKit {
  if (item.tag !== BRAND_TAG || item.type !== "note") throw new Error("This record is not a brand kit.")
  const brand = brandSchema.parse(JSON.parse(item.description || ""))
  if (brand.board && brand.board.projectId !== item.projectId) throw new Error("This brand board belongs to another project. Preserve the record before recovering it.")
  return brand
}
export function brandContext(projectId: string) {
  const item = brandRecord(projectId)
  if (!item) return null
  const context = { ...readBrand(item) }
  delete context.clientApprovalHistory
  return context
}
export function brandReviewIssue(projectId: string): string | null {
  const brand = brandContext(projectId)
  return brand && brand.reviewedRevision !== brand.revision ? "Review the current brand kit before using its facts in client work." : null
}
export async function saveBrand(projectId: string, draft: BrandKit, original?: ProjectItem, reviewed = false) {
  if (draft.board && draft.board.projectId !== projectId) throw new Error("A brand board cannot move to a different project.")
  const revision = original ? readBrand(original).revision + 1 : 1
  const brand = brandSchema.parse({ ...draft, revision, reviewedRevision: reviewed ? revision : undefined, reviewedAt: reviewed ? new Date().toISOString() : undefined })
  return saveWorkspaceRecord({ ...original, id: original?.id || `brand-${projectId}`, projectId, type:"note", tag:BRAND_TAG, title:`Brand · ${brand.name}`, status:original?.status||"todo", description:JSON.stringify(brand) }, original)
}
export async function recordClientBrandApproval(projectId: string, original: ProjectItem, approvedBy: string, evidence: string): Promise<ProjectItem> {
  if (original.projectId !== projectId || original.tag !== BRAND_TAG) throw new Error("This brand approval belongs to a different project.")
  const item = brandRecord(projectId)
  if (!item || recordFingerprint(item) !== recordFingerprint(original)) throw new Error("The brand changed elsewhere. Reopen its saved version before recording client approval.")
  const brand = readBrand(item)
  if (brand.reviewedRevision !== brand.revision) throw new Error("The current brand revision must be internally reviewed before recording client approval.")
  const history = brand.clientApprovalHistory || []
  if (history.length >= BRAND_CLIENT_APPROVAL_HISTORY_LIMIT) throw new Error("Client approval history is full. Preserve this brand record before starting another approval history.")
  const approval = brandClientApprovalSchema.parse({ id: crypto.randomUUID(), brandRevision: brand.revision, approvedBy, evidence, recordedAt: new Date().toISOString() })
  const updated = brandSchema.parse({ ...brand, clientApprovalHistory: [...history, approval] })
  return saveWorkspaceRecord({ ...item, description: JSON.stringify(updated) }, item)
}
