import type { ToolCall } from "./types"

type RecordValue = Record<string, unknown>
export interface ResearchImage { url: string; alt: string; sourceUrl: string }
export interface ResearchLink { url: string; label: string }
export interface ResearchProduct { name: string; price: string; currency: string; seller: string; url?: string }
export interface ResearchLocation { name: string; address: string; latitude?: number; longitude?: number }
export interface ResearchSource {
  url: string; title: string; excerpt: string; kind: "page" | "search"; partial: boolean
  images: ResearchImage[]; links: ResearchLink[]; products: ResearchProduct[]; locations: ResearchLocation[]
}

const researchTools = new Set(["web.browse", "web.extract", "browser.snapshot", "browser.scrape", "browser.crawl", "web.fetch"])
function record(value: unknown): RecordValue | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : undefined
}
function text(value: unknown, limit = 500): string {
  return typeof value === "string" ? value.trim().slice(0, limit) : ""
}
export function researchUrl(value: unknown, base?: string): string | undefined {
  if (typeof value !== "string" || !value.trim() || value.startsWith("#") || value.length > 2000 || /[\u0000-\u001f\u007f]/.test(value)) return undefined
  try {
    const url = new URL(value, base)
    if ((url.protocol === "https:" || url.protocol === "http:") && url.hostname && !url.username && !url.password) return url.href
  } catch { /* Invalid captured destinations remain unavailable. */ }
  return undefined
}
function decoded(value: unknown): RecordValue | undefined {
  if (typeof value !== "string") return record(value)
  if (value.length > 128_000) return undefined
  try { return record(JSON.parse(value)) } catch { return undefined }
}
function failedCapture(value: RecordValue): boolean {
  return Boolean(value.error) || value.isError === true || value.unverified === true
    || ["error", "failed", "cancelled", "canceled"].includes(text(value.status).toLowerCase())
    || (typeof value.status === "number" && value.status >= 400)
}
function capture(output: unknown): RecordValue | undefined {
  const outer = decoded(output)
  if (!outer || failedCapture(outer)) return undefined
  for (const key of ["extracted", "result"]) {
    const nested = decoded(outer[key])
    if (nested && ["url", "content", "text_content", "results", "images", "error"].some(field => field in nested)) return nested
  }
  return outer
}
function items(value: unknown): unknown[] { return Array.isArray(value) ? value.slice(0, 24) : [] }
function pictureTokens(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
}
function picturePath(url: string): string {
  const path = new URL(url).pathname
  try { return decodeURIComponent(path) } catch { return path }
}
function pictureStem(url: string): string {
  return picturePath(url).split("/").pop()?.replace(/\.[^/.]+$/, "") || ""
}
function pagePictures(page: RecordValue, sourceUrl: string): ResearchImage[] {
  const candidates: ResearchImage[] = [], seen = new Set<string>()
  const chrome = new Set(["logo", "logos", "favicon", "captcha", "recaptcha", "hcaptcha"])
  for (const value of items(page.images)) {
    const image = record(value), url = researchUrl(typeof value === "string" ? value : image?.url, sourceUrl)
    if (!url || seen.has(url)) continue
    const alt = text(image?.alt, 240)
    if ([alt, picturePath(url)].some(label => pictureTokens(label).split(" ").some(token => chrome.has(token)))) continue
    seen.add(url)
    candidates.push({ url, alt, sourceUrl })
  }
  const names = items(page.products).slice(0, 4).map(value => pictureTokens(text(record(value)?.name))).filter(Boolean)
  const labels = (image: ResearchImage): string[] => [image.alt, pictureStem(image.url)].map(pictureTokens)
  const selected = new Set<ResearchImage>()
  // Exact alt/filename names take priority over ambiguous longer variants.
  // This can show fewer views; the complete original receipt stays available.
  for (const name of names) {
    const exact = candidates.filter(image => labels(image).includes(name))
    const matching = exact.length ? exact : candidates.filter(image => labels(image).some(label => ` ${label} `.includes(` ${name} `)))
    for (const image of matching) selected.add(image)
  }
  const matching = candidates.filter(image => selected.has(image))
  // A named numbered sibling cannot become the sole fallback picture. Derive
  // its family from the declared name; names without numbers stay unclassified.
  const families = names.map(name => {
    const tokens = name.split(" "), modelIndex = tokens.findIndex(token => /\p{N}/u.test(token))
    return modelIndex > 0 ? tokens.slice(0, modelIndex).join(" ") : ""
  }).filter(Boolean)
  const fallback = candidates.filter(image => !families.some(family => labels(image).some(label =>
    ` ${label} `.split(` ${family} `).slice(1).some(tail => /\p{N}/u.test(tail.split(" ")[0])),
  )))
  return (matching.length ? matching : fallback).slice(0, 4).map(image => ({
    ...image, alt: image.alt || text(page.title, 240) || "Picture from source page",
  }))
}
function source(page: RecordValue, kind: ResearchSource["kind"]): ResearchSource | undefined {
  const url = researchUrl(page.url)
  if (!url || failedCapture(page)) return undefined
  const excerpt = text(page.content || page.text_content || page.snippet, 2400)
  const images: ResearchImage[] = [], links: ResearchLink[] = [], products: ResearchProduct[] = [], locations: ResearchLocation[] = []
  const linkUrls = new Set<string>()
  // Search snippets are indexed excerpts, never observed page media or seller facts.
  if (kind === "page") {
    images.push(...pagePictures(page, url))
    for (const value of items(page.links)) {
      const link = record(value), linkUrl = researchUrl(typeof value === "string" ? value : link?.url, url)
      if (!linkUrl || linkUrls.has(linkUrl) || links.length >= 8) continue
      linkUrls.add(linkUrl)
      links.push({ url: linkUrl, label: text(link?.label, 240) || new URL(linkUrl).hostname })
    }
    for (const value of items(page.products).slice(0, 4)) {
      const product = record(value)
      if (!product) continue
      const name = text(product.name), price = typeof product.price === "number" && Number.isFinite(product.price) ? String(product.price) : text(product.price, 100)
      if (!name && !price) continue
      products.push({ name, price, currency: text(product.currency, 40), seller: text(product.seller), url: researchUrl(product.url, url) })
    }
    for (const value of items(page.locations).slice(0, 4)) {
      const location = record(value)
      if (!location) continue
      const name = text(location.name), address = text(location.address)
      const latitude = location.latitude, longitude = location.longitude
      const coordinates = typeof latitude === "number" && typeof longitude === "number" && Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
      if (address || coordinates) locations.push({ name, address, ...(coordinates ? { latitude, longitude } : {}) })
    }
  }
  if (!excerpt && !images.length && !products.length && !locations.length && !links.length) return undefined
  return { url, title: text(page.title, 240) || new URL(url).hostname, excerpt, kind, partial: page.status === "partial", images, links, products, locations }
}

