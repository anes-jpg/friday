import { z } from "zod"

const MAX_PROFILE_BYTES = 64 * 1024
const MAX_POLICY_TEXT = 4000
const MAX_LABEL = 240
const MAX_REFERENCE = 2000
const MAX_NOTE = 2400

const policyText = () => z.string().max(MAX_POLICY_TEXT)

const strategySchema = z.object({
  purpose: policyText().default(""),
  positioning: policyText().default(""),
  audience: policyText().default(""),
  differentiation: policyText().default(""),
}).strict()
const voiceSchema = z.object({
  personality: policyText().default(""),
  writing: policyText().default(""),
  terminology: policyText().default(""),
}).strict()
const logoSchema = z.object({
  usage: policyText().default(""),
  clearSpace: policyText().default(""),
  minimumSize: policyText().default(""),
  restrictions: policyText().default(""),
}).strict()
const compositionSchema = z.object({
  layout: policyText().default(""),
  spacing: policyText().default(""),
  shapes: policyText().default(""),
  motion: policyText().default(""),
}).strict()
const imagerySchema = z.object({
  direction: policyText().default(""),
  subjects: policyText().default(""),
  restrictions: policyText().default(""),
}).strict()
const websiteSchema = z.object({
  structure: policyText().default(""),
  interaction: policyText().default(""),
  accessibility: policyText().default(""),
}).strict()
const storeSchema = z.object({
  catalog: policyText().default(""),
  productPages: policyText().default(""),
  checkout: policyText().default(""),
}).strict()
const productionSchema = z.object({
  print: policyText().default(""),
  digital: policyText().default(""),
  delivery: policyText().default(""),
}).strict()

export function isDesignColor(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(value)
}

const colorSchema = z.object({
  role: z.string().max(MAX_LABEL),
  value: z.string().max(7),
  usage: policyText(),
}).strict()
const typographySchema = z.object({
  role: z.string().max(MAX_LABEL),
  family: z.string().max(MAX_LABEL),
  weight: z.string().max(MAX_LABEL),
  usage: policyText(),
}).strict()
const sourceSchema = z.object({
  label: z.string().max(MAX_LABEL),
  reference: z.string().max(MAX_REFERENCE),
  note: z.string().max(MAX_NOTE),
}).strict()
const unresolvedSchema = z.object({
  topic: z.string().max(MAX_LABEL),
  question: policyText(),
}).strict()

function profileByteLength(profile: unknown): number {
  return new TextEncoder().encode(JSON.stringify(profile)).byteLength
}

export const designProfileRecoverySchema = z.object({
  version: z.literal(1),
  strategy: strategySchema.default({}),
  voice: voiceSchema.default({}),
  logo: logoSchema.default({}),
  composition: compositionSchema.default({}),
  imagery: imagerySchema.default({}),
  website: websiteSchema.default({}),
  store: storeSchema.default({}),
  production: productionSchema.default({}),
  colors: z.array(colorSchema).max(16),
  typography: z.array(typographySchema).max(8),
  sources: z.array(sourceSchema).max(24),
  unresolved: z.array(unresolvedSchema).max(24),
}).strict().superRefine((profile, context) => {
  if (profileByteLength(profile) > MAX_PROFILE_BYTES) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: `Design profile exceeds the ${MAX_PROFILE_BYTES}-byte limit.` })
  }
})

export const designProfileSchema = designProfileRecoverySchema.superRefine((profile, context) => {
  profile.colors.forEach(({ value }, index) => {
    if (value && !isDesignColor(value)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["colors", index, "value"], message: "Color values must be blank or a #RRGGBB value." })
    }
  })
})

export type BrandDesignProfile = z.infer<typeof designProfileSchema>

export function emptyDesignProfile(): BrandDesignProfile {
  return designProfileSchema.parse({
    version: 1,
    strategy: {}, voice: {}, logo: {}, composition: {}, imagery: {}, website: {}, store: {}, production: {},
    colors: [], typography: [], sources: [], unresolved: [],
  })
}

export interface DesignProfileSnapshot {
  projectId: string
  brandName: string
  brandRevision: number
  reviewedRevision?: number
  draft: boolean
  profile: BrandDesignProfile
}

