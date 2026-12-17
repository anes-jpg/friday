import { z } from "zod"
import { brandBoardSchema, brandIdentityStudySchema, IDENTITY_MASTER_ROLES, IDENTITY_STUDY_VARIANTS, identityStudyProvenanceSchema, type BrandBoard, type BrandBoardAssetLoader, type BrandIdentityStudy, type IdentityMasterRole, type IdentityStudyVariant } from "./brand-board"
import { sanitizeBrandSvg, withBrandAssetImports } from "./brand-board-assets"

const approvedBackground = z.string().regex(/^#[0-9a-f]{6}$/i)
const filename = z.string().min(5).max(180).refine(value => value.trim() === value && !/[\u0000-\u001f\u007f/\\:*?"<>|]/u.test(value) && /\.svg$/i.test(value), "Use a plain SVG filename without folders or control characters.")
const variantFiles = z.object({ background: approvedBackground, symbol: filename, wordmark: filename, horizontalLockup: filename }).strict()
export const identityStudyManifestSchema = z.object({
  format: z.literal("friday-identity-study"), version: z.literal(1),
  name: z.string().trim().min(1).max(160), rationale: z.string().trim().min(1).max(2000),
  provenance: identityStudyProvenanceSchema,
  variants: z.object({ primary: variantFiles, reverse: variantFiles.optional() }).strict(),
}).strict().superRefine((manifest, context) => {
  const names = IDENTITY_STUDY_VARIANTS.flatMap(variant => {
    const set = manifest.variants[variant]
    return set ? IDENTITY_MASTER_ROLES.map(role => set[role].toLowerCase()) : []
  })
  if (new Set(names).size !== names.length) context.addIssue({ code: "custom", path: ["variants"], message: "Each master role needs a distinct SVG file." })
  if (manifest.variants.reverse?.background.toLowerCase() === manifest.variants.primary.background.toLowerCase()) context.addIssue({ code: "custom", path: ["variants", "reverse", "background"], message: "Primary and reverse masters need distinct approved backgrounds." })
})
export type IdentityStudyManifest = z.infer<typeof identityStudyManifestSchema>
export interface IdentityMasterSource { name: string; mime: "image/svg+xml"; bytes: Uint8Array; dataUrl: string }
export type IdentityMasterSourceSet = Record<IdentityMasterRole, IdentityMasterSource>
export interface IdentityStudySourceSnapshot { study: BrandIdentityStudy; variants: { primary: IdentityMasterSourceSet; reverse?: IdentityMasterSourceSet } }
export interface IdentityStudyImportPreview { variant: IdentityStudyVariant; role: IdentityMasterRole; background: string; file: File; dataUrl: string }

const preparedToken = Symbol("reviewed identity-study import")
const sourceToken = Symbol("verified identity-study sources")
const svgDataUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
function check(signal?: AbortSignal): void { if (signal?.aborted) throw new DOMException("Identity master operation cancelled", "AbortError") }
function assertName(authored: string, expected: string): void {
  if (authored !== expected.trim()) throw new Error(`These masters were authored for “${authored}”. Import masters matching the current identity name, or remove the study before renaming it.`)
}
async function hash(bytes: Uint8Array): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice().buffer))].map(value => value.toString(16).padStart(2, "0")).join("")
}
function bounded<T>(read: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (failure: unknown, value?: T) => {
      if (settled) return
      settled = true; clearTimeout(timer); signal?.removeEventListener("abort", abort)
      failure ? reject(failure) : resolve(value as T)
    }
    const abort = () => finish(new DOMException("Identity master operation cancelled", "AbortError"))
    const timer = setTimeout(() => finish(new Error("The identity master could not be read in time.")), 15_000)
    signal?.addEventListener("abort", abort, { once: true })
    if (signal?.aborted) { abort(); return }
    try { void read().then(value => finish(null, value), error => finish(error)) } catch (failure) { finish(failure) }
  })
}
function checkedSvg(bytes: Uint8Array): string {
  if (!bytes.length || bytes.byteLength > 1_000_000) throw new Error("Each identity master must be a nonempty SVG up to 1 MB.")
  let source: string
  try { source = new TextDecoder("utf-8", { fatal: true }).decode(bytes) } catch { throw new Error("Identity masters must use UTF-8 SVG text.") }
  const sanitized = sanitizeBrandSvg(source)
  const original = new DOMParser().parseFromString(source, "image/svg+xml").documentElement
  const derived = new DOMParser().parseFromString(sanitized, "image/svg+xml").documentElement
  if (/(?:^|;)\s*(?:width|height)\s*:/iu.test(original.getAttribute("style") || "")) throw new Error("Export identity masters with root width and height as attributes, or use only a matching viewBox.")
  const width = original.getAttribute("width"), height = original.getAttribute("height")
  if (width !== null && height !== null) {
    const dimension = (value: string): number => /^[+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?(?:px)?$/iu.test(value.trim()) ? Number(value.trim().replace(/px$/iu, "")) : Number.NaN
    const originalWidth = dimension(width), originalHeight = dimension(height)
    const derivedWidth = dimension(derived.getAttribute("width") || ""), derivedHeight = dimension(derived.getAttribute("height") || "")
    if (![originalWidth, originalHeight, derivedWidth, derivedHeight].every(value => Number.isFinite(value) && value > 0) || Math.abs(originalWidth / originalHeight - derivedWidth / derivedHeight) > 0.000001) throw new Error("Export identity masters with a viewBox matching their viewport proportions, or remove the root width and height.")
  }
  const originals = [original, ...original.querySelectorAll("*")], derivatives = [derived, ...derived.querySelectorAll("*")]
  if (originals.length !== derivatives.length) throw new Error("Export identity masters as plain SVG paths without unsupported artwork.")
  for (const [index, element] of originals.entries()) for (const attribute of [...element.attributes]) {
    if (attribute.name === "style" || attribute.name === "xmlns" || attribute.prefix === "xmlns" || /^(?:data-|aria-)/u.test(attribute.name) || ["role", "version", "class"].includes(attribute.name)) continue
    // The ordinary logo sanitizer may remove editor/unsupported attributes.
    // Authored masters must reject lost visual behavior, including hidden
    // construction guides and non-default clip/mask coordinate systems.
    if (![...derivatives[index].attributes].some(value => value.name === attribute.name)) throw new Error(`Export identity masters with flattened, supported SVG attributes: ${attribute.name} would be removed.`)
  }
  return sanitized
}
function entries(manifest: IdentityStudyManifest): Array<{ variant: IdentityStudyVariant; role: IdentityMasterRole; background: string; filename: string }> {
  return IDENTITY_STUDY_VARIANTS.flatMap(variant => {
    const set = manifest.variants[variant]
    return set ? IDENTITY_MASTER_ROLES.map(role => ({ variant, role, background: set.background, filename: set[role] })) : []
  })
}

/** File objects and rendered previews are captured together before explicit adoption. */
export class PreparedIdentityStudyImport {
  #manifest: IdentityStudyManifest
  #preview: IdentityStudyImportPreview[]
  private constructor(token: symbol, manifest: IdentityStudyManifest, preview: IdentityStudyImportPreview[]) {
    if (token !== preparedToken) throw new Error("Review the identity-study files before importing them.")
    this.#manifest = identityStudyManifestSchema.parse(manifest)
    this.#preview = preview.map(value => ({ ...value }))
  }
  get manifest(): IdentityStudyManifest { return identityStudyManifestSchema.parse(this.#manifest) }
  get preview(): IdentityStudyImportPreview[] { return this.#preview.map(value => ({ ...value })) }
  static async prepare(files: readonly File[], expectedName: string, signal?: AbortSignal): Promise<PreparedIdentityStudyImport> {
    check(signal)
    if (files.length < 4 || files.length > 7) throw new Error("Choose one identity-study JSON manifest and its three or six SVG masters together.")
    if (new Set(files.map(file => file.name.toLowerCase())).size !== files.length) throw new Error("Choose distinct filenames for the manifest and all identity masters.")
    const manifests = files.filter(file => /\.json$/i.test(file.name))
    if (manifests.length !== 1 || !manifests[0].size || manifests[0].size > 24_000) throw new Error("Choose one nonempty identity-study JSON manifest up to 24 KB.")
    const manifest = identityStudyManifestSchema.parse(JSON.parse(await bounded(() => manifests[0].text(), signal)))
    check(signal); assertName(manifest.name, expectedName)
    const requested = entries(manifest), masterFiles = files.filter(file => file !== manifests[0])
    if (masterFiles.length !== requested.length || requested.some(entry => !masterFiles.some(file => file.name === entry.filename))) throw new Error("The selected SVG filenames must match every role in the manifest exactly, with no extra files.")
    const preview: IdentityStudyImportPreview[] = []
    for (const entry of requested) {
      check(signal)
      const file = masterFiles.find(value => value.name === entry.filename)
      if (!file || !file.size || file.size > 1_000_000) throw new Error("Each identity master must be a nonempty SVG up to 1 MB.")
      const svg = checkedSvg(new Uint8Array(await bounded(() => file.arrayBuffer(), signal)))
      check(signal)
      preview.push({ variant: entry.variant, role: entry.role, background: entry.background, file, dataUrl: svgDataUrl(svg) })
    }
    return new PreparedIdentityStudyImport(preparedToken, manifest, preview)
  }
}
export function prepareIdentityStudyImport(files: readonly File[], expectedName: string, signal?: AbortSignal): Promise<PreparedIdentityStudyImport> {
  return PreparedIdentityStudyImport.prepare(files, expectedName, signal)
}

/** One atomic board revision; any rejected/stale/cancelled unpublished batch rolls back. */
export async function importIdentityStudy(input: BrandBoard, prepared: PreparedIdentityStudyImport, signal: AbortSignal, publishBoard: (next: BrandBoard) => boolean | void, assertCurrent: () => void): Promise<BrandBoard> {
  if (!(prepared instanceof PreparedIdentityStudyImport)) throw new Error("Review the identity-study files before adopting them.")
  const board = brandBoardSchema.parse(input), manifest = prepared.manifest, preview = prepared.preview
  check(signal); assertCurrent()
  if (board.assetImports + preview.length > 128) throw new Error("This board has insufficient upload capacity for the complete identity study.")
  return withBrandAssetImports(signal, async (importAsset, publish) => {
    let nextBoard = board
    const imported = new Map<string, Awaited<ReturnType<typeof importAsset>>>()
    for (const entry of preview) {
      check(signal); assertCurrent()
      const asset = await importAsset(nextBoard, "logo", entry.file)
      check(signal); assertCurrent()
      if (asset.mime !== "image/svg+xml") throw new Error("Identity masters must be outlined SVG files.")
      imported.set(`${entry.variant}:${entry.role}`, asset)
      nextBoard = brandBoardSchema.parse({ ...nextBoard, assetImports: nextBoard.assetImports + 1 })
    }
    const variant = (name: IdentityStudyVariant) => {
      const set = manifest.variants[name]
      if (!set) return undefined
      const get = (role: IdentityMasterRole) => {
        const asset = imported.get(`${name}:${role}`)
        if (!asset) throw new Error("The complete identity study was not imported. Your previous draft was kept.")
        return asset
      }
      return { background: set.background, symbol: get("symbol"), wordmark: get("wordmark"), horizontalLockup: get("horizontalLockup") }
    }
    const study = brandIdentityStudySchema.parse({ version: 1, id: crypto.randomUUID(), name: manifest.name, rationale: manifest.rationale, provenance: manifest.provenance, variants: { primary: variant("primary"), ...(manifest.variants.reverse ? { reverse: variant("reverse") } : {}) } })
    nextBoard = brandBoardSchema.parse({ ...nextBoard, identityStudy: study })
    check(signal); assertCurrent()
    publish(() => publishBoard(nextBoard))
    return nextBoard
  })
}

export function identityStudySourcesKey(board: BrandBoard): string {
  return board.identityStudy ? JSON.stringify([board.projectId, board.assetNamespace, board.identityStudy]) : ""
}

/** Only byte-verified, sanitized originals can create a render/export source session. */
export class IdentityStudySources {
  #snapshot: IdentityStudySourceSnapshot
  readonly fingerprint: string
  private constructor(token: symbol, snapshot: IdentityStudySourceSnapshot, fingerprint: string) {
    if (token !== sourceToken) throw new Error("Open the verified identity master originals before rendering them.")
    this.#snapshot = snapshot
    this.fingerprint = fingerprint
  }
  snapshot(expectedName?: string): IdentityStudySourceSnapshot {
    const study = brandIdentityStudySchema.parse(this.#snapshot.study)
    if (expectedName !== undefined) assertName(study.name, expectedName)
    const copy = (set: IdentityMasterSourceSet): IdentityMasterSourceSet => ({ symbol: { ...set.symbol, bytes: set.symbol.bytes.slice() }, wordmark: { ...set.wordmark, bytes: set.wordmark.bytes.slice() }, horizontalLockup: { ...set.horizontalLockup, bytes: set.horizontalLockup.bytes.slice() } })
    return { study, variants: { primary: copy(this.#snapshot.variants.primary), ...(this.#snapshot.variants.reverse ? { reverse: copy(this.#snapshot.variants.reverse) } : {}) } }
  }
  static async prepare(input: BrandBoard, loader: BrandBoardAssetLoader, signal?: AbortSignal): Promise<IdentityStudySources | undefined> {
    check(signal)
    const board = brandBoardSchema.parse(input), study = board.identityStudy
    if (!study) return undefined
    const variant = async (name: IdentityStudyVariant): Promise<IdentityMasterSourceSet | undefined> => {
      const metadata = study.variants[name]
      if (!metadata) return undefined
      const sources = new Map<IdentityMasterRole, IdentityMasterSource>()
      for (const role of IDENTITY_MASTER_ROLES) {
        check(signal)
        const asset = metadata[role], blob = await bounded(() => loader(board.assetNamespace, asset), signal)
        check(signal)
        if (blob.size !== asset.bytes) throw new Error(`The saved ${asset.name} bytes do not match this identity study. Reimport the original files.`)
        const bytes = new Uint8Array(await bounded(() => blob.arrayBuffer(), signal))
        check(signal)
        if (await hash(bytes) !== asset.sha256) throw new Error(`The saved ${asset.name} hash does not match this identity study. Reimport the original files.`)
        const dataUrl = svgDataUrl(checkedSvg(bytes))
        check(signal)
        sources.set(role, { name: asset.name, mime: "image/svg+xml", bytes, dataUrl })
      }
      const get = (role: IdentityMasterRole) => {
        const source = sources.get(role)
        if (!source) throw new Error("The identity study is missing one of its master files.")
        return source
      }
      return { symbol: get("symbol"), wordmark: get("wordmark"), horizontalLockup: get("horizontalLockup") }
    }
    const primary = await variant("primary"), reverse = await variant("reverse")
    check(signal)
    if (!primary) throw new Error("The identity study has no primary master set.")
    return new IdentityStudySources(sourceToken, { study, variants: { primary, ...(reverse ? { reverse } : {}) } }, identityStudySourcesKey(board))
  }
}
export function loadIdentityStudySources(board: BrandBoard, loader: BrandBoardAssetLoader, signal?: AbortSignal): Promise<IdentityStudySources | undefined> {
  return IdentityStudySources.prepare(board, loader, signal)
}
export function snapshotIdentityStudySources(sources: IdentityStudySources, expectedName?: string): IdentityStudySourceSnapshot {
  if (!(sources instanceof IdentityStudySources)) throw new Error("Open the verified identity master originals before rendering them.")
  return IdentityStudySources.prototype.snapshot.call(sources, expectedName)
}
