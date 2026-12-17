import { hasIdentityTextContent, identityCanvasElementBounds, identityCanvasReturnPosition, type IdentityCanvasElement } from "./brand-identity-canvas"
import { FONTS, UTILITY_FONT, type IdentityKit, type IdentityRecipe } from "./brand-identity-kit"
import { assessDesignProfileReadiness, reconcileDesignProfileExport, type DesignProfileSnapshot } from "./brand-design-profile"
import { snapshotIdentityStudySources } from "./brand-identity-study"
import { IDENTITY_REFERENCE_TEMPLATES, identityReferenceTemplate, identityReferenceTemplateCanvasId, identityReferenceTemplateLayouts } from "./brand-reference-templates"

export type IdentityPreflightStatus = "pass" | "warn" | "fail" | "unmeasured"
export type IdentityPreflightCategory = "recipe" | "contrast" | "signature" | "canvas" | "typography" | "assets" | "profile"

export interface IdentityReviewTarget {
  canvasId: string
  elementId: string
  label: string
  hint: string
}

export interface IdentityPreflightCheck {
  id: string
  category: IdentityPreflightCategory
  status: IdentityPreflightStatus
  title: string
  summary: string
  evidence?: string
  details?: readonly string[]
  targets?: readonly IdentityReviewTarget[]
}

export interface IdentityPreflightReport {
  version: 1
  generatedAt: string
  name: string
  status: IdentityPreflightStatus
  counts: { pass: number; warn: number; fail: number; unmeasured: number }
  checks: readonly IdentityPreflightCheck[]
}

const REQUIRED_RECIPE_FIELDS: readonly (keyof Pick<IdentityRecipe, "name" | "tagline" | "industry" | "audience" | "headline">)[] = ["name", "tagline", "industry", "audience", "headline"]
const HEX = /^#[0-9a-f]{6}$/i

