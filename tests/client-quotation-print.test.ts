import { afterEach, describe, expect, it, vi } from "vitest"
import { clientQuotationHtml, clientQuotationHtmlFilename, downloadClientQuotationHtml, CLIENT_QUOTATION_HTML_MAX_BYTES } from "../src/lib/client-quotation-print"
import type { ClientQuotation } from "../src/lib/client-quotations"

const quote = (patch: Partial<ClientQuotation> = {}): ClientQuotation => ({
  version: 1, id: "b9e83456-0855-4e80-b9b7-2a2dcd8f4eaa", projectId: "atlas", clientId: "4e835ca6-c128-4cb8-90d9-af9a42efab46", clientRevision: 2,
  clientName: "Café Atlas", contactName: "سارة", email: "owner@atlas.example", phone: "+213 555 00 00 00", serviceItemId: "service-atlas", serviceRevision: 7, serviceContentRevision: 4,
  title: "Site vitrine · موقع", customerText: "Atlas : Oran", language: "fr", currency: "DZD", createdAt: "2026-11-13T05:00:00Z",
  lines: [{ id: "8c60bcf9-5401-4404-9a21-b15f1d077b9c", label: "Accueil | الصفحة الرئيسية", quantity: 3, unitCentimes: 120_025 }], terms: "Deux révisions.\nالتسليم بعد مراجعة المحتوى.", totalCentimes: 360_075,
  ...patch,
})
const termsText = (html: string) => html.match(/<p class="terms">([\s\S]*?)<\/p>/)?.[1].replace(/<span class="terms-line" dir="auto">|<\/span>/g, "")
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers() })

