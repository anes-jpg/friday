import { z } from "zod"
import { invokeCommand, isDesktop } from "./ipc"

export const FONT_LIBRARY_COMMIT = "83c62e30d87daa70216dab6b984d00d20d96d585"
const hashSchema = z.string().regex(/^[0-9a-f]{64}$/)
const fontSchema = z.object({ family: z.string().min(1).max(200), style: z.string().max(100), fullName: z.string().max(200), file: z.string().max(400), bytes: z.number().int().positive().max(8_000_000), sha256: hashSchema })
export const libraryFamilySchema = z.object({ id: z.string().regex(/^[a-z0-9]{1,100}$/), name: z.string().min(1).max(200), category: z.string().max(40), subsets: z.array(z.string().max(100)).max(64), license: z.string().max(300), licenseSha256: hashSchema, fonts: z.array(fontSchema).min(1).max(64) })
export const fontCatalogSchema = z.object({ version: z.literal(1), source: z.literal("https://github.com/google/fonts"), commit: z.literal(FONT_LIBRARY_COMMIT), families: z.array(libraryFamilySchema).max(512) })
export const fontLicenseSchema = z.object({ spdx: z.literal("OFL-1.1"), text: z.string().min(1).max(32_000), sha256: hashSchema, sourceUrl: z.string().url().max(500), commit: z.literal(FONT_LIBRARY_COMMIT) }).strict()
export type FontLicense = z.infer<typeof fontLicenseSchema>
export type LibraryFamily = z.infer<typeof libraryFamilySchema>
export type LibraryFont = LibraryFamily["fonts"][number]
export type FontCatalog = z.infer<typeof fontCatalogSchema>

export async function readFontCatalog(signal: AbortSignal = new AbortController().signal): Promise<FontCatalog> {
  if (!isDesktop) throw new Error("Open the Windows app to use the installed font collection. You can still import your own TTF or WOFF2 file.")
  return fontCatalogSchema.parse(await readNativeFont("font_library_catalog", undefined, signal, "Reading the font collection took too long. Refresh the collection to retry."))
}

export function filterFontFamilies(families: LibraryFamily[], query: string, subset: string): LibraryFamily[] {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  return families.filter(family => {
    if (subset !== "all" && !family.subsets.includes(subset)) return false
    const searchable = `${family.name} ${family.category} ${family.subsets.join(" ")} ${family.fonts.map(font => `${font.style} ${font.fullName}`).join(" ")}`.toLocaleLowerCase()
    return words.every(word => searchable.includes(word))
  })
}

function checkSignal(signal: AbortSignal) { if (signal.aborted) throw new DOMException("Font import cancelled", "AbortError") }
async function sha256(bytes: Uint8Array): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice().buffer))].map(byte => byte.toString(16).padStart(2, "0")).join("")
}
function readNativeFont(command: "font_library_catalog" | "font_library_original", args: Record<string, unknown> | undefined, signal: AbortSignal, timeoutMessage: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (failure: Error | null, value?: unknown) => { if (settled) return; settled = true; clearTimeout(timer); signal.removeEventListener("abort", abort); failure ? reject(failure) : resolve(value) }
    const abort = () => finish(new DOMException("Font library read cancelled", "AbortError"))
    const timer = setTimeout(() => finish(new Error(timeoutMessage)), 15000)
    signal.addEventListener("abort", abort, { once: true })
    if (signal.aborted) { abort(); return }
    void invokeCommand(command, args).then(value => finish(null, value), failure => finish(failure instanceof Error ? failure : new Error(String(failure))))
  })
}

export async function readLibraryFont(family: LibraryFamily, font: LibraryFont, signal: AbortSignal): Promise<{ file: File; license: FontLicense; typeface: string }> {
  checkSignal(signal)
  if (!family.fonts.some(item => item.file === font.file && item.sha256 === font.sha256)) throw new Error("Choose a font from the selected family.")
  const original = z.object({ font: fontSchema, bytes: z.array(z.number().int().min(0).max(255)).max(8_000_000), licenseText: z.string().max(32_000), licenseSha256: hashSchema, sourceUrl: z.string().url(), commit: z.literal(FONT_LIBRARY_COMMIT) }).parse(await readNativeFont("font_library_original", { familyId: family.id, file: font.file }, signal, "Reading the font took too long. Retry the original."))
  checkSignal(signal)
  const bytes = new Uint8Array(original.bytes), licenseBytes = new TextEncoder().encode(original.licenseText)
  if (original.font.file !== font.file || original.font.sha256 !== font.sha256 || bytes.length !== font.bytes || await sha256(bytes) !== font.sha256) throw new Error("The font original changed. Refresh the collection before importing.")
  if (original.licenseSha256 !== family.licenseSha256 || await sha256(licenseBytes) !== family.licenseSha256 || !original.licenseText.toUpperCase().includes("SIL OPEN FONT LICENSE")) throw new Error("The font license changed. Restore the verified collection.")
  const expectedSource = `https://github.com/google/fonts/tree/${FONT_LIBRARY_COMMIT}/ofl/${family.id}`
  if (original.sourceUrl !== expectedSource) throw new Error("The font source does not match the selected family.")
  checkSignal(signal)
  const filename = font.file.split("/").at(-1)
  if (!filename || !filename.endsWith(".ttf")) throw new Error("The selected font file is unsupported.")
  return { file: new File([bytes], filename, { type: "font/ttf" }), license: fontLicenseSchema.parse({ spdx: "OFL-1.1", text: original.licenseText, sha256: original.licenseSha256, sourceUrl: expectedSource, commit: original.commit }), typeface: family.name }
}