function clean(value: string): string { return value.replace(/\s+/gu, " ").trim() }
function rgb(color: string): [number, number, number] {
  return [1, 3, 5].map(index => Number.parseInt(color.slice(index, index + 2), 16)) as [number, number, number]
}
function luminance(color: string): number {
  const channels = rgb(color).map(channel => channel / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
  return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722
}
export function identityContrastRatio(first: string, second: string): number {
  if (!HEX.test(first) || !HEX.test(second)) return Number.NaN
  const values = [luminance(first), luminance(second)].sort((a, b) => b - a)
  return (values[0] + .05) / (values[1] + .05)
}
function statusFromContrast(ratio: number): IdentityPreflightStatus {
  if (!Number.isFinite(ratio)) return "unmeasured"
  return ratio >= 4.5 ? "pass" : ratio >= 3 ? "warn" : "fail"
}
function detailsForStatus(status: IdentityPreflightStatus): string {
  if (status === "pass") return "Meets the 4.5:1 normal-text threshold."
  if (status === "warn") return "Meets the 3:1 large-text threshold only; avoid small text."
  if (status === "fail") return "Below 3:1; do not use this pair for text."
  return "No reliable flat-color measurement is available."
}
function elements(kit: IdentityKit): Array<{ page: string; element: IdentityCanvasElement }> {
  const pages = [
    ...kit.scenes.map(page => ({ page: page.id, elements: page.elements })),
    ...kit.logos.map(page => ({ page: page.id, elements: page.elements })),
    ...kit.mockups.flatMap(mockup => mockup.faces.map(face => ({ page: face.canvasId, elements: face.elements }))),
  ]
  return pages.flatMap(page => page.elements.map(element => ({ page: page.page, element })))
}
function checkRequiredRecipeFields(recipe: IdentityRecipe): IdentityPreflightCheck {
  const missing = REQUIRED_RECIPE_FIELDS.filter(field => !clean(String(recipe[field] ?? "")))
  return { id: "recipe-required-fields", category: "recipe", status: missing.length ? "fail" : "pass", title: "Required identity copy", summary: missing.length ? `Missing ${missing.join(", ")}.` : "Name, tagline, industry, audience and headline are present.", evidence: missing.length ? undefined : REQUIRED_RECIPE_FIELDS.join(", ") }
}
function checkPalette(recipe: IdentityRecipe): IdentityPreflightCheck[] {
  const colors = [{ id: "ink-paper", label: "Ink / Paper", first: recipe.ink, second: recipe.paper }, { id: "ink-mist", label: "Ink / Mist", first: recipe.ink, second: mix(recipe.paper, recipe.ink, .16) }, { id: "accent-paper", label: "Accent / Paper", first: recipe.accent, second: recipe.paper }, { id: "accent-ink", label: "Accent / Ink", first: recipe.accent, second: recipe.ink }]
  return colors.map(item => {
    const ratio = identityContrastRatio(item.first, item.second)
    // Accent fields are bounded atmosphere and campaign emphasis in the kit,
    // not an approved default text pair. Keep this actionable without making
    // every default direction look production-blocked.
    const belowLargeText = item.id === "accent-paper" && Number.isFinite(ratio) && ratio < 3
    const status = belowLargeText ? "warn" : statusFromContrast(ratio)
    const evidence = belowLargeText ? "This pair is below 3:1 and is unsuitable for text at any size. Keep it to decorative color fields or adjust the colors before using it as text." : detailsForStatus(status)
    return { id: `contrast-${item.id}`, category: "contrast", status, title: `${item.label} contrast`, summary: Number.isFinite(ratio) ? `${ratio.toFixed(2)}:1` : "Unable to measure invalid color values.", evidence }
  })
}
function mix(first: string, second: string, amount: number): string {
  if (!HEX.test(first) || !HEX.test(second)) return ""
  return `#${[1, 3, 5].map(index => Math.round(Number.parseInt(first.slice(index, index + 2), 16) * (1 - amount) + Number.parseInt(second.slice(index, index + 2), 16) * amount).toString(16).padStart(2, "0")).join("")}`
}
function checkSignature(kit: IdentityKit): IdentityPreflightCheck[] {
  if (kit.identityStudy) return [
    { id: "signature-clear-space", category: "signature", status: "unmeasured", title: "Authored-master clear space", summary: "The authored masters do not establish an approved clear-space rule.", evidence: "No construction geometry or clear-space measurement is inferred from imported paths." },
    { id: "signature-minimum-size", category: "signature", status: "unmeasured", title: "Authored-master minimum size", summary: "Minimum sizes require review for the symbol, wordmark and lockup.", evidence: "Each complete master is preserved. No destination-size or physical legibility measurement is performed here." },
  ]
  const usage = kit.scenes.find(scene => scene.id === "06-mark-usage")
  const generated = !kit.originalLogo
  const clearSpace = usage?.svg.includes("CLEAR SPACE / ¼ SYMBOL HEIGHT") && usage.svg.includes('stroke-dasharray="5 6"')
  const clearCheck: IdentityPreflightCheck = generated
    ? { id: "signature-clear-space", category: "signature", status: clearSpace ? "pass" : "fail", title: "Clear-space rule", summary: clearSpace ? "The generated mark includes the proposed one-quarter symbol-height guide." : "The generated mark is missing its clear-space guide.", evidence: clearSpace ? "Guide annotation and dashed boundary were found in 06-mark-usage.svg." : "The expected guide annotation or dashed boundary was not found in 06-mark-usage.svg." }
    : { id: "signature-clear-space", category: "signature", status: "unmeasured", title: "Supplied-logo clear space", summary: "The supplied logo’s clear-space rule must be confirmed with its designer.", evidence: "The original asset is preserved without extracting or recoloring its geometry." }
  const minimum: IdentityPreflightCheck = generated
    ? { id: "signature-minimum-size", category: "signature", status: "warn", title: "Minimum size", summary: "A 24 px digital starting point is documented; physical and destination-size legibility still need review.", evidence: "Guidelines state a 24 px digital starting point; no raster/device measurement is performed here." }
    : { id: "signature-minimum-size", category: "signature", status: "unmeasured", title: "Supplied-logo minimum size", summary: "Minimum size is unmeasured for the supplied artwork.", evidence: "Review the original asset at intended digital and physical sizes." }
  return [clearCheck, minimum]
}
function checkCanvasEdits(kit: IdentityKit): IdentityPreflightCheck {
  const available = new Set(elements(kit).map(item => `${item.page}/${item.element.id}`))
  const selectedTemplate = identityReferenceTemplate(kit.recipe.referenceTemplateId)
  const activeCanvasId = selectedTemplate ? identityReferenceTemplateCanvasId(selectedTemplate, kit.recipe.referenceTemplateVersion ?? 1) : undefined
  const inactiveTemplates = new Set(IDENTITY_REFERENCE_TEMPLATES.flatMap(template => identityReferenceTemplateLayouts(template)
    .map(layout => identityReferenceTemplateCanvasId(template, layout.version))
    .filter(canvasId => canvasId !== activeCanvasId)))
  const retained = Object.entries(kit.recipe.canvasEdits || {}).filter(([canvasId]) => inactiveTemplates.has(canvasId)).reduce((count, [, edits]) => count + Object.keys(edits).length, 0)
  const staleEdits = Object.entries(kit.recipe.canvasEdits || {}).flatMap(([canvasId, edits]) => Object.keys(edits)
    .filter(() => !inactiveTemplates.has(canvasId))
    .filter(elementId => !available.has(`${canvasId}/${elementId}`))
    .map(elementId => `${canvasId}/${elementId}`))
  return { id: "canvas-edit-integrity", category: "canvas", status: staleEdits.length ? "warn" : "pass", title: "Saved canvas edits", summary: staleEdits.length ? `${staleEdits.length} saved edit${staleEdits.length === 1 ? "" : "s"} target a canvas element that is not in this kit.` : retained ? `Active canvas edits match this kit; ${retained} edit${retained === 1 ? " is" : "s are"} retained for other reference templates.` : "All saved canvas edits point to an element in this kit.", details: staleEdits.length ? staleEdits : undefined, evidence: staleEdits.length ? "These edits are currently ignored. Reopen the matching application assets or reset the stale canvas edits." : "Editable background, image, shape, artwork and text changes are included in the matching canvas. Inactive reference-template edits restore when that template is selected." }
}
function checkCanvasVisibility(kit: IdentityKit): IdentityPreflightCheck {
  const pages = [
    ...kit.scenes,
    ...kit.logos,
    ...kit.mockups.flatMap(mockup => mockup.faces.map(face => ({ ...face, id: face.canvasId }))),
  ]
  const outside: string[] = []
  const targets: IdentityReviewTarget[] = []
  let checked = 0
  for (const page of pages) for (const element of page.elements) {
    if (element.hidden || element.background || element.kind === "shape" || (element.kind === "text" && !hasIdentityTextContent(element.text))) continue
    const patch = kit.recipe.canvasEdits?.[page.id]?.[element.id]
    if (!patch || ((patch.dx ?? 0) === 0 && (patch.dy ?? 0) === 0 && (patch.scale ?? 1) === 1)) continue
    checked += 1
    if (!identityCanvasReturnPosition(page, element, patch)) continue
    const bounds = identityCanvasElementBounds(element, patch)
    targets.push({ canvasId: page.id, elementId: element.id, label: `${page.title} · ${element.label}`, hint: "This layer is off the page. Choose Bring onto page to keep your other edits." })
    outside.push(`${page.title} (${page.id}) / ${element.label} (${element.id}): x=${bounds.x}, y=${bounds.y}, width=${bounds.width}, height=${bounds.height}; page ${page.width} × ${page.height}.`)
  }
  return {
    id: "canvas-visibility",
    category: "canvas",
    status: outside.length ? "warn" : "pass",
    title: "Edited content visibility",
    summary: outside.length
      ? `${outside.length} moved or resized content element${outside.length === 1 ? " has bounds entirely outside its page" : "s have bounds entirely outside their pages"}.`
      : checked ? `${checked} edited content element${checked === 1 ? " retains" : "s retain"} positive-area overlap with ${checked === 1 ? "its page" : "their pages"}.` : "No visible text, image or artwork has a non-default position or scale edit to check.",
    details: outside.length ? outside : undefined,
    targets: targets.length ? targets : undefined,
    evidence: `${outside.length ? "Bring onto page restores only the displaced axes. Reset selected element discards all changes to that layer. " : ""}Checks descriptor bounds for explicit position and scale edits only. Overlap does not prove painted-pixel visibility, internal clipping, legibility or print readiness.`,
  }
}
function checkPrintSpace(kit: IdentityKit): IdentityPreflightCheck[] {
  const targets: IdentityReviewTarget[] = []
  for (const mockup of kit.mockups) for (const face of mockup.faces) {
    if (!face.limitedPrintArea) continue
    const content = face.elements.filter(element => !element.hidden && !element.background && element.kind !== "shape" && (element.kind !== "text" || hasIdentityTextContent(element.text)))
    const target = content.find(element => element.kind === "text") ?? content[0]
    if (target) targets.push({
      canvasId: face.canvasId, elementId: target.id, label: `${mockup.title} · ${face.title} · ${target.label}`,
      hint: "Check the photograph. Move important details to a more visible surface or choose another scene.",
    })
  }
  return targets.length ? [{
    id: "limited-print-area", category: "canvas", status: "warn", title: "Limited print space",
    summary: "Only a narrow or interrupted area is visible in the photograph. Some artwork may be hidden.",
    evidence: "The sampled print mask has no clear rectangle spanning at least one eighth of both dimensions. The full SVG stays editable.",
    details: targets.map(target => target.label), targets,
  }] : []
}

function checkTextFitting(kit: IdentityKit): IdentityPreflightCheck {
  const details: string[] = []
  const targets: IdentityReviewTarget[] = []
  let measured = 0, missing = 0, warnings = 0
  const pages = [...kit.scenes, ...kit.logos, ...kit.mockups.flatMap(mockup => mockup.faces.map(face => ({ ...face, id: face.canvasId })))]
  for (const page of pages) for (const element of page.elements) {
    if (element.kind !== "text" || element.hidden || !hasIdentityTextContent(element.text)) continue
    const fit = element.textFit, nominal = element.fontSize
    const address = `${page.title} (${page.id}) / ${element.label} (${element.id})`
    if (!fit || !nominal || !Number.isFinite(nominal) || nominal <= 0 || ![fit.fontSize, fit.lineCount, fit.lineBoxHeight, fit.availableHeight].every(Number.isFinite) || fit.fontSize < 0 || fit.lineCount < 1 || fit.lineBoxHeight <= 0 || fit.availableHeight <= 0) {
      missing += 1
      targets.push({ canvasId: page.id, elementId: element.id, label: `${page.title} · ${element.label}`, hint: "Size unavailable. Check the text on the canvas." })
      details.push(`${address}: fitted text size is unmeasured.`)
      continue
    }
    measured += 1
    const shrunk = fit.fontSize < nominal * .5
    const overflow = !fit.fitsHeight
    if (!shrunk && !overflow) continue
    warnings += 1
    targets.push({
      canvasId: page.id, elementId: element.id, label: `${page.title} · ${element.label}`,
      hint: overflow ? "The text exceeds its available height. Try shorter copy." : `Text shrank from ${nominal} to ${fit.fontSize} units. Try shorter copy.`,
    })
    details.push(`${address}: fitted size ${fit.fontSize} from template ${nominal} canvas units (${(fit.fontSize / nominal * 100).toFixed(1)}%); ${fit.lineCount} lines, modeled line-box height ${fit.lineBoxHeight.toFixed(2)} of ${fit.availableHeight.toFixed(2)} canvas units.${shrunk ? " Reduced below 50% of the template size." : ""}${overflow ? " Still exceeds the height budget." : ""}`)
  }
  return {
    id: "typography-fitting", category: "typography",
    status: warnings ? "warn" : missing ? "unmeasured" : "pass",
    title: "Text fitting",
    summary: warnings ? `${warnings} text element${warnings === 1 ? " needs" : "s need"} fitting review.${missing ? ` ${missing} additional measurement${missing === 1 ? " is" : "s are"} unavailable.` : ""}` : missing ? `${missing} visible text element${missing === 1 ? " has" : "s have"} no fitted-size measurement.` : measured ? `${measured} visible text element${measured === 1 ? " retains" : "s retain"} at least half the template size and ${measured === 1 ? "meets" : "meet"} the modeled height budget.` : "No visible editable text to check.",
    details: details.length ? details : undefined,
    targets: targets.length ? targets : undefined,
    evidence: `${warnings ? "Use the Element selector to edit the listed text or Reset selected element to restore it. " : ""}Sizes are SVG canvas units. The 50% threshold reviews relative automatic shrinking before user-applied outer scale. Height uses the renderer's conservative line-count × fitted-size × 1.3 policy, not painted glyph bounds. Atomic artwork, inner clipping, destination-size legibility and print readiness are unmeasured. No artwork is changed.`,
  }
}
function checkTypography(kit: IdentityKit): IdentityPreflightCheck {
  if (!kit.typography) return { id: "typography-coverage", category: "typography", status: "unmeasured", title: "Font and glyph coverage", summary: "System fallback fonts are in use; portable glyph coverage is unmeasured.", evidence: "No verified board font session is attached to this kit." }
  const missing: string[] = []
  for (const item of elements(kit)) {
    if (item.element.kind !== "text" || item.element.hidden || !item.element.font) continue
    const chars = kit.typography.missing(item.element.font, item.element.text || "")
    if (chars.length) missing.push(`${item.page} / ${item.element.label}: ${chars.map(character => `U+${character.codePointAt(0)?.toString(16).toUpperCase().padStart(4, "0")}`).join(", ")}`)
  }
  const primary = kit.typography.font("primary")?.cssFamily || ""
  const supporting = kit.typography.font("supporting")?.cssFamily || ""
  const guidelineCopy: readonly [string, string, string][] = [
    ["Identity name", primary, kit.recipe.name],
    ["Brand line", supporting, kit.recipe.tagline],
    ["Industry", supporting, kit.recipe.industry],
    ["Audience", supporting, kit.recipe.audience],
    ["Campaign headline", supporting, kit.recipe.headline],
  ]
  for (const [label, family, text] of guidelineCopy) {
    const chars = kit.typography.missing(family, text)
    if (chars.length) missing.push(`Guidelines / ${label}: ${chars.map(character => `U+${character.codePointAt(0)?.toString(16).toUpperCase().padStart(4, "0")}`).join(", ")}`)
  }
  return { id: "typography-coverage", category: "typography", status: missing.length ? "fail" : "pass", title: "Font and glyph coverage", summary: missing.length ? `${missing.length} text element${missing.length === 1 ? "" : "s"} contain missing glyphs.` : "All visible selected-font text has glyph coverage.", details: missing.length ? missing : undefined, evidence: missing.length ? "Select a font with the reported glyphs or use a system typeface." : "Unicode cmap coverage was checked for visible selected-font text." }
}
function checkImageContrast(kit: IdentityKit): IdentityPreflightCheck {
  if (kit.identityStudy) return { id: "contrast-supplied-images", category: "assets", status: "unmeasured", title: "Authored-master image contrast", summary: "Authored colors and photographic applications need visual contrast review.", evidence: "Declared variant backgrounds select the supplied artwork; they do not prove contrast within imported SVG paths or photographed materials." }
  const suppliedCount = (kit.originalLogo ? 1 : 0) + (kit.applications?.length || 0)
  return suppliedCount ? { id: "contrast-supplied-images", category: "assets", status: "unmeasured", title: "Supplied-image contrast", summary: `${suppliedCount} supplied image asset${suppliedCount === 1 ? "" : "s"} need visual contrast review on each background.`, evidence: "Flat palette ratios do not measure colors inside raster or vector image assets." } : { id: "contrast-supplied-images", category: "assets", status: "pass", title: "Supplied-image contrast", summary: "No supplied image assets require a separate image-background contrast review." }
}
function checkIdentityStudy(kit: IdentityKit): IdentityPreflightCheck[] {
  if (!kit.identityStudy) return []
  const { study } = snapshotIdentityStudySources(kit.identityStudy, kit.recipe.name.trim())
  const pages = [...kit.scenes, ...kit.logos, ...kit.mockups.flatMap(mockup => mockup.faces.map(face => ({ ...face, id: face.canvasId })))]
  const plates = pages.flatMap(page => [...page.svg.matchAll(/data-identity-study-plate="([^"]+)"/g)].map(([, ground]) => `${page.id}: ${ground}`))
  const painted = Object.values(kit.recipe.canvasEdits || {}).some(page => Object.values(page).some(edit => edit.fill))
  return [
    { id: "identity-study-source", category: "assets", status: "pass", title: "Authored identity masters", summary: `${study.name}: separate symbol, wordmark and horizontal lockup originals are attached.`, evidence: "The prepared source session verified every original's size, SHA-256 and SVG safety before loading. Original bytes remain separate from sanitized render documents." },
    { id: "identity-study-backgrounds", category: "assets", status: plates.length || painted ? "warn" : "pass", title: "Authored-master backgrounds", summary: plates.length ? `${plates.length} placement${plates.length === 1 ? " uses" : "s use"} the primary background as a bounded plate.` : painted ? "Canvas color edits require a fresh review of authored-master backgrounds." : "Every authored placement uses a declared variant background.", details: [...new Set(plates), ...(painted ? ["Canvas color edits may change the actual ground after variant selection; inspect each edited placement."] : [])], evidence: "Variants are selected only by an exact, case-insensitive HEX background match. An unmatched ground never recolors a master or fabricates a reverse variant." },
  ]
}
function checkAssets(kit: IdentityKit): IdentityPreflightCheck {
  const missing = [...kit.scenes, ...kit.logos].filter(item => !item.svg || !item.filename).map(item => item.id)
  return { id: "asset-integrity", category: "assets", status: missing.length ? "fail" : "pass", title: "Identity SVG content", summary: missing.length ? `Missing SVG content or filename for ${missing.join(", ")}.` : `${kit.scenes.length} scenes and ${kit.logos.length} logo variants have non-empty SVG content and filenames.`, evidence: missing.length ? undefined : "This presence check does not parse SVG markup or verify the ZIP archive." }
}

function checkDesignProfile(snapshot: DesignProfileSnapshot): IdentityPreflightCheck {
  const readiness = assessDesignProfileReadiness(snapshot)
  return { id: "client-design-profile", category: "profile", status: readiness.status, title: "Captured client design profile", summary: readiness.summary, evidence: readiness.evidence, details: readiness.details }
}

function checkProfileLogoGuidance(snapshot: DesignProfileSnapshot): IdentityPreflightCheck {
  const logo = snapshot.profile.logo
  const fields = [
    ["Usage", logo.usage],
    ["Clear space", logo.clearSpace],
    ["Minimum size", logo.minimumSize],
    ["Restrictions", logo.restrictions],
  ] as const
  const recorded = fields.filter(([, value]) => value.trim()).length
  return {
    id: "profile-logo-guidance",
    category: "profile",
    status: recorded ? "warn" : "unmeasured",
    title: recorded ? "Profile logo rules need artwork review" : "Logo rules remain unresolved",
    summary: recorded
      ? "Recorded logo rules are included in the handoff, but existing artwork has not been checked or adapted against them."
      : "No client logo rules are recorded; leave these decisions unresolved until reviewed.",
    evidence: "This report preserves the profile text. It does not mechanically enforce logo usage, measure clear space or minimum size, or inspect placements against restrictions.",
    details: fields.map(([label, value]) => `${label}: ${value.trim() || "not recorded; remains unresolved"}`),
  }
}

function checkProfileExportReconciliation(kit: IdentityKit, snapshot: DesignProfileSnapshot): IdentityPreflightCheck {
  const recipe = kit.recipe
  const colors = { ink: recipe.ink, paper: recipe.paper, accent: recipe.accent, mist: mix(recipe.paper, recipe.ink, .16) }
  const typography = { display: kit.typography?.font("primary")?.cssFamily || FONTS[recipe.typeface], utility: kit.typography?.font("supporting")?.cssFamily || UTILITY_FONT }
  const reconciliation = reconcileDesignProfileExport(snapshot, { brandName: recipe.name, colors, typography })
  return {
    id: "profile-export-reconciliation",
    category: "profile",
    status: reconciliation.status,
    title: "Profile versus generated identity",
    summary: reconciliation.details.length ? "Some recorded profile decisions differ from the values in this identity export. Reconcile the generated assets before handoff." : "No supported brand-name, color-role or type-role conflicts were found.",
    evidence: "This compares the brand name and recognized semantic color and typography roles with the generated identity recipe. It does not automatically rewrite artwork or assess unrecognized role names.",
    details: reconciliation.details,
  }
}

export function buildIdentityPreflight(kit: IdentityKit, generatedAt = new Date().toISOString(), designProfile?: DesignProfileSnapshot): IdentityPreflightReport {
  const checks = [checkRequiredRecipeFields(kit.recipe), ...checkPalette(kit.recipe), ...checkSignature(kit), checkCanvasEdits(kit), checkCanvasVisibility(kit), ...checkPrintSpace(kit), checkTextFitting(kit), checkTypography(kit), checkImageContrast(kit), checkAssets(kit), ...checkIdentityStudy(kit), ...(designProfile ? [checkDesignProfile(designProfile), checkProfileLogoGuidance(designProfile), checkProfileExportReconciliation(kit, designProfile)] : [])]
  const counts = { pass: 0, warn: 0, fail: 0, unmeasured: 0 }
  for (const check of checks) counts[check.status] += 1
  const status: IdentityPreflightStatus = counts.fail ? "fail" : counts.warn || counts.unmeasured ? "warn" : "pass"
  return { version: 1, generatedAt, name: kit.recipe.name, status, counts, checks }
}

function html(value: string): string { return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;") }
export function identityPreflightHtml(report: IdentityPreflightReport): string {
  const rows = report.checks.map(check => `<tr><td><code>${html(check.id)}</code></td><td>${html(check.category)}</td><td class="${check.status}">${html(check.status)}</td><td><strong>${html(check.title)}</strong><br>${html(check.summary)}${check.evidence ? `<br><small>${html(check.evidence)}</small>` : ""}${check.details?.length ? `<ul>${check.details.map(detail => `<li>${html(detail)}</li>`).join("")}</ul>` : ""}</td></tr>`).join("")
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${html(report.name)} — BrandKit preflight</title><style>body{margin:0;padding:32px;background:#eef0ed;color:#1d2321;font:16px/1.5 Arial,Helvetica,sans-serif}.page{max-width:1100px;margin:auto;padding:40px;background:#fff}h1{margin:0 0 8px}p{max-width:80ch}table{width:100%;border-collapse:collapse}th,td{padding:12px 10px;border-bottom:1px solid #d7dbd5;text-align:left;vertical-align:top}th{font-size:12px;letter-spacing:.08em;text-transform:uppercase}.pass{color:#246b3c}.warn,.unmeasured{color:#9a5b00}.fail{color:#a72525}small{color:#515b55}ul{margin:8px 0 0;padding-left:18px}@media print{body{padding:0;background:#fff}.page{padding:0}}</style></head><body><main class="page"><p>BRAND IDENTITY / PREFLIGHT REPORT</p><h1>${html(report.name)}</h1><p>Status: <strong class="${report.status}">${html(report.status)}</strong> · ${report.counts.pass} pass · ${report.counts.warn} warn · ${report.counts.fail} fail · ${report.counts.unmeasured} unmeasured</p><p>Generated ${html(report.generatedAt)}. Flat palette ratios are calculated in sRGB; supplied image colors and destination-size legibility require review.</p><table><thead><tr><th>Check</th><th>Category</th><th>Status</th><th>Result</th></tr></thead><tbody>${rows}</tbody></table></main></body></html>`
}
