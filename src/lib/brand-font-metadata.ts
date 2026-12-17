/** Bounded reads of the OpenType tables used by the identity renderer.
 * Source: Microsoft OpenType OS/2, fvar and cmap specifications.
 * This is metadata/coverage inspection; the browser still validates the font.
 */
export interface BrandFontMetrics {
  weight: number
  weightRange: [number, number]
  style: "normal" | "italic"
  axes: Array<{ tag: string; min: number; default: number; max: number }>
  hasGlyph: (codepoint: number) => boolean
}

export function inspectBrandFont(bytes: Uint8Array): BrandFontMetrics {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const fail = (): never => { throw new Error("This font has unsupported or damaged OpenType metadata. Choose a verified TTF from the collection.") }
  const check = (offset: number, size: number, end = bytes.length) => { if (!Number.isSafeInteger(offset) || offset < 0 || size < 0 || offset + size > end) fail() }
  const u16 = (offset: number) => { check(offset, 2); return view.getUint16(offset) }
  const u32 = (offset: number) => { check(offset, 4); return view.getUint32(offset) }
  const tag = (offset: number) => { check(offset, 4); return String.fromCharCode(...bytes.subarray(offset, offset + 4)) }
  check(0, 12)
  if (u32(0) !== 0x00010000 || bytes.length > 8_000_000) fail()
  const count = u16(4), tables = new Map<string, { start: number; end: number }>()
  if (!count || count > 256) fail()
  check(12, count * 16)
  for (let index = 0; index < count; index++) {
    const offset = 12 + index * 16, name = tag(offset), start = u32(offset + 8), size = u32(offset + 12)
    check(start, size)
    if (start < 12 + count * 16 || tables.has(name)) fail()
    tables.set(name, { start, end: start + size })
  }
  const os2 = tables.get("OS/2"), cmap = tables.get("cmap"), maxp = tables.get("maxp")
  if (!os2 || !cmap || !maxp) fail()
  const os = os2!, cm = cmap!, mp = maxp!
  check(os.start, 64, os.end); check(mp.start, 6, mp.end)
  if (u16(os.start) > 5) fail()
  const weight = u16(os.start + 4), permissions = u16(os.start + 8), glyphCount = u16(mp.start + 4)
  if (weight < 1 || weight > 1000 || !glyphCount) fail()
  if (permissions & (0x0002 | 0x0004 | 0x0200)) throw new Error("The font's embedding flags do not permit this editable handoff. Choose another licensed collection font.")
  const selection = u16(os.start + 62)
  // Oblique and variable slant need a distinct style contract; do not call them italic.
  if (selection & 0x0200) throw new Error("Oblique fonts are not supported by the identity renderer yet. Choose a normal or italic face.")
  const style = selection & 1 ? "italic" : "normal"
  const axes: BrandFontMetrics["axes"] = []
  const fvar = tables.get("fvar")
  if (fvar) {
    check(fvar.start, 16, fvar.end)
    if (u16(fvar.start) !== 1 || u16(fvar.start + 2) !== 0) fail()
    const offset = fvar.start + u16(fvar.start + 4), axisCount = u16(fvar.start + 8), stride = u16(fvar.start + 10)
    if (offset < fvar.start + 16 || !axisCount || axisCount > 64 || stride < 20) fail()
    check(offset, axisCount * stride, fvar.end)
    for (let index = 0; index < axisCount; index++) {
      const at = offset + index * stride, name = tag(at)
      const fixed = (field: number) => view.getInt32(at + field) / 65536
      const min = fixed(4), initial = fixed(8), max = fixed(12)
      if (!/^[\x20-\x7e]{4}$/.test(name) || axes.some(axis => axis.tag === name) || min > initial || initial > max) fail()
      // The first portable renderer supports the weight axis. Other axes remain
      // explicit errors, rather than varying invisibly across export renderers.
      if (name !== "wght") throw new Error(`The ${name} variation axis is not supported by the identity renderer yet. Choose a static face or weight-only variable font.`)
      if (min < 1 || max > 1000) fail()
      axes.push({ tag: name, min, default: initial, max })
    }
  }
  const weights = axes.find(axis => axis.tag === "wght")
  const weightRange: [number, number] = weights ? [weights.min, weights.max] : [weight, weight]
  check(cm.start, 4, cm.end)
  const encodings = u16(cm.start + 2)
  if (!encodings || encodings > 64) fail()
  check(cm.start + 4, encodings * 8, cm.end)
  const candidates: Array<{ start: number; format: number; priority: number }> = []
  for (let index = 0; index < encodings; index++) {
    const at = cm.start + 4 + index * 8, platform = u16(at), encoding = u16(at + 2), start = cm.start + u32(at + 4)
    check(start, 2, cm.end)
    if (platform !== 0 && !(platform === 3 && (encoding === 1 || encoding === 10))) continue
    const format = u16(start)
    if (format === 4 || format === 12) candidates.push({ start, format, priority: format === 12 ? 2 : 1 })
  }
  const chosen = candidates.sort((a, b) => b.priority - a.priority)[0]
  if (!chosen) fail()
  const start = chosen!.start
  let hasGlyph: BrandFontMetrics["hasGlyph"]
  if (chosen!.format === 12) {
    check(start, 16, cm.end)
    const end = start + u32(start + 4), groups = u32(start + 12)
    if (end > cm.end || end < start + 16 || !groups || groups > 200_000) fail()
    check(start + 16, groups * 12, end)
    let previous = -1
    for (let i = 0; i < groups; i++) {
      const at = start + 16 + i * 12, first = u32(at), last = u32(at + 4), glyph = u32(at + 8)
      if (first <= previous || last < first || last > 0x10ffff || glyph + last - first >= glyphCount) fail()
      previous = last
    }
    hasGlyph = codepoint => {
      let low = 0, high = groups - 1
      while (low <= high) {
        const middle = (low + high) >>> 1, at = start + 16 + middle * 12, first = u32(at), last = u32(at + 4)
        if (codepoint < first) high = middle - 1
        else if (codepoint > last) low = middle + 1
        else return u32(at + 8) + codepoint - first !== 0
      }
      return false
    }
  } else {
    check(start, 16, cm.end)
    const end = start + u16(start + 2), doubled = u16(start + 6), segments = doubled / 2
    if (!segments || doubled % 2 || end > cm.end) fail()
    check(start + 14, segments * 8 + 2, end)
    const ends = start + 14, starts = ends + segments * 2 + 2, deltas = starts + segments * 2, offsets = deltas + segments * 2
    let previous = -1
    for (let i = 0; i < segments; i++) {
      const first = u16(starts + i * 2), last = u16(ends + i * 2), range = u16(offsets + i * 2)
      if (first <= previous || last < first || range % 2) fail()
      if (range) check(offsets + i * 2 + range, (last - first + 1) * 2, end)
      previous = last
    }
    hasGlyph = codepoint => {
      if (codepoint > 0xffff) return false
      let low = 0, high = segments - 1
      while (low <= high) {
        const middle = (low + high) >>> 1, last = u16(ends + middle * 2)
        if (codepoint > last) { low = middle + 1; continue }
        const first = u16(starts + middle * 2)
        if (codepoint < first) { high = middle - 1; continue }
        const range = u16(offsets + middle * 2), delta = u16(deltas + middle * 2)
        const raw = range ? u16(offsets + middle * 2 + range + (codepoint - first) * 2) : codepoint
        const glyph = range && !raw ? 0 : (raw + delta) & 0xffff
        return glyph > 0 && glyph < glyphCount
      }
      return false
    }
  }
  return { weight, weightRange, style, axes, hasGlyph }
}

/** Whitespace and Unicode formatting controls do not require visible glyphs. */
export function missingBrandGlyphs(metrics: BrandFontMetrics, text: string): string[] {
  return [...new Set(Array.from(text.normalize("NFC")).filter(character => !/[\s\p{Cf}\p{Variation_Selector}]/u.test(character) && !metrics.hasGlyph(character.codePointAt(0)!)))].slice(0, 24)
}
