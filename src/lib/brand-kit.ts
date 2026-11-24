import { z } from "zod"
import { useProjects, type ProjectItem } from "./projects"
import { saveWorkspaceRecord } from "./workspace-record"
import { BRAND_TAG } from "./service-catalog"
import { brandBoardSchema } from "./brand-board"

export { BRAND_TAG } from "./service-catalog"
export const brandSchema = z.object({
  version: z.literal(1), revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  name: z.string().trim().min(1).max(160), arabicName: z.string().max(160), frenchName: z.string().max(160),
  contacts: z.string().max(4000), facts: z.string().max(8000), tone: z.string().max(2000), languages: z.string().max(160),
  palette: z.string().max(500), typography: z.string().max(500), assets: z.string().max(4000),
  board: brandBoardSchema.optional(),
  reviewedRevision: z.number().int().positive().optional(), reviewedAt: z.string().datetime().optional(),
})
export type BrandKit = z.infer<typeof brandSchema>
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
  return item ? readBrand(item) : null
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
