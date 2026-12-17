type CanvasClipboard = { files: readonly File[]; text: string; svg: string }
type CanvasPaste = { file: File } | { error: string }

/** Read only a user-dispatched paste payload. Content still needs the asset importer. */
export function readBrandCanvasPaste(clipboard: CanvasClipboard): CanvasPaste {
  if (clipboard.files.length > 1) return { error: "Paste one image at a time into this tile." }
  const original = clipboard.files[0]
  if (original) {
    if (!/\.(svg|png|jpe?g|webp)$/i.test(original.name) && !/^image\/(svg\+xml|png|jpeg|webp)$/i.test(original.type)) return { error: "Paste an SVG, PNG, JPEG or WebP image. Drop PSD / ZIP sources on the tile to prepare a working kit." }
    if (!original.size || original.size > 12_000_000) return { error: "Paste a nonempty image up to 12 MB." }
    return { file: original }
  }
  let source = (clipboard.svg || clipboard.text).trim()
  if (source.length > 1_000_000) return { error: "Paste a plain SVG up to 1 MB." }
  const fenced = /^```(?:svg|xml)?\s*\n([\s\S]*?)\n```$/i.exec(source)
  if (fenced) source = fenced[1].trim()
  if (!/^(?:<\?xml\s[^?]*\?>\s*)?<svg(?:\s|>)/i.test(source)) return { error: "Paste an image or plain SVG into this tile. To edit text, open its canvas label." }
  const file = new File([source], "pasted-artwork.svg", { type: "image/svg+xml" })
  if (file.size > 1_000_000) return { error: "Paste a plain SVG up to 1 MB." }
  return { file }
}
