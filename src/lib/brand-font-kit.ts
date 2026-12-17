import { strToU8, zipSync } from "fflate"
import { brandBoardSchema, brandBoardTokens, type BrandBoard, type BrandBoardAssetLoader } from "./brand-board"
import { prepareBrandFonts } from "./brand-font-preparation"

function cancelled(signal: AbortSignal) { if (signal.aborted) throw new DOMException("Font kit export cancelled", "AbortError") }

export async function exportBrandFontKit(input: BrandBoard, loader: BrandBoardAssetLoader, signal: AbortSignal): Promise<Blob> {
  cancelled(signal)
  const board = brandBoardSchema.parse(input), tokens = brandBoardTokens(board)
  const sources = await prepareBrandFonts(board, loader, signal)
  if (!sources.length) throw new Error("Choose fonts from the installed collection before exporting a font kit.")
  const files: Record<string, Uint8Array> = {}, originals = []
  for (const source of sources) {
    const { asset, license, licenseFile } = source
    files[source.file] = source.bytes; files[licenseFile] = source.licenseBytes
    originals.push({ role: source.role, family: source.family, file: source.file, originalName: asset.name, bytes: asset.bytes, sha256: asset.sha256, license: { file: licenseFile, spdx: license.spdx, sha256: license.sha256, sourceUrl: license.sourceUrl, commit: license.commit } })
  }
  files["font-faces.css"] = strToU8(sources.map(source => source.css).join("\n\n") + "\n")
  files["brand-theme.css"] = strToU8(tokens.css + "\n")
  files["brand-tokens.json"] = strToU8(tokens.json)
  files["font-manifest.json"] = strToU8(JSON.stringify({ version: 1, originals }, null, 2))
  files["README.txt"] = strToU8("BRAND FONT KIT\n\nExact selected font originals and their verified SIL Open Font Licenses. Original names and hashes are in font-manifest.json. Keep each license with the corresponding font when sharing.\n\nLoad font-faces.css before your styles and use the families recorded in brand-tokens.json. brand-theme.css contains Tailwind theme tokens; adapt them to your actual stack. Bundled/system fonts selected outside this collection are not included.\n\nNo logos, contact details, business notes or PSD templates are included.\n")
  cancelled(signal)
  return new Blob([zipSync(files, { level: 0 }).slice().buffer], { type: "application/zip" })
}
