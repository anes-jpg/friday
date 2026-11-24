const cssString = (value: string) => JSON.stringify(value)
export type Rect = { x: number; y: number; width: number; height: number }
export function rounded(context: CanvasRenderingContext2D, rect: Rect, radius = 24): void {
  context.beginPath(); context.roundRect(rect.x, rect.y, rect.width, rect.height, radius)
}
export function plate(context: CanvasRenderingContext2D, rect: Rect, fill: string | CanvasGradient, radius = 24): void {
  rounded(context, rect, radius); context.fillStyle = fill; context.fill()
}
export function imageIn(context: CanvasRenderingContext2D, image: HTMLImageElement, rect: Rect, fit: "cover" | "contain", monochrome?: string): void {
  const ratio = fit === "cover" ? Math.max(rect.width / image.naturalWidth, rect.height / image.naturalHeight) : Math.min(rect.width / image.naturalWidth, rect.height / image.naturalHeight)
  const width = image.naturalWidth * ratio, height = image.naturalHeight * ratio
  const x = rect.x + (rect.width - width) / 2, y = rect.y + (rect.height - height) / 2
  if (monochrome) {
    const matrix = context.getTransform(), scale = Math.hypot(matrix.a, matrix.b)
    const layer = document.createElement("canvas"); layer.width = Math.max(1, Math.ceil(width * scale)); layer.height = Math.max(1, Math.ceil(height * scale))
    const ink = layer.getContext("2d"); if (!ink) throw new Error("A 2D canvas is required.")
    ink.drawImage(image, 0, 0, layer.width, layer.height); ink.globalCompositeOperation = "source-in"; ink.fillStyle = monochrome; ink.fillRect(0, 0, layer.width, layer.height)
    context.drawImage(layer, x, y, width, height); layer.width = 0; layer.height = 0
  } else context.drawImage(image, x, y, width, height)
}
export function text(context: CanvasRenderingContext2D, value: string, x: number, y: number, size: number, color: string, family: string, width: number, weight = 600): void {
  context.font = `${weight} ${size}px ${cssString(family)}, "Segoe UI", sans-serif`; context.fillStyle = color; context.textBaseline = "top"
  context.direction = /^[^\p{Letter}]*[\u0600-\u06ff]/u.test(value) ? "rtl" : "ltr"; context.textAlign = "left"
  const measured = context.measureText(value).width
  if (measured > width) context.font = `${weight} ${size * width / measured}px ${cssString(family)}, "Segoe UI", sans-serif`
  context.fillText(value, x, y)
}
export function wrappedText(context: CanvasRenderingContext2D, value: string, x: number, y: number, width: number, size: number, family: string, lines = 3, color = "#37464d"): void {
  context.font = `400 ${size}px ${cssString(family)}, "Segoe UI", sans-serif`; context.fillStyle = color; context.textBaseline = "top"
  context.direction = /^[^\p{Letter}]*[\u0600-\u06ff]/u.test(value) ? "rtl" : "ltr"; context.textAlign = "left"
  const words = value.trim().split(/\s+/), result: string[] = []; let current = ""
  for (const word of words) {
    const next = current ? current + " " + word : word
    if (current && context.measureText(next).width > width) { result.push(current); current = word } else current = next
  }
  if (current) result.push(current)
  result.slice(0, lines).forEach((line, index) => context.fillText(index === lines - 1 && result.length > lines ? line + "…" : line, x, y + index * size * 1.45, width))
}
