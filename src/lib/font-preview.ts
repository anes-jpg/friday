import { readLibraryFont, type LibraryFamily, type LibraryFont } from "./font-library"

function checkSignal(signal: AbortSignal) { if (signal.aborted) throw new DOMException("Font preview cancelled", "AbortError") }
function loadFace(face: FontFace, signal: AbortSignal): Promise<FontFace> {
  return new Promise((resolve, reject) => {
    const finish = (failure: Error | null, value?: FontFace) => { clearTimeout(timer); signal.removeEventListener("abort", abort); failure ? reject(failure) : resolve(value as FontFace) }
    const abort = () => finish(new DOMException("Font preview cancelled", "AbortError"))
    const timer = setTimeout(() => finish(new Error("The selected font preview could not be decoded in time.")), 15000)
    signal.addEventListener("abort", abort, { once: true })
    if (signal.aborted) { abort(); return }
    void face.load().then(value => finish(null, value), failure => finish(failure instanceof Error ? failure : new Error(String(failure))))
  })
}

export async function previewLibraryFont(canvas: HTMLCanvasElement, family: LibraryFamily, font: LibraryFont, signal: AbortSignal): Promise<() => void> {
  checkSignal(signal)
  const original = await readLibraryFont(family, font, signal)
  const bytes = await original.file.arrayBuffer()
  checkSignal(signal)
  const face = await loadFace(new FontFace("FridayFontPreview_" + crypto.randomUUID().replaceAll("-", ""), bytes), signal)
  checkSignal(signal)
  const context = canvas.getContext("2d")
  if (!context) throw new Error("A 2D canvas is required for the font preview.")
  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    document.fonts.delete(face)
    context.clearRect(0, 0, canvas.width, canvas.height)
    signal.removeEventListener("abort", dispose)
  }
  document.fonts.add(face)
  signal.addEventListener("abort", dispose, { once: true })
  try {
    canvas.width = 640; canvas.height = family.subsets.includes("arabic") ? 208 : 144
    context.fillStyle = getComputedStyle(canvas).color
    context.textBaseline = "top"; context.textAlign = "left"; context.direction = "ltr"
    context.font = `400 48px "${face.family}", sans-serif`
    context.fillText("Aa Bb 012345", 24, 16, 592)
    context.font = `400 32px "${face.family}", sans-serif`
    context.fillText("Une identité claire, à votre image.", 24, 88, 592)
    if (family.subsets.includes("arabic")) {
      context.direction = "rtl"; context.textAlign = "right"
      context.fillText("هوية واضحة وقريبة من الناس", 616, 152, 592)
    }
    checkSignal(signal)
    return dispose
  } catch (failure) { dispose(); throw failure }
}
