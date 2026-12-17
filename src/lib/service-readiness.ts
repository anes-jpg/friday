import { brandRecord, readBrand } from "./brand-kit"
import { emptyDesignProfile, snapshotDesignProfile, type BrandDesignProfile, type DesignProfileSnapshot } from "./brand-design-profile"
import { serviceDefinition, type ServiceId } from "./service-catalog"

type ProfileRequirement =
  | { id: string; label: string; section: "strategy"; field: keyof BrandDesignProfile["strategy"] }
  | { id: string; label: string; section: "voice"; field: keyof BrandDesignProfile["voice"] }
  | { id: string; label: string; section: "logo"; field: keyof BrandDesignProfile["logo"] }
  | { id: string; label: string; section: "composition"; field: keyof BrandDesignProfile["composition"] }
  | { id: string; label: string; section: "imagery"; field: keyof BrandDesignProfile["imagery"] }
  | { id: string; label: string; section: "website"; field: keyof BrandDesignProfile["website"] }
  | { id: string; label: string; section: "store"; field: keyof BrandDesignProfile["store"] }
  | { id: string; label: string; section: "production"; field: keyof BrandDesignProfile["production"] }
  | { id: "colors.complete-role"; label: "Semantic colors · complete role"; section: "colors" }
  | { id: "typography.complete-role"; label: "Typography · complete role"; section: "typography" }

const strategy = (field: keyof BrandDesignProfile["strategy"], label: string): ProfileRequirement => ({ id: `strategy.${field}`, label: `Strategy · ${label}`, section: "strategy", field })
const voice = (field: keyof BrandDesignProfile["voice"], label: string): ProfileRequirement => ({ id: `voice.${field}`, label: `Voice · ${label}`, section: "voice", field })
const logo = (field: keyof BrandDesignProfile["logo"], label: string): ProfileRequirement => ({ id: `logo.${field}`, label: `Logo use · ${label}`, section: "logo", field })
const composition = (field: keyof BrandDesignProfile["composition"], label: string): ProfileRequirement => ({ id: `composition.${field}`, label: `Composition · ${label}`, section: "composition", field })
const imagery = (field: keyof BrandDesignProfile["imagery"], label: string): ProfileRequirement => ({ id: `imagery.${field}`, label: `Imagery · ${label}`, section: "imagery", field })
const website = (field: keyof BrandDesignProfile["website"], label: string): ProfileRequirement => ({ id: `website.${field}`, label: `Website · ${label}`, section: "website", field })
const store = (field: keyof BrandDesignProfile["store"], label: string): ProfileRequirement => ({ id: `store.${field}`, label: `Store · ${label}`, section: "store", field })
const production = (field: keyof BrandDesignProfile["production"], label: string): ProfileRequirement => ({ id: `production.${field}`, label: `Production · ${label}`, section: "production", field })
const colors: ProfileRequirement = { id: "colors.complete-role", label: "Semantic colors · complete role", section: "colors" }
const typography: ProfileRequirement = { id: "typography.complete-role", label: "Typography · complete role", section: "typography" }

const channelRequirements: Readonly<Record<ServiceId, readonly ProfileRequirement[]>> = {
  website: [strategy("positioning", "Positioning"), strategy("audience", "Audience"), voice("writing", "Writing style"), voice("terminology", "Preferred terminology"), logo("usage", "Usage rules"), logo("restrictions", "Restrictions"), composition("layout", "Layout"), imagery("direction", "Image direction"), imagery("restrictions", "Image restrictions"), website("structure", "Structure"), website("interaction", "Interaction"), website("accessibility", "Accessibility"), production("digital", "Digital delivery"), colors, typography],
  catalogue: [strategy("audience", "Audience"), voice("personality", "Personality"), voice("writing", "Writing style"), voice("terminology", "Preferred terminology"), logo("usage", "Usage rules"), imagery("direction", "Image direction"), imagery("restrictions", "Image restrictions"), store("catalog", "Catalogue rules"), store("productPages", "Product-page rules"), production("digital", "Digital delivery"), colors, typography],
  social: [strategy("audience", "Audience"), strategy("differentiation", "Differentiation"), voice("personality", "Personality"), voice("writing", "Writing style"), voice("terminology", "Preferred terminology"), logo("usage", "Usage rules"), logo("clearSpace", "Clear space"), composition("layout", "Layout"), composition("motion", "Motion"), imagery("direction", "Image direction"), imagery("subjects", "Subjects"), imagery("restrictions", "Image restrictions"), production("digital", "Digital delivery"), colors, typography],
  quotation: [strategy("purpose", "Purpose"), strategy("positioning", "Positioning"), voice("writing", "Writing style"), voice("terminology", "Preferred terminology"), production("delivery", "Delivery rules")],
  care: [strategy("positioning", "Positioning"), voice("terminology", "Preferred terminology"), logo("usage", "Usage rules"), composition("layout", "Layout"), imagery("restrictions", "Image restrictions"), website("structure", "Structure"), website("interaction", "Interaction"), website("accessibility", "Accessibility"), production("digital", "Digital delivery"), colors, typography],
  copy: [strategy("audience", "Audience"), strategy("differentiation", "Differentiation"), voice("personality", "Personality"), voice("writing", "Writing style"), voice("terminology", "Preferred terminology"), website("structure", "Website destination"), store("catalog", "Catalogue terminology"), store("productPages", "Product-page rules"), production("digital", "Digital delivery")],
  onboarding: [strategy("purpose", "Purpose"), strategy("audience", "Audience"), voice("personality", "Personality"), voice("writing", "Writing style"), voice("terminology", "Preferred terminology"), production("delivery", "Delivery rules"), production("digital", "Digital delivery")],
}