describe("printable quotation export", () => {
  it.each(["en", "fr", "ar"] as const)("renders %s from the immutable snapshot with exact monetary isolates", language => {
    const value = quote({ language }), before = JSON.stringify(value), html = clientQuotationHtml(value)
    expect(html).toContain(`<html lang="${language}" dir="${language === "ar" ? "rtl" : "ltr"}">`)
    expect(html).toContain(language === "ar" ? "عرض سعر" : language === "fr" ? "Devis" : "Quotation")
    expect(html).toContain('<bdi dir="ltr">1 200,25 DZD</bdi>'); expect(html).toContain('<bdi dir="ltr">3 600,75 DZD</bdi>')
    expect(html).toContain('<bdi dir="ltr">+213 555 00 00 00</bdi>'); expect(termsText(html)).toBe(value.terms)
    expect(JSON.stringify(value)).toBe(before)
  })
  it("retains malicious supplied text as escaped literals with no active content", () => {
    const html = clientQuotationHtml(quote({ title: '</title><script src="https://x.example">', clientName: 'A & B " < >', contactName: "'quoted'", terms: '</style><img src="https://x.example" onerror="run()">\n[link](javascript:x)' }))
    expect(html).toContain('&lt;/title&gt;&lt;script src=&quot;https://x.example&quot;&gt;')
    expect(html).toContain('&lt;/style&gt;&lt;img src=&quot;https://x.example&quot; onerror=&quot;run()&quot;&gt;')
    expect(html).toContain("&#39;quoted&#39;"); expect(html).toContain('A &amp; B &quot; &lt; &gt;')
    expect(html).not.toMatch(/<(?:script|img|iframe|object|embed|link|form)\b/i)
    expect(html).not.toMatch(/<[^>]+\s(?:on\w+|src|href|style)\s*=/i)
    expect(html).not.toMatch(/url\s*\(|@import/i)
    expect(html).toContain("default-src 'none'"); expect(html).toContain("script-src 'none'"); expect(html).toContain("connect-src 'none'")
  })
  it("preserves complete long multipage content without scroll or height clipping", () => {
    const lines = Array.from({ length: 40 }, (_unused, index) => ({ id: crypto.randomUUID(), label: `${index} ${"ب".repeat(235)}`, quantity: 1, unitCentimes: 1 }))
    const terms = "شروط\n".repeat(1199) + "آخر", html = clientQuotationHtml(quote({ language: "ar", lines, totalCentimes: 40, terms }))
    expect((html.match(/<tr>/g) ?? [])).toHaveLength(41); expect(termsText(html)).toBe(terms)
    expect(html).toContain("table-header-group"); expect(html).toContain("@page { size: A4 portrait; margin: 16mm; }")
    expect(html).not.toMatch(/max-height|overflow\s*:\s*(?:hidden|auto)|position\s*:\s*fixed/i)
    expect(new TextEncoder().encode(html).byteLength).toBeLessThan(CLIENT_QUOTATION_HTML_MAX_BYTES)
  })
  it("formats zero and exact safe-number boundary amounts without floating point loss", () => {
    const base = { id: crypto.randomUUID(), label: "Boundary", unitCentimes: 90_071_992_547, quantity: 100_000 }, tail = { id: crypto.randomUUID(), label: "Tail", unitCentimes: 40_991, quantity: 1 }
    const html = clientQuotationHtml(quote({ lines: [base, tail], totalCentimes: Number.MAX_SAFE_INTEGER }))
    expect(html).toContain("90 071 992 547 409,91 DZD")
    expect(clientQuotationHtml(quote({ lines: [{ ...tail, unitCentimes: 0 }], totalCentimes: 0 }))).toContain("0,00 DZD")
    expect(() => clientQuotationHtml(quote({ lines: [base, { ...tail, unitCentimes: 40_992 }], totalCentimes: Number.MAX_SAFE_INTEGER }))).toThrow()
  })
  it("rejects invalid totals, duplicate lines, NUL and non-snapshot input before download", () => {
    const create = vi.spyOn(URL, "createObjectURL")
    const value = quote()
    for (const invalid of [{ ...value, totalCentimes: 1 }, { ...value, lines: [value.lines[0], value.lines[0]], totalCentimes: 720_150 }, { ...value, terms: "Keep\0text" }, { ...value, version: 2 }]) {
      expect(() => downloadClientQuotationHtml(invalid as ClientQuotation)).toThrow()
    }
    expect(create).not.toHaveBeenCalled()
  })
  it("uses the existing safe snapshot basename with an HTML extension", () => {
    expect(clientQuotationHtmlFilename(quote({ title: 'A:/\\<>"|?*' }))).toMatch(/^A-+?-fr-b9e83456\.html$/)
    expect(clientQuotationHtmlFilename(quote({ language: "ar" }))).toContain("-ar-b9e83456.html")
  })
  it("keeps the language and snapshot identity for long same-title exports", () => {
    const first = quote({ title: "A".repeat(160) }), second = quote({ ...first, id: "1847a83d-7387-4e4a-8e74-ef67b63a545b" })
    expect(clientQuotationHtmlFilename(first)).toMatch(/-fr-b9e83456\.html$/)
    expect(clientQuotationHtmlFilename(second)).toMatch(/-fr-1847a83d\.html$/)
    expect(clientQuotationHtmlFilename(first)).not.toBe(clientQuotationHtmlFilename(second))
  })
  it("uses UTF-8 HTML MIME and cleans the anchor/object URL after a failed click", () => {
    vi.useFakeTimers()
    const click = vi.fn(() => { throw new Error("Download blocked") }), remove = vi.fn(), append = vi.fn()
    const anchor = { href: "", download: "", click, remove }
    vi.stubGlobal("document", { createElement: () => anchor, body: { append } })
    vi.stubGlobal("window", { setTimeout })
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:print-draft"), revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    expect(() => downloadClientQuotationHtml(quote())).toThrow("Download blocked")
    expect((create.mock.calls[0][0] as Blob).type).toBe("text/html;charset=utf-8")
    expect(anchor.download).toMatch(/\.html$/); expect(remove).toHaveBeenCalledOnce()
    vi.runAllTimers(); expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:print-draft")
  })
})

