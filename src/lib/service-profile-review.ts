import { z } from "zod"
import { brandRecord, readBrand } from "./brand-kit"
import { useProjects } from "./projects"
import type { ProjectItem, WorkspaceProject } from "./projects"
import { serviceProfileRulesForProject } from "./service-readiness"
import { recordFingerprint } from "./workspace-record"
import type { ServiceDraft } from "./service-workspace"

const outcomeSchema = z.enum(["meets-rule", "needs-change", "not-reviewed"])
export const SERVICE_PROFILE_REVIEW_LIMIT = 60
const internalReviewReason = "Internal brand review is needed."

export const serviceProfileReviewSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().min(1).max(240),
  rootPath: z.string().max(4000),
  brandRecordId: z.string().min(1).max(240),
  brandRevision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  contentRevision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  requirement: z.object({ id: z.string().min(1).max(240), label: z.string().min(1).max(240), value: z.string().min(1).max(65_536) }).strict(),
  target: z.object({ kind: z.enum(["deliverable", "file"]), id: z.string().uuid(), name: z.string().min(1).max(200) }).strict(),
  outcome: outcomeSchema,
  observation: z.string().trim().max(4000),
  evidence: z.string().trim().max(4000),
  reviewer: z.string().trim().max(160),
  reviewedAt: z.string().datetime(),
}).strict().superRefine((review, context) => {
  if (review.outcome !== "not-reviewed") {
    for (const field of ["observation", "evidence", "reviewer"] as const) {
      if (!review[field]) context.addIssue({ code: z.ZodIssueCode.custom, path: [field], message: `Record the ${field} for a reviewed outcome.` })
    }
  }
})
export type ServiceProfileReview = z.infer<typeof serviceProfileReviewSchema>
export interface ServiceProfileReviewInput {
  requirementId: string
  target: { kind: "deliverable" | "file"; id: string }
  outcome: ServiceProfileReview["outcome"]
  observation: string
  evidence: string
  reviewer: string
}
export type ServiceProfileReviewAssessment = ServiceProfileReview & { current: boolean; staleReasons: string[] }

function savedTarget(draft: ServiceDraft, target: ServiceProfileReviewInput["target"]): ServiceProfileReview["target"] | undefined {
  if (target.kind === "deliverable") {
    const found = draft.deliverables.find(value => value.id === target.id && value.text.trim())
    return found ? { kind: "deliverable", id: found.id, name: found.name } : undefined
  }
  if (target.kind === "file") {
    const found = draft.files.find(value => value.id === target.id)
    return found ? { kind: "file", id: found.id, name: found.name } : undefined
  }
}

/** Called by the workspace parser, so this module never imports its runtime schema back. */
export function appendServiceProfileReview(project: WorkspaceProject, item: ProjectItem, draft: ServiceDraft, input: ServiceProfileReviewInput): ServiceDraft {
  const state = useProjects.getState(), live = state.items.find(value => value.id === item.id && value.projectId === project.id)
  if (!state.ready || state.loadError) throw new Error(state.loadError || "Wait for the saved workspace to load.")
  if (item.projectId !== project.id || !live || recordFingerprint(live) !== recordFingerprint(item) || !state.projects.some(value => value.id === project.id && value.rootPath === project.rootPath)) throw new Error("This workspace or saved engagement changed. Reopen its current version.")
  if ((draft.profileReviews?.length || 0) >= SERVICE_PROFILE_REVIEW_LIMIT) throw new Error("The profile review history is full (60 records). Preserve the saved evidence before starting another engagement.")
  const record = brandRecord(project.id), brand = record ? readBrand(record) : undefined
  if (!record || !brand?.designProfile) throw new Error("Save a design profile before recording a profile review. A saved design profile is required.")
  if (input.outcome !== "not-reviewed" && brand.reviewedRevision !== brand.revision) throw new Error("Complete the current internal brand review before recording a conclusive outcome.")
  const rule = serviceProfileRulesForProject(project.id, draft.workflow).find(value => value.id === input.requirementId && value.status === "recorded")
  if (!rule) throw new Error("Choose a recorded profile rule mapped to this service.")
  const target = savedTarget(draft, input.target)
  if (!target) throw new Error("Choose a nonempty saved deliverable or an existing attachment target.")
  const review = serviceProfileReviewSchema.parse({
    id: crypto.randomUUID(), projectId: project.id, rootPath: project.rootPath || "", brandRecordId: record.id, brandRevision: brand.revision, contentRevision: draft.contentRevision,
    requirement: { id: rule.id, label: rule.label, value: rule.value }, target, outcome: input.outcome, observation: input.observation, evidence: input.evidence, reviewer: input.reviewer, reviewedAt: new Date().toISOString(),
  })
  return { ...draft, profileReviews: [...(draft.profileReviews || []), review] }
}