const snapshotSchema = z.object({
  projectId: z.string().min(1).max(MAX_LABEL),
  brandName: z.string().max(160),
  brandRevision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  reviewedRevision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  draft: z.boolean(),
  profile: designProfileSchema,
}).strict()

export function checkDesignProfileSnapshot(input: DesignProfileSnapshot) {
  const result = snapshotSchema.safeParse(input)
  if (result.success) return { snapshot: result.data, issue: undefined }
  const invalidColor = input.profile.colors.findIndex(({ value }) => value !== "" && !isDesignColor(value))
  if (invalidColor !== -1) return { snapshot: undefined, issue: `In Design profile → Tokens, finish color ${invalidColor + 1} or leave it blank.` }
  return { snapshot: undefined, issue: result.error.issues[0].message }
}

export function snapshotDesignProfile(input: DesignProfileSnapshot): DesignProfileSnapshot {
  const parsed = snapshotSchema.parse(input)
  return JSON.parse(JSON.stringify(parsed)) as DesignProfileSnapshot
}

export interface DesignProfileReadiness {
  status: "pass" | "warn"
  summary: string
  evidence: string
  details: readonly string[]
}

type DecisionSectionKey = "strategy" | "voice" | "logo" | "composition" | "imagery" | "website" | "store" | "production"
type DecisionSection = { title: string; key: DecisionSectionKey; fields: readonly string[] }
const decisionSections: readonly DecisionSection[] = [
  { title: "Strategy", key: "strategy", fields: ["purpose", "positioning", "audience", "differentiation"] },
  { title: "Voice", key: "voice", fields: ["personality", "writing", "terminology"] },
  { title: "Logo usage", key: "logo", fields: ["usage", "clearSpace", "minimumSize", "restrictions"] },
  { title: "Composition", key: "composition", fields: ["layout", "spacing", "shapes", "motion"] },
  { title: "Imagery", key: "imagery", fields: ["direction", "subjects", "restrictions"] },
  { title: "Website", key: "website", fields: ["structure", "interaction", "accessibility"] },
  { title: "Store", key: "store", fields: ["catalog", "productPages", "checkout"] },
  { title: "Production", key: "production", fields: ["print", "digital", "delivery"] },
] as const

function profileCompleteness(snapshot: DesignProfileSnapshot): { decisions: number; missing: string[] } {
  const missing = decisionSections.flatMap(section => section.fields.flatMap(field => {
    const value = (snapshot.profile[section.key] as Readonly<Record<string, string>>)[field]
    return value.trim() ? [] : [`${section.title} · ${fieldName(field)}`]
  }))
  if (snapshot.profile.colors.length === 0) missing.push("Semantic colors · at least one color role")
  snapshot.profile.colors.forEach((color, index) => {
    if (!color.role.trim()) missing.push(`Semantic colors · color ${index + 1} role`)
    if (!color.value.trim()) missing.push(`Semantic colors · ${color.role.trim() || `color ${index + 1}`} value`)
    if (!color.usage.trim()) missing.push(`Semantic colors · ${color.role.trim() || `color ${index + 1}`} usage`)
  })
  if (snapshot.profile.typography.length === 0) missing.push("Typography · at least one role")
  snapshot.profile.typography.forEach((type, index) => {
    if (!type.role.trim()) missing.push(`Typography · role ${index + 1} name`)
    if (!type.family.trim()) missing.push(`Typography · ${type.role.trim() || `role ${index + 1}`} family`)
    if (!type.weight.trim()) missing.push(`Typography · ${type.role.trim() || `role ${index + 1}`} weight`)
    if (!type.usage.trim()) missing.push(`Typography · ${type.role.trim() || `role ${index + 1}`} usage`)
  })
  const populated = decisionSections.reduce((count, section) => count + section.fields.reduce((fieldCount, field) => fieldCount + ((snapshot.profile[section.key] as Readonly<Record<string, string>>)[field].trim() ? 1 : 0), 0), 0)
    + snapshot.profile.colors.reduce((count, color) => count + Number(Boolean(color.role.trim())) + Number(Boolean(color.value.trim())) + Number(Boolean(color.usage.trim())), 0)
    + snapshot.profile.typography.reduce((count, type) => count + Number(Boolean(type.role.trim())) + Number(Boolean(type.family.trim())) + Number(Boolean(type.weight.trim())) + Number(Boolean(type.usage.trim())), 0)
  return { decisions: populated, missing }
}

