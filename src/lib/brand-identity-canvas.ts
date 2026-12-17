import { z } from "zod"

const canvasKey = z.string().min(1).max(96).regex(/^[a-z0-9][a-z0-9-]*$/)

/** Structured edits only: imported text never becomes SVG markup or an image URL. */
export const identityCanvasPatchSchema = z.object({
  dx: z.number().finite().min(-10000).max(10000).optional(),
  dy: z.number().finite().min(-10000).max(10000).optional(),
  scale: z.number().finite().min(.1).max(5).optional(),
  photoFit: z.enum(["fill", "fit"]).optional(),
  text: z.string().max(2000).optional(),
  fill: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
  hidden: z.boolean().optional(),
}).strict()

export type IdentityCanvasPatch = z.infer<typeof identityCanvasPatchSchema>
const pageEdits = z.record(canvasKey, identityCanvasPatchSchema).refine(value => Object.keys(value).length <= 256, "A canvas supports up to 256 edited elements.")
export const identityCanvasEditsSchema = z.record(canvasKey, pageEdits)
  // All 512 local print surfaces can coexist with the existing 32 kit canvases.
  .refine(value => Object.keys(value).length <= 544, "An identity supports up to 544 edited canvases.")
  .refine(value => Object.values(value).reduce((count, page) => count + Object.keys(page).length, 0) <= 2048, "An identity supports up to 2048 element edits.")
export type IdentityCanvasEdits = z.infer<typeof identityCanvasEditsSchema>

/** Derived from the text renderer, before any user-applied outer canvas scale. */
export interface IdentityTextFit {
  /** The rounded font-size actually emitted in the SVG, in canvas units. */
  fontSize: number
  lineCount: number
  /** Conservative fitting policy: lineCount × raw fitted size × 1.3, not glyph ink. */
  lineBoxHeight: number
  availableHeight: number
  fitsHeight: boolean
}
export interface IdentityTextRender { svg: string; textFit?: IdentityTextFit }

/** Same empty-content rule as the renderer; repaired lone surrogates remain visible. */
export function hasIdentityTextContent(value: string | undefined): boolean {
  return Boolean(value?.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/g, "").trim())
}

export interface IdentityCanvasElement {
  id: string
  label: string
  kind: "text" | "shape" | "artwork" | "image"
  /** Base template bounds. Apply identityCanvasElementBounds for the edited position. */
  x: number
  y: number
  width: number
  height: number
  text?: string
  fill?: string
  fontSize?: number
  textFit?: IdentityTextFit
  photoFit?: IdentityCanvasPatch["photoFit"]
  font?: string
  fontStyle?: "normal" | "italic"
  align?: "start" | "center" | "end"
  background?: boolean
  hidden?: boolean
}

interface CanvasRecipe { canvasEdits?: IdentityCanvasEdits }

export function patchIdentityCanvasElement<T extends CanvasRecipe>(recipe: T, canvasId: string, elementId: string, input: IdentityCanvasPatch): T {
  canvasKey.parse(canvasId)
  canvasKey.parse(elementId)
  const patch = identityCanvasPatchSchema.parse(input)
  const previous = recipe.canvasEdits?.[canvasId]?.[elementId] || {}
  const merged = { ...previous, ...patch }
  if (merged.dx === 0) delete merged.dx
  if (merged.dy === 0) delete merged.dy
  if (merged.scale === 1) delete merged.scale
  if (merged.photoFit === "fill") delete merged.photoFit
  if (merged.hidden === false) delete merged.hidden
  for (const key of Object.keys(merged) as (keyof IdentityCanvasPatch)[]) if (merged[key] === undefined) delete merged[key]
  if (!Object.keys(merged).length) return resetIdentityCanvasElement(recipe, canvasId, elementId)
  const canvasEdits = identityCanvasEditsSchema.parse({ ...recipe.canvasEdits, [canvasId]: { ...recipe.canvasEdits?.[canvasId], [elementId]: merged } })
  return { ...recipe, canvasEdits }
}

/** Omit elementId to restore the whole template canvas. Other canvases are preserved. */
export function resetIdentityCanvasElement<T extends CanvasRecipe>(recipe: T, canvasId: string, elementId?: string): T {
  const canvasEdits = { ...recipe.canvasEdits }
  if (elementId) {
    const page = { ...canvasEdits[canvasId] }
    delete page[elementId]
    if (Object.keys(page).length) canvasEdits[canvasId] = page
    else delete canvasEdits[canvasId]
  } else delete canvasEdits[canvasId]
  if (Object.keys(canvasEdits).length) return { ...recipe, canvasEdits }
  const result = { ...recipe }
  delete result.canvasEdits
  return result
}

export function identityCanvasElementBounds(element: IdentityCanvasElement, patch: IdentityCanvasPatch = {}): { x: number; y: number; width: number; height: number } {
  const scale = patch.scale ?? 1
  const width = element.width * scale, height = element.height * scale
  return { x: element.x + (element.width - width) / 2 + (patch.dx ?? 0), y: element.y + (element.height - height) / 2 + (patch.dy ?? 0), width, height }
}