/** Manual observations stay historical; currentness never certifies quality or client approval. */
export function assessServiceProfileReviews(project: WorkspaceProject, draft: ServiceDraft): ServiceProfileReviewAssessment[] {
  const state = useProjects.getState(), savedProject = state.projects.find(value => value.id === project.id), contextReasons: string[] = []
  if (!state.ready || state.loadError) contextReasons.push(state.loadError || "The saved workspace is still loading.")
  if (!savedProject) contextReasons.push("The originating project is no longer saved.")
  else if ((savedProject.rootPath || "") !== (project.rootPath || "")) contextReasons.push("The saved project root changed.")
  let record: ReturnType<typeof brandRecord> = undefined, brand: ReturnType<typeof readBrand> | undefined, rules: ReturnType<typeof serviceProfileRulesForProject> = []
  try {
    record = brandRecord(project.id)
    brand = record ? readBrand(record) : undefined
    rules = serviceProfileRulesForProject(project.id, draft.workflow)
  } catch { contextReasons.push("The saved brand profile could not be read.") }
  return (draft.profileReviews || []).map(review => {
    const staleReasons = [...contextReasons]
    if (review.projectId !== project.id) staleReasons.push("This review belongs to another project.")
    if (review.rootPath !== (project.rootPath || "")) staleReasons.push("The captured project root changed.")
    if (!record || record.id !== review.brandRecordId) staleReasons.push("The saved brand record changed or is missing.")
    if (!brand?.designProfile) staleReasons.push("The saved design profile is missing.")
    if (brand && brand.revision !== review.brandRevision) staleReasons.push("The saved brand revision changed.")
    if (!brand || brand.reviewedRevision !== brand.revision) staleReasons.push(internalReviewReason)
    const rule = rules.find(value => value.id === review.requirement.id)
    if (!rule || rule.status !== "recorded" || rule.value !== review.requirement.value || rule.label !== review.requirement.label) staleReasons.push("The saved profile rule changed.")
    if (draft.contentRevision !== review.contentRevision) staleReasons.push("The deliverable content revision changed.")
    const target = savedTarget(draft, review.target)
    if (!target || target.name !== review.target.name) staleReasons.push("The reviewed deliverable or attachment target changed or is missing.")
    return { ...review, current: staleReasons.length === 0, staleReasons }
  })
}

/** Validate newly captured evidence inside the existing durable write queue. */
export function validateNewServiceProfileReviews(projectId: string, draft: ServiceDraft, previous?: ServiceDraft): void {
  const before = previous?.profileReviews || [], captured = draft.profileReviews || []
  for (const [index, saved] of before.entries()) {
    if (JSON.stringify(captured[index]) !== JSON.stringify(saved)) throw new Error("Saved profile review history cannot be removed, reordered or rewritten. Preserve the saved history and record a new review instead.")
  }
  const introduced = captured.slice(before.length)
  if (!introduced.length) return
  const project = useProjects.getState().projects.find(value => value.id === projectId)
  if (!project) throw new Error("The profile review's originating project is no longer saved.")
  const assessed = assessServiceProfileReviews(project, { ...draft, profileReviews: introduced })
  for (const review of assessed) {
    const reasons = review.staleReasons.filter(reason => !(review.outcome === "not-reviewed" && reason === internalReviewReason))
    if (reasons.length) throw new Error(`The profile review context changed before saving. ${reasons.join(" ")}`)
  }
}