export function assessDesignProfileReadiness(input: DesignProfileSnapshot): DesignProfileReadiness {
  const snapshot = snapshotDesignProfile(input)
  const profile = snapshot.profile
  const { decisions, missing } = profileCompleteness(snapshot)
  const reviewed = !snapshot.draft && snapshot.reviewedRevision === snapshot.brandRevision
  const details = [
    `Brand revision ${snapshot.brandRevision}${reviewed ? " is internally reviewed." : " has not completed internal review."}`,
    decisions ? `${decisions} non-empty client profile values are recorded.` : "No client-authored profile decisions are recorded.",
    ...(missing.length ? [`${missing.length} profile fields remain blank; they are unresolved and must be confirmed or deliberately left open.`, ...missing.map(field => `${field}: not recorded.`)] : []),
    ...profile.unresolved.map(item => `${item.topic || "Unresolved decision"}: ${item.question || "Question not recorded."}`),
  ]
  const status = reviewed && decisions > 0 && missing.length === 0 && profile.unresolved.length === 0 ? "pass" : "warn"
  const summary = status === "pass"
    ? `Brand revision ${snapshot.brandRevision} is internally reviewed with all profile fields recorded and no explicit unresolved decisions.`
    : `Brand revision ${snapshot.brandRevision} needs review of its captured profile state.`
  return {
    status,
    summary,
    evidence: "This check reads profile revision, internal review state and recorded open decisions. It does not assess visual fidelity, client approval or production readiness. Blank profile fields remain unresolved.",
    details,
  }
}

export interface DesignProfileExportValues {
  brandName: string
  colors: Readonly<Record<string, string>>
  typography: Readonly<Record<string, string>>
}

export interface DesignProfileReconciliation {
  status: "pass" | "warn"
  details: readonly string[]
}

function normalizeRole(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[^a-z0-9]+/g, "").trim()
}

const colorRoleAliases: Readonly<Record<string, string>> = {
  ink: "ink", primaryink: "ink", text: "ink", textcolor: "ink",
  paper: "paper", background: "paper", backgroundcolor: "paper",
  accent: "accent", brandaccent: "accent",
  mist: "mist", flour: "flour", kiln: "kiln", leaf: "leaf", honey: "honey",
}