export function identityCanvasReturnPosition(page: { width: number; height: number }, element: IdentityCanvasElement, patch: IdentityCanvasPatch): Pick<IdentityCanvasPatch, "dx" | "dy"> | undefined {
  const bounds = identityCanvasElementBounds(element, patch)
  const outside = (start: number, length: number, limit: number) => start + length <= 0 || start >= limit
  const horizontal = outside(bounds.x, bounds.width, page.width)
  const vertical = outside(bounds.y, bounds.height, page.height)
  if (!horizontal && !vertical) return
  const placement = (center: number, limit: number) => center > 0 && center < limit ? 0 : limit / 2 - center
  return {
    ...(horizontal && { dx: placement(element.x + element.width / 2, page.width) }),
    ...(vertical && { dy: placement(element.y + element.height / 2, page.height) }),
  }
}

export function identityCanvasElementTransform(element: IdentityCanvasElement, patch: IdentityCanvasPatch = {}): string {
  const cx = element.x + element.width / 2, cy = element.y + element.height / 2
  return `translate(${patch.dx ?? 0} ${patch.dy ?? 0}) translate(${cx} ${cy}) scale(${patch.scale ?? 1}) translate(${-cx} ${-cy})`
}

export interface IdentityCanvasNode extends Omit<IdentityCanvasElement, "id" | "textFit"> { weight?: number; spacing?: number }
const START = "<!--identity-canvas:"
const END = "<!--/identity-canvas-->"

/** Internal markers wrap only FRIDAY-generated geometry, never arbitrary imported SVG. */
export function identityCanvasNode(element: IdentityCanvasNode, svg: string): string {
  return `${START}${encodeURIComponent(JSON.stringify(element))}-->${svg}${END}`
}

function geometryId(element: IdentityCanvasNode): string {
  const geometry = [element.kind, element.x, element.y, element.width, element.height].join(":")
  let hash = 2166136261
  for (const character of geometry) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619)
  return `${element.kind}-${(hash >>> 0).toString(36)}`
}

/** Compiles controlled template markers without a browser DOM or an SVG parser dependency. */
export function compileIdentityCanvas(content: string, canvasId: string, edits: IdentityCanvasEdits | undefined, renderText: (element: IdentityCanvasNode) => IdentityTextRender, addressX?: (element: IdentityCanvasNode) => number): { svg: string; elements: IdentityCanvasElement[] } {
  const elements: IdentityCanvasElement[] = [], occurrences = new Map<string, number>()
  let svg = "", offset = 0
  for (;;) {
    const start = content.indexOf(START, offset)
    if (start < 0) { svg += content.slice(offset); break }
    svg += content.slice(offset, start)
    const headerEnd = content.indexOf("-->", start)
    const node = JSON.parse(decodeURIComponent(content.slice(start + START.length, headerEnd))) as IdentityCanvasNode
    let depth = 1, bodyEnd = headerEnd + 3, cursor = bodyEnd
    while (depth) {
      const nextStart = content.indexOf(START, cursor), nextEnd = content.indexOf(END, cursor)
      if (nextEnd < 0) throw new Error("The identity canvas contains an incomplete element.")
      if (nextStart >= 0 && nextStart < nextEnd) { depth++; cursor = content.indexOf("-->", nextStart) + 3 }
      else { depth--; bodyEnd = nextEnd; cursor = nextEnd + END.length }
    }
    // Directional layouts may mirror positions for another script. Address
    // their logical coordinates so changing copy never orphans saved edits.
    const baseId = geometryId(addressX ? { ...node, x: addressX(node) } : node), occurrence = (occurrences.get(baseId) || 0) + 1
    occurrences.set(baseId, occurrence)
    const id = `${baseId}-${occurrence}`, patch = edits?.[canvasId]?.[id] || {}
    const effective: IdentityCanvasNode = { ...node, ...(node.kind === "text" && patch.text !== undefined ? { text: patch.text } : {}), ...(node.kind !== "image" && node.fill && patch.fill ? { fill: patch.fill } : {}), hidden: patch.hidden || undefined }
    if (node.photoFit && patch.photoFit) effective.photoFit = patch.photoFit
    const { weight: _weight, spacing: _spacing, ...descriptor } = effective
    const rendered = node.kind === "text" ? renderText(effective) : undefined
    elements.push({ ...descriptor, id, ...(rendered?.textFit ? { textFit: rendered.textFit } : {}) })
    let body = content.slice(headerEnd + 3, bodyEnd)
    // Nested marks remain one selectable motif; strip their private markers only.
    body = body.replace(/<!--identity-canvas:[\s\S]*?-->|<!--\/identity-canvas-->/g, "")
    if (rendered) body = rendered.svg
    else if (effective.photoFit === "fit") body = body.replace('preserveAspectRatio="xMidYMid slice"', 'preserveAspectRatio="xMidYMid meet"')
    else if (node.kind !== "image" && node.fill && patch.fill) body = body.replace(/\b(fill|stroke)="(#[0-9a-f]{6})"/gi, (attribute, channel: string, color: string) => color.toLowerCase() === node.fill?.toLowerCase() ? `${channel}="${patch.fill}"` : attribute)
    const transformed = patch.dx || patch.dy || (patch.scale !== undefined && patch.scale !== 1)
    svg += `<g data-identity-element="${id}"${patch.hidden ? ' display="none"' : ""}${transformed ? ` transform="${identityCanvasElementTransform({ ...node, id }, patch)}"` : ""}>${body}</g>`
    offset = cursor
  }
  return { svg, elements }
}