export interface ServiceProfileRequirementResult {
  id: string
  label: string
  status: "recorded" | "open"
}

export interface ServiceProfileRule extends ServiceProfileRequirementResult {
  value: string
}

export interface ServiceProfileReadinessReport {
  version: 1
  workflow: ServiceId
  serviceTitle: string
  brand: { name: string; revision: number } | null
  profileSaved: boolean
  brandReviewStatus: "current" | "needs-review" | "no-brand"
  coverage: "all-recorded" | "gaps"
  counts: { recorded: number; total: number; open: number; unresolved: number }
  summary: string
  requirements: ServiceProfileRequirementResult[]
  openDecisions: Array<{ topic: string; question: string }>
  limitations: string
}

function hasSavedValue(profile: BrandDesignProfile, requirement: ProfileRequirement): boolean {
  switch (requirement.section) {
    case "strategy": return Boolean(profile.strategy[requirement.field].trim())
    case "voice": return Boolean(profile.voice[requirement.field].trim())
    case "logo": return Boolean(profile.logo[requirement.field].trim())
    case "composition": return Boolean(profile.composition[requirement.field].trim())
    case "imagery": return Boolean(profile.imagery[requirement.field].trim())
    case "website": return Boolean(profile.website[requirement.field].trim())
    case "store": return Boolean(profile.store[requirement.field].trim())
    case "production": return Boolean(profile.production[requirement.field].trim())
    case "colors": return profile.colors.some(value => Boolean(value.role.trim() && value.value.trim() && value.usage.trim()))
    case "typography": return profile.typography.some(value => Boolean(value.role.trim() && value.family.trim() && value.weight.trim() && value.usage.trim()))
  }
}

function savedRuleValue(profile: BrandDesignProfile, requirement: ProfileRequirement): string {
  switch (requirement.section) {
    case "strategy": return profile.strategy[requirement.field]
    case "voice": return profile.voice[requirement.field]
    case "logo": return profile.logo[requirement.field]
    case "composition": return profile.composition[requirement.field]
    case "imagery": return profile.imagery[requirement.field]
    case "website": return profile.website[requirement.field]
    case "store": return profile.store[requirement.field]
    case "production": return profile.production[requirement.field]
    case "colors": return JSON.stringify(profile.colors)
    case "typography": return JSON.stringify(profile.typography)
  }
}

/** Capture exact authored policy text; role arrays retain every complete and incomplete row. */
export function serviceProfileRulesForProject(projectId: string, workflow: ServiceId): ServiceProfileRule[] {
  const record = brandRecord(projectId), profile = record ? readBrand(record).designProfile : undefined
  return channelRequirements[workflow].map(requirement => ({
    id: requirement.id,
    label: requirement.label,
    value: profile ? savedRuleValue(profile, requirement) : "",
    status: profile && hasSavedValue(profile, requirement) ? "recorded" : "open",
  }))
}

export function buildServiceProfileReadiness(workflow: ServiceId, snapshot: DesignProfileSnapshot | null, profileSaved = Boolean(snapshot)): ServiceProfileReadinessReport {
  const requirements = channelRequirements[workflow].map(requirement => ({
    id: requirement.id,
    label: requirement.label,
    status: snapshot && hasSavedValue(snapshot.profile, requirement) ? "recorded" as const : "open" as const,
  }))
  const recorded = requirements.filter(value => value.status === "recorded").length
  const open = requirements.length - recorded
  const openDecisions = snapshot?.profile.unresolved.map(value => ({ topic: value.topic.trim() || "Unresolved decision", question: value.question.trim() || "Question not recorded." })) || []
  const brandReviewStatus = !snapshot ? "no-brand" : !snapshot.draft && snapshot.reviewedRevision === snapshot.brandRevision ? "current" : "needs-review"
  const subject = !snapshot ? "No saved brand profile" : !profileSaved ? "No saved design profile" : "Saved profile"
  const summary = open === 0
    ? `${subject}: all ${requirements.length} channel-mapped profile values are recorded.`
    : `${subject}: ${recorded} of ${requirements.length} channel-mapped profile values are recorded; ${open} remain open.`

  return {
    version: 1,
    workflow,
    serviceTitle: serviceDefinition(workflow).title,
    brand: snapshot ? { name: snapshot.brandName, revision: snapshot.brandRevision } : null,
    profileSaved,
    brandReviewStatus,
    coverage: open === 0 ? "all-recorded" : "gaps",
    counts: { recorded, total: requirements.length, open, unresolved: openDecisions.length },
    summary,
    requirements,
    openDecisions,
    limitations: "This report reads saved BrandKit profile values and internal review metadata. It does not verify visual fidelity, production readiness, rights, client approval, or service completion. Blank fields and explicit questions remain open.",
  }
}

export function serviceProfileReadinessForProject(projectId: string, workflow: ServiceId): ServiceProfileReadinessReport {
  const record = brandRecord(projectId)
  if (!record) return buildServiceProfileReadiness(workflow, null, false)
  const brand = readBrand(record)
  const snapshot = snapshotDesignProfile({
    projectId,
    brandName: brand.name,
    brandRevision: brand.revision,
    reviewedRevision: brand.reviewedRevision,
    draft: false,
    profile: brand.designProfile || emptyDesignProfile(),
  })
  return buildServiceProfileReadiness(workflow, snapshot, Boolean(brand.designProfile))
}
