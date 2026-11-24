import { describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { createElement } from "react"
import { researchSources, researchMapUrl } from "../src/lib/research-evidence"
import { ChatResearchSources } from "../src/components/chat/ChatResearchSources"
import type { ToolCall } from "../src/lib/types"

function call(output: unknown, overrides: Partial<ToolCall> = {}): ToolCall {
  return { id: "recorded-page", name: "web.extract", tier: "green", status: "ok", args: {}, output: JSON.stringify(output), ...overrides }
}
const page = { status: "success", url: "https://seller.example.test/product", title: "Captured phone listing", content: "OLED display. Used condition.",
  images: [{ url: "/phone.png", alt: "Phone front", source_url: "https://misattributed.example.test" }],
  links: [{ url: "/buy", label: "View listing" }], products: [{ name: "Captured phone", price: 42000, currency: "DZD", seller: "Declared shop", url: "/buy" }],
  locations: [{ name: "Shop address", address: "Oran, Algeria", latitude: 35.7, longitude: -0.64 }] }

describe("recorded research evidence", () => {
  it("omits observed site logos and CAPTCHA pictures before the gallery limit", () => {
    const captured = { ...page, products: [], images: [
      { url: "https://fdn.gsmarena.com/vv/assets12/i/logo-fallback.gif", alt: "GSMArena.com" },
      { url: "/captcha.php", alt: "CAPTCHA" },
      { url: "/opaque-image.png", alt: "Site logo" },
      ...Array.from({ length: 4 }, (_, index) => ({ url: `/phone-${index}.jpg`, alt: "Sony Xperia 1 III" })),
    ] }
    const [source] = researchSources([call(captured)])
    expect(source.images.map(image => image.url)).toEqual(Array.from({ length: 4 }, (_, index) => `https://seller.example.test/phone-${index}.jpg`))
    expect(source.images.every(image => image.sourceUrl === page.url)).toBe(true)
  })
  it("shows the complete declared product's pictures instead of related thumbnails without changing the receipt", () => {
    const captured = { ...page, products: [{ ...page.products[0], name: "Sony Xperia 1 III" }], images: [
      { url: "/sony-xperia-5-v.jpg", alt: "Sony Xperia 5 V" },
      { url: "/xperia-1-limited-edition.jpg", alt: "Sony Xperia 1 II limited edition" },
      { url: "/sony-xperia-5-iv.jpg", alt: "Sony Xperia 5 IV" },
      { url: "/xperia-1-vi.jpg", alt: "Sony Xperia 1 VI" },
      { url: "/sony-xperia-1-iii.jpg", alt: "Sony Xperia 1 III Price Algeria", source_url: "https://misattributed.example.test" },
    ] }
    const receipt = call({ result: JSON.stringify(captured) }), originalOutput = receipt.output
    const [source] = researchSources([receipt])
    expect(source.images).toEqual([{ url: "https://seller.example.test/sony-xperia-1-iii.jpg", alt: "Sony Xperia 1 III Price Algeria", sourceUrl: page.url }])
    expect(source.products[0]).toMatchObject({ name: "Sony Xperia 1 III", price: "42000", url: "https://seller.example.test/buy" })
    expect(source.links[0].url).toBe("https://seller.example.test/buy")
    expect(receipt.output).toBe(originalOutput)
    const html = renderToStaticMarkup(createElement(ChatResearchSources, { calls: [receipt] }))
    expect(html).toContain("https://seller.example.test/sony-xperia-1-iii.jpg")
    expect(html).not.toContain("sony-xperia-5-v.jpg")
    expect(html).not.toContain("misattributed.example.test")
  })
  it("matches complete product tokens across Unicode and punctuation without confusing model suffixes", () => {
    const [source] = researchSources([call({ ...page, products: [{ name: "Ｓｏｎｙ Xperia–1 III" }], images: [
      { url: "/nearby.jpg", alt: "Sony Xperia 1 IIIA" },
      { url: "/nearby-two.jpg", alt: "Sony Xperia 1 II" },
      { url: "/normalized.jpg", alt: "SONY Xperia-1 III · Rear" },
      { url: "/Sony%20Xperia%201%20III-front.jpg", alt: "" },
    ] })])
    expect(source.images.map(image => image.url)).toEqual(["https://seller.example.test/normalized.jpg", "https://seller.example.test/Sony%20Xperia%201%20III-front.jpg"])
  })
  it("keeps a generic gallery when declared product names do not identify any captured picture", () => {
    const [source] = researchSources([call({ ...page, products: [{ name: "Sony Xperia 1 III" }], images: [
      { url: "/opaque-a.jpg", alt: "Front view" }, { url: "/opaque-b.jpg", alt: "" }, "/opaque-c.jpg",
    ] })])
    expect(source.images.map(image => image.url)).toEqual(["https://seller.example.test/opaque-a.jpg", "https://seller.example.test/opaque-b.jpg", "https://seller.example.test/opaque-c.jpg"])
    expect(source.images.every(image => image.sourceUrl === page.url)).toBe(true)
  })
  it("uses each declared product's complete name and preserves non-chrome filename substrings", () => {
    const [source] = researchSources([call({ ...page, products: [{ name: "Xperia 1 II" }, { name: "Xperia 5 V" }], images: [
      { url: "/xperia-1-iii.jpg", alt: "Xperia 1 III" },
      { url: "/catalogue.jpg", alt: "Xperia 1 II" },
      { url: "/logotype-study.jpg", alt: "Xperia 5 V" },
    ] })])
    expect(source.images.map(image => image.url)).toEqual(["https://seller.example.test/catalogue.jpg", "https://seller.example.test/logotype-study.jpg"])
  })
  it("does not use an explicitly different numbered model as the only product picture", () => {
    const captured = { ...page, products: [{ name: "Sony Xperia 1 III" }], images: [
      { url: "/sony-xperia-5-v.jpg", alt: "Sony Xperia 5 V" },
    ] }
    expect(researchSources([call(captured)])[0].images).toEqual([])
    const [source] = researchSources([call({ ...captured, images: [...captured.images, { url: "/opaque.jpg", alt: "Front view" }, { url: "/opaque-two.jpg", alt: "" }] })])
    expect(source.images.map(image => image.url)).toEqual(["https://seller.example.test/opaque.jpg", "https://seller.example.test/opaque-two.jpg"])
  })
  it("prefers an exact declared model picture over a longer model-name prefix", () => {
    const [source] = researchSources([call({ ...page, products: [{ name: "Apple iPhone 15" }], images: [
      { url: "/apple-iphone-15-pro.jpg", alt: "Apple iPhone 15 Pro" },
      { url: "/apple-iphone-15.jpg", alt: "Apple iPhone 15" },
    ] })])
    expect(source.images).toEqual([{ url: "https://seller.example.test/apple-iphone-15.jpg", alt: "Apple iPhone 15", sourceUrl: page.url }])
  })
  it("retains contextual pictures and does not guess different families for names without model numbers", () => {
    const [contextual] = researchSources([call({ ...page, products: [{ name: "Sony Xperia 1 III" }], images: [
      { url: "/opaque.jpg", alt: "Sony Xperia 1 III Price Algeria" },
    ] })])
    expect(contextual.images[0].alt).toBe("Sony Xperia 1 III Price Algeria")
    const [unclassified] = researchSources([call({ ...page, products: [{ name: "Acme Camera" }], images: [
      { url: "/opaque.jpg", alt: "Acme Camera Travel" }, { url: "/opaque-two.jpg", alt: "Rear view" },
    ] })])
    expect(unclassified.images.map(image => image.url)).toEqual(["https://seller.example.test/opaque.jpg"])
    const [noMatch] = researchSources([call({ ...page, products: [{ name: "Acme Camera" }], images: [
      { url: "/opaque.jpg", alt: "Acme Travel Camera" }, { url: "/opaque-two.jpg", alt: "Rear view" },
    ] })])
    expect(noMatch.images.map(image => image.url)).toEqual(["https://seller.example.test/opaque.jpg", "https://seller.example.test/opaque-two.jpg"])
  })
  it("does not unwrap a successful-looking inner page from an explicitly failed outer receipt", () => {
    for (const failure of [{ status: "failed", error: "Fetch failed" }, { status: "failed" }, { error: "Fetch failed" }, { status: "cancelled" }, { status: 503 }, { unverified: true }]) {
      expect(researchSources([call({ ...failure, result: JSON.stringify(page) })])).toEqual([])
      expect(researchSources([call({ ...failure, extracted: page })])).toEqual([])
      expect(researchSources([call({ ...page, ...failure })])).toEqual([])
    }
  })
  it("retains pictures, prices, destinations and locations from a nested page receipt", () => {
    const [source] = researchSources([call({ status: "success", extracted: JSON.stringify(page) })])
    expect(source.images[0]).toEqual({ url: "https://seller.example.test/phone.png", alt: "Phone front", sourceUrl: page.url })
    expect(source.products[0]).toMatchObject({ price: "42000", currency: "DZD", url: "https://seller.example.test/buy" })
    expect(source.links[0].url).toBe("https://seller.example.test/buy")
    expect(researchMapUrl(source.locations[0])).toContain("query=35.7%2C-0.64")
  })
  it("retains ordinary Python page captures with empty search-result arrays", () => {
    const captured = { ...page, results: [] }
    for (const output of [captured, { status: "success", extracted: JSON.stringify(captured) }, { status: "success", result: JSON.stringify(captured) }]) {
      const sources = researchSources([call(output)])
      expect(sources).toHaveLength(1)
      expect(sources[0].kind).toBe("page")
      expect(sources[0].images).toHaveLength(1)
      expect(sources[0].products[0].price).toBe("42000")
      expect(sources[0].locations).toHaveLength(1)
    }
    const html = renderToStaticMarkup(createElement(ChatResearchSources, { calls: [call({ status: "success", result: JSON.stringify(captured) })] }))
    expect(html).toContain("https://seller.example.test/phone.png")
    expect(html).toContain("Open listing")
    expect(html).toContain("Open map")
  })
  it("keeps captured page observations ahead of search excerpts regardless of partial status or call order", () => {
    const captured = call({ ...page, status: "partial" })
    const indexed = call({ results: [{ url: page.url, title: "Indexed", snippet: "Indexed" }] })
    for (const calls of [[captured, indexed], [indexed, captured]]) {
      const sources = researchSources(calls)
      expect(sources).toHaveLength(1)
      expect(sources[0].kind).toBe("page")
      expect(sources[0].partial).toBe(true)
      expect(sources[0].title).toBe(page.title)
      expect(sources[0].images).toHaveLength(1)
      expect(sources[0].products[0].price).toBe("42000")
    }
  })
  it("selects a richer later partial capture without mixing its price with an earlier read", () => {
    const initial = { ...page, status: "partial", title: "Initial read", images: [], links: [], locations: [], products: [{ ...page.products[0], price: 37000 }] }
    const sources = researchSources([call(initial), call({ ...page, status: "partial", results: [] })])
    expect(sources).toHaveLength(1)
    expect(sources[0].title).toBe(page.title)
    expect(sources[0].images).toHaveLength(1)
    expect(sources[0].locations).toHaveLength(1)
    expect(sources[0].products).toHaveLength(1)
    expect(sources[0].products[0].price).toBe("42000")
    expect(JSON.stringify(sources)).not.toContain("37000")
  })
  it("retains richer partial observations when a later partial response is poorer", () => {
    const sources = researchSources([call({ ...page, status: "partial" }), call({ ...page, status: "partial", title: "Text-only read", images: [], links: [], products: [], locations: [] })])
    expect(sources[0].title).toBe(page.title)
    expect(sources[0].partial).toBe(true)
    expect(sources[0].images).toHaveLength(1)
    expect(sources[0].products).toHaveLength(1)
  })
  it("prefers a newer completed capture even when it has fewer pictures and a changed price", () => {
    const updated = { ...page, title: "Latest completed page", content: "Latest observed details", images: [], links: [], locations: [], products: [{ ...page.products[0], price: 43000 }] }
    for (const earlierStatus of ["success", "partial"]) {
      const [source] = researchSources([call({ ...page, status: earlierStatus }), call(updated)])
      expect(source.title).toBe(updated.title)
      expect(source.partial).toBe(false)
      expect(source.products[0].price).toBe("43000")
      expect(source.excerpt).toBe(updated.content)
      expect(source.images).toEqual([])
      expect(source.locations).toEqual([])
      expect(JSON.stringify(source)).not.toContain("42000")
    }
  })
  it("keeps a complete page over a richer but partial later read", () => {
    const later = { ...page, status: "partial", title: "Partial later read", images: [...page.images, { url: "/other-phone.png", alt: "Other view", source_url: page.url }], products: [{ ...page.products[0], price: 45000 }] }
    const [source] = researchSources([call(page), call(later)])
    expect(source.title).toBe(page.title)
    expect(source.partial).toBe(false)
    expect(source.products[0].price).toBe("42000")
    expect(source.images).toHaveLength(1)
    expect(JSON.stringify(source)).not.toContain("45000")
  })
  it("uses the later equally rich capture as one coherent observation", () => {
    const updated = { ...page, content: "Current captured details", products: [{ ...page.products[0], price: 43000, seller: "New declaration" }] }
    const [source] = researchSources([call(page), call(updated)])
    expect(source.products).toHaveLength(1)
    expect(source.products[0]).toMatchObject({ price: "43000", seller: "New declaration" })
    expect(source.excerpt).toBe(updated.content)
    expect(JSON.stringify(source)).not.toContain("42000")
    expect(JSON.stringify(source)).not.toContain("Declared shop")
  })
  it("does not create evidence from failed calls, unrelated tools or autonomous recaps", () => {
    expect(researchSources([call(page, { status: "failed" }), call(page, { name: "mcp.unknown" }), call({ result: "Found a phone for 25000 with pictures" }), call({ ...page, unverified: true }), call({ result: JSON.stringify({ ...page, error: "HTTP403" }) })])).toEqual([])
  })
  it("keeps search snippets distinct from observed product and picture fields", () => {
    const [source] = researchSources([call({ results: [{ ...page, snippet: "Indexed price excerpt" }] })])
    expect(source.kind).toBe("search")
    expect(source.images).toEqual([])
    expect(source.products).toEqual([])
    expect(source.locations).toEqual([])
  })
  it("prefers an actual page capture to a duplicate search result", () => {
    const sources = researchSources([call({ results: [{ url: page.url, title: "Indexed", snippet: "Indexed" }] }), call(page)])
    expect(sources).toHaveLength(1)
    expect(sources[0].kind).toBe("page")
    expect(sources[0].title).toBe(page.title)
  })
  it("rejects unsafe or credential-bearing source and media URLs", () => {
    const [source] = researchSources([call({ ...page, images: [{ url: "javascript:alert(1)" }, { url: "file:///private.png" }, { url: "https://user:secret@host.test/photo" }], links: [{ url: "data:text/plain,test" }], products: [{ name: "Phone", url: "javascript:test" }] })])
    expect(source.images).toEqual([])
    expect(source.links).toEqual([])
    expect(source.products[0].url).toBeUndefined()
    expect(researchSources([call({ ...page, url: "https://user:secret@host.test" })])).toEqual([])
  })
  it("omits invalid coordinates and bounds large or corrupt receipt payloads", () => {
    const [source] = researchSources([call({ ...page, locations: [{ latitude: 91, longitude: 200 }, { address: "Observed address", latitude: 100, longitude: 0 }] })])
    expect(source.locations).toEqual([{ name: "", address: "Observed address" }])
    expect(researchSources([call(null, { output: "x".repeat(128001) }), call(null, { output: "{incomplete" })])).toEqual([])
    expect(researchMapUrl({ name: "", address: "Rue A & B, Oran" })).toContain("Rue%20A%20%26%20B%2C%20Oran")
  })
  it("renders source attribution and user-controlled listing/map actions without implying availability", () => {
    const html = renderToStaticMarkup(createElement(ChatResearchSources, { calls: [call(page)] }))
    expect(html).toContain("Retrieved research sources")
    expect(html).toContain("https://seller.example.test/phone.png")
    expect(html).toContain("Open listing")
    expect(html).toContain("Open map")
    expect(html).toContain("Page lists 42000")
    expect(html).toContain("availability need checking")
    expect(html).not.toContain("In stock")
    expect(html).not.toContain("style=")
  })
})