/** Repeated reads remain one coherent capture; prices and addresses never merge. */
function preferSource(previous: ResearchSource, current: ResearchSource): boolean {
  if (previous.kind !== current.kind) return current.kind === "page"
  // A newer completed page is authoritative even when it exposes less media.
  if (!current.partial) return true
  if (!previous.partial) return false
  const richness = (captured: ResearchSource): number[] => [
    Number(captured.images.length > 0) + Number(captured.products.length > 0) + Number(captured.locations.length > 0),
    captured.images.length + captured.products.length + captured.locations.length + captured.links.length,
    Number(Boolean(captured.excerpt)),
  ]
  const earlier = richness(previous), later = richness(current)
  for (let index = 0; index < earlier.length; index++) {
    if (earlier[index] !== later[index]) return later[index] > earlier[index]
  }
  return true // Later equally rich reads replace their earlier snapshot intact.
}

/** Uses only successful recorded research calls; prose and generated UI never create evidence. */
export function researchSources(calls: ToolCall[]): ResearchSource[] {
  const sources: ResearchSource[] = []
  for (const call of calls.slice(0, 48)) {
    if (call.status !== "ok" || !researchTools.has(call.name)) continue
    const page = capture(call.output)
    if (!page) continue
    const observed = source(page, "page")
    // Python includes results: [] on ordinary document captures too.
    if (observed && (!Array.isArray(page.results) || page.results.length === 0)) sources.push(observed)
    for (const value of items(page.results).slice(0, 6)) {
      const result = record(value), excerpt = result && source(result, "search")
      if (excerpt) sources.push(excerpt)
    }
  }
  const byUrl = new Map<string, ResearchSource>()
  for (const current of sources) {
    const previous = byUrl.get(current.url)
    if (!previous || preferSource(previous, current)) byUrl.set(current.url, current)
  }
  return [...byUrl.values()].sort((a, b) => Number(a.kind === "search") - Number(b.kind === "search")).slice(0, 6)
}

export function researchMapUrl(location: ResearchLocation): string | undefined {
  const query = location.latitude !== undefined && location.longitude !== undefined
    ? `${location.latitude},${location.longitude}` : location.address
  return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : undefined
}