function normalizedFamily(value: string): string {
  return value.split(",")[0].replace(/[\"']/g, "").trim().toLowerCase()
}

export function reconcileDesignProfileExport(input: DesignProfileSnapshot, exported: DesignProfileExportValues): DesignProfileReconciliation {
  const snapshot = snapshotDesignProfile(input)
  const details: string[] = []
  if (snapshot.brandName.trim() && exported.brandName.trim() && snapshot.brandName.normalize("NFC").trim() !== exported.brandName.normalize("NFC").trim()) {
    details.push(`Profile brand name “${snapshot.brandName}” differs from exported brand name “${exported.brandName}”.`)
  }
  const exportedColors = new Map(Object.entries(exported.colors).map(([key, value]) => [normalizeRole(key), { key, value: value.toLowerCase() }]))
  for (const color of snapshot.profile.colors) {
    const role = colorRoleAliases[normalizeRole(color.role)]
    const current = role ? exportedColors.get(normalizeRole(role)) : undefined
    if (current && color.value && color.value.toLowerCase() !== current.value) {
      details.push(`Profile color “${color.role}” (${color.value}) differs from exported ${current.key} (${current.value}); update or reconcile generated artwork before handoff.`)
    }
  }
  const exportedTypography = new Map(Object.entries(exported.typography).map(([key, value]) => [normalizeRole(key), value]))
  for (const type of snapshot.profile.typography) {
    const role = normalizeRole(type.role)
    const aliases: Readonly<Record<string, string>> = { display: "display", heading: "display", primary: "display", utility: "utility", body: "utility", text: "utility", supporting: "utility" }
    const token = aliases[role]
    const current = token ? exportedTypography.get(token) : undefined
    if (current && type.family.trim() && normalizedFamily(type.family) !== normalizedFamily(current)) {
      details.push(`Profile typeface “${type.role}” uses ${type.family}; exported ${token} type uses ${current}. Reconcile generated artwork before handoff.`)
    }
  }
  return { status: details.length ? "warn" : "pass", details }
}

type ProfileSection = { key: keyof BrandDesignProfile; title: string; fields?: readonly string[] }

const sections: readonly ProfileSection[] = [
  { key: "strategy", title: "Strategy", fields: ["purpose", "positioning", "audience", "differentiation"] },
  { key: "voice", title: "Voice", fields: ["personality", "writing", "terminology"] },
  { key: "logo", title: "Logo usage", fields: ["usage", "clearSpace", "minimumSize", "restrictions"] },
  { key: "composition", title: "Composition", fields: ["layout", "spacing", "shapes", "motion"] },
  { key: "imagery", title: "Imagery", fields: ["direction", "subjects", "restrictions"] },
  { key: "website", title: "Website", fields: ["structure", "interaction", "accessibility"] },
  { key: "store", title: "Store", fields: ["catalog", "productPages", "checkout"] },
  { key: "production", title: "Production", fields: ["print", "digital", "delivery"] },
  { key: "colors", title: "Semantic colors" },
  { key: "typography", title: "Typography" },
  { key: "sources", title: "Sources and provenance" },
  { key: "unresolved", title: "Unresolved decisions" },
]

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\"/g, "&quot;").replace(/'/g, "&#39;")
}

function escapeMarkdown(value: string): string {
  return escapeHtml(value).replace(/([\`*_{}[\]#+.!|])/g, "\\$1").replace(/\r?\n/g, "<br>")
}

function display(value: string): string {
  return value.length ? value : "[Unresolved / not recorded]"
}

function fieldName(key: string): string {
  return key.replace(/[A-Z]/g, letter => " " + letter.toLowerCase())
}

function fieldLabel(key: string): string {
  return fieldName(key).replace(/^[a-z]/, initial => initial.toUpperCase())
}

function sectionHtml(profile: BrandDesignProfile, section: ProfileSection): string {
  const value = profile[section.key]
  if (section.fields && !Array.isArray(value)) {
    const record = value as Readonly<Record<string, string>>
    return `<section><h2>${escapeHtml(section.title)}</h2><dl>${section.fields.map(field => `<dt>${escapeHtml(fieldLabel(field))}</dt><dd dir="auto">${escapeHtml(display(String(record[field] ?? "")))}</dd>`).join("")}</dl></section>`
  }
  if (Array.isArray(value)) {
    const rows = value.length ? value.map(entry => `<li dir="auto">${Object.entries(entry).map(([key, entryValue]) => `<strong>${escapeHtml(fieldLabel(key))}:</strong> ${escapeHtml(display(String(entryValue)))}`).join(" · ")}</li>`).join("") : `<li>${escapeHtml(display(""))}</li>`
    return `<section><h2>${escapeHtml(section.title)}</h2><ul>${rows}</ul></section>`
  }
  return ""
}

function sectionMarkdown(profile: BrandDesignProfile, section: ProfileSection): string {
  const value = profile[section.key]
  if (section.fields && !Array.isArray(value)) {
    const record = value as Readonly<Record<string, string>>
    return `## ${section.title}\n\n${section.fields.map(field => `- **${fieldLabel(field)}:** ${escapeMarkdown(display(String(record[field] ?? "")))}`).join("\n")}`
  }
  if (Array.isArray(value)) {
    const rows = value.length ? value.map(entry => `- ${Object.entries(entry).map(([key, entryValue]) => `**${fieldLabel(key)}:** ${escapeMarkdown(display(String(entryValue)))}`).join(" · ")}`).join("\n") : `- ${escapeMarkdown(display(""))}`
    return `## ${section.title}\n\n${rows}`
  }
  return ""
}

function metadataLines(snapshot: DesignProfileSnapshot): { markdown: string; html: string } {
  const internalStatus = snapshot.draft ? "Draft — internal review pending" : snapshot.reviewedRevision === snapshot.brandRevision ? "Internally reviewed" : "Draft — internal review pending"
  return {
    markdown: [
      `- **Project:** ${escapeMarkdown(snapshot.projectId)}`,
      `- **Brand:** ${escapeMarkdown(display(snapshot.brandName))}`,
      `- **Brand revision:** ${snapshot.brandRevision}`,
      `- **Export state:** ${escapeMarkdown(internalStatus)}`,
      `- **Client approval:** ${escapeMarkdown("Not recorded by this export")}`,
    ].join("\n"),
    html: `<dl><dt>Project</dt><dd>${escapeHtml(snapshot.projectId)}</dd><dt>Brand</dt><dd dir="auto">${escapeHtml(display(snapshot.brandName))}</dd><dt>Brand revision</dt><dd>${snapshot.brandRevision}</dd><dt>Export state</dt><dd>${escapeHtml(internalStatus)}</dd><dt>Client approval</dt><dd>${escapeHtml("Not recorded by this export")}</dd></dl>`,
  }
}

export function buildDesignProfileDocuments(input: DesignProfileSnapshot): { markdown: string; json: string; guidelinesHtml: string; guidelinesSectionsHtml: string } {
  const snapshot = snapshotDesignProfile(input)
  const metadata = metadataLines(snapshot)
  const markdownSections = sections.map(section => sectionMarkdown(snapshot.profile, section)).filter(Boolean).join("\n\n")
  const guidelinesSectionsHtml = sections.map(section => sectionHtml(snapshot.profile, section)).join("")
  const authorityMarkdown = "## Recorded profile decisions are the implementation source of truth\n\nClient-authored decisions in this profile are authoritative for implementation. Generated recipe colors, type scales, clear-space examples and application concepts are working suggestions; follow a recorded profile decision when they differ. Blank profile fields remain unresolved and must not be filled from a recipe without review."
  const authorityHtml = "<section><h2>Recorded profile decisions are the implementation source of truth</h2><p>Client-authored decisions in this profile are authoritative for implementation. Generated recipe colors, type scales, clear-space examples and application concepts are working suggestions; follow a recorded profile decision when they differ. Blank profile fields remain unresolved and must not be filled from a recipe without review.</p></section>"
  const markdown = [
    "# Client design profile",
    "",
    "This implementation-ready profile is a captured BrandKit revision. It records internal review state and does not record client approval. Blank decisions remain unresolved.",
    "",
    metadata.markdown,
    "",
    authorityMarkdown,
    "",
    markdownSections,
    "",
    "## Delivery boundary",
    "",
    "Use the editable BrandKit sources and approved assets for production. Confirm rights, print specifications and client approval in the existing review workflow before delivery.",
    "",
  ].join("\n")
  const json = JSON.stringify({ formatVersion: 1, file: "design-profile.json", snapshot }, null, 2)
  const guidelinesHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(display(snapshot.brandName))} — design profile</title><style>body{font:16px/1.6 system-ui,sans-serif;color:#172126;background:#f4f6f2;margin:0}.page{max-width:960px;margin:0 auto;padding:48px}section{margin:32px 0;padding-top:16px;border-top:1px solid #cad3d3}dt{font-weight:700;margin-top:12px}dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}li{margin:8px 0;overflow-wrap:anywhere}@media(max-width:700px){.page{padding:24px}}@media print{.page{padding:0;max-width:none}}</style></head><body><main class="page"><header><p>CLIENT DESIGN PROFILE</p><h1 dir="auto">${escapeHtml(display(snapshot.brandName))}</h1>${metadata.html}</header>${authorityHtml}${guidelinesSectionsHtml}<section><h2>Delivery boundary</h2><p>Use the editable BrandKit sources and approved assets for production. Confirm rights, print specifications and client approval in the existing review workflow before delivery.</p></section></main></body></html>`
  return { markdown, json, guidelinesHtml, guidelinesSectionsHtml: authorityHtml + guidelinesSectionsHtml }
}

export const BRAND_DESIGN_PROFILE_LIMITS = Object.freeze({ maxBytes: MAX_PROFILE_BYTES, maxColors: 16, maxTypographyRoles: 8, maxSources: 24, maxUnresolved: 24 })
