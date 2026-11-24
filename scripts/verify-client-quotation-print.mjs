import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { createRequire } from "node:module"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { pathToFileURL } from "node:url"

const require = createRequire(path.resolve(process.argv[2], "quotation-print-verifier.js"))
const { chromium } = require("playwright")
const origin = process.argv[4], out = path.resolve(process.argv[5] || "scratch/quotation-print-2026-11-16/rendered")
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const checks = [], results = []
const check = (name, condition) => { assert.ok(condition, name); checks.push(name) }
const sample = language => ({ version: 1, id: randomUUID(), projectId: "quotation-print-qa", clientId: randomUUID(), clientRevision: 2,
  clientName: "Café Atlas · مقهى الأطلس", contactName: "Samira / سميرة", email: "samira@atlas.example", phone: "+213 555 010 203",
  serviceItemId: "quotation-print-service", serviceRevision: 7, serviceContentRevision: 4, title: "Site vitrine / موقع تعريفي", customerText: "Texte client fourni / اسم العميل كما ورد", language, currency: "DZD", createdAt: "2026-11-16T12:00:00Z",
  lines: [{ id: randomUUID(), label: 'Accueil | الرئيسية <script>window.literalPayload=1</script> & aperçu', quantity: 3, unitCentimes: 120_025 }, { id: randomUUID(), label: "Élément gratuit / بند بدون تكلفة", quantity: 1, unitCentimes: 0 }],
  terms: 'Deux révisions après validation des contenus.\nالتسليم بعد مراجعة المحتوى والموافقة على النطاق.\n</style><img src="https://literal.example/image" onerror="window.literalPayload=2">', totalCentimes: 360_075 })
const longTerms = language => {
  const paragraph = language === "ar" ? "يشمل نطاق العمل الصفحات والمحتوى المتفق عليه في النسخة المحفوظة. تتم المراجعة مع العميل قبل التسليم، وتظل البنود غير المؤكدة بحاجة إلى مراجعة واضحة.\n\n" : "Le périmètre comprend les pages et contenus indiqués dans cette version conservée. La révision avec le client précède la livraison ; les conditions non confirmées restent à préciser.\n\n"
  const end = language === "ar" ? "نهاية الشروط المحفوظة." : "FIN DES CONDITIONS CONSERVÉES."
  return paragraph.repeat(100).slice(0, 6000 - end.length) + end
}
const fixtures = []
for (const language of ["fr", "ar"]) {
  const short = sample(language)
  fixtures.push({ name: `${language}-short`, quote: short })
  fixtures.push({ name: `${language}-boundary`, quote: { ...short, id: randomUUID(), lines: [
    { id: randomUUID(), label: (language === "ar" ? "قيمة قصوى محفوظة " : "Montant maximal conservé ") + "X".repeat(180), quantity: 100_000, unitCentimes: 90_071_992_547 },
    { id: randomUUID(), label: "Complément exact / المبلغ المكمل", quantity: 1, unitCentimes: 40_991 }], totalCentimes: Number.MAX_SAFE_INTEGER } })
  const lines = Array.from({ length: 40 }, (_unused, index) => ({ id: randomUUID(), label: (language === "ar" ? `البند ${index + 1}: تخطيط الصفحة وتدقيق المحتوى والنسخة العربية مع مراجعة النطاق المتفق عليه. ` : `Poste ${index + 1} : conception de la page, vérification du contenu et revue du périmètre convenu. `).repeat(4).slice(0, 240), quantity: 1, unitCentimes: index === 0 ? 99_999_999_999 : index === 39 ? 0 : 120_025 }))
  fixtures.push({ name: `${language}-long`, quote: { ...short, id: randomUUID(), lines, terms: longTerms(language), totalCentimes: Number(lines.reduce((sum, line) => sum + BigInt(line.quantity) * BigInt(line.unitCentimes), 0n)) } })
}
let failure
try {
  const source = await browser.newPage()
  await source.goto(`${origin}/tests/fixtures/client-quotations.html`, { waitUntil: "commit", timeout: 180000 })
  await source.waitForFunction(() => Boolean(window.quotationFixture), null, { timeout: 180000 })
  const documents = await source.evaluate(async entries => {
    const { clientQuotationHtml } = await import("/src/lib/client-quotation-print.ts")
    return entries.map(entry => ({ ...entry, html: clientQuotationHtml(entry.quote) }))
  }, fixtures)
  await source.close()
  for (const entry of documents) await writeFile(path.join(out, `${entry.name}.html`), entry.html, "utf8")
  await writeFile(path.join(out, "fixtures.json"), JSON.stringify(fixtures, null, 2), "utf8")
  const entries = documents.map(({ name, quote }) => ({ name, quote }))
  // Also inspect the actual downloads produced by the real client workflow.
  const downloaded = process.argv[6] ? path.resolve(process.argv[6]) : undefined
  if (downloaded) for (const language of ["fr", "ar"]) {
    const html = await readFile(path.join(downloaded, `quotation-${language}.html`), "utf8")
    const name = `${language}-actual-download`
    await writeFile(path.join(out, `${name}.html`), html, "utf8")
    entries.push({ name, language })
  }
  for (const entry of entries) {
    const { name, quote } = entry, language = quote?.language || entry.language
    const context = await browser.newContext({ viewport: { width: 673, height: 1001 }, reducedMotion: "reduce" })
    const page = await context.newPage(), network = [], errors = []
    page.on("request", request => { if (!request.url().startsWith("file:")) network.push(request.url()) })
    page.on("pageerror", error => errors.push(error.message))
    await context.setOffline(true)
    await page.goto(pathToFileURL(path.join(out, `${name}.html`)).href, { waitUntil: "load" })
    check(`${name}: fixed language and direction`, await page.locator("html").getAttribute("lang") === language && await page.locator("html").getAttribute("dir") === (language === "ar" ? "rtl" : "ltr"))
    if (quote) {
      check(`${name}: complete literal terms`, await page.locator(".terms").textContent() === quote.terms)
      check(`${name}: all literal line items`, JSON.stringify(await page.locator("tbody tr td:first-child").allTextContents()) === JSON.stringify(quote.lines.map(line => line.label)))
      check(`${name}: literal snapshot reference`, (await page.locator(".metadata").textContent()).includes(quote.id))
    }
    check(`${name}: no active element or supplied attribute`, await page.locator("script,img,iframe,object,embed,link,form,[onerror],[onclick],[src],[href],[style]").count() === 0)
    check(`${name}: no script payload executed`, await page.evaluate(() => typeof window.literalPayload === "undefined"))
    check(`${name}: each terms line isolates its own text direction`, await page.locator(".terms-line").evaluateAll(nodes => nodes.length > 0 && nodes.every(node => node.getAttribute("dir") === "auto" && getComputedStyle(node).unicodeBidi === "isolate")))
    if (name.endsWith("actual-download")) check(`${name}: Latin bracketed terms use LTR glyph direction after Arabic`, await page.locator(".terms-line").filter({ hasText: "[Texte fourni](https://example.com)" }).evaluate(node => getComputedStyle(node).direction === "ltr"))
    await page.setViewportSize({ width: 390, height: 880 })
    check(`${name}: narrow screen has no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    await page.screenshot({ path: path.join(out, `${name}-narrow.png`), fullPage: true })
    await page.setViewportSize({ width: 673, height: 1001 })
    await page.emulateMedia({ media: "print" })
    const geometry = await page.evaluate(() => {
      const main = document.querySelector("main"), host = main.getBoundingClientRect()
      const outside = [...document.querySelectorAll("td,th,bdi,.terms,.total,header")].flatMap(element => {
        const box = element.getBoundingClientRect()
        return box.left < host.left - 1 || box.right > host.right + 1 ? [{ tag: element.tagName, text: element.textContent.slice(0, 80), left: box.left, right: box.right }] : []
      })
      const numericOverflow = [...document.querySelectorAll("td:not(:first-child)")].filter(element => element.scrollWidth > element.clientWidth + 1).map(element => element.textContent)
      return { mainWidth: host.width, tableWidth: document.querySelector("table").getBoundingClientRect().width, outside, numericOverflow }
    })
    check(`${name}: print columns stay in paper width`, geometry.outside.length === 0 && geometry.numericOverflow.length === 0)
    await page.screenshot({ path: path.join(out, `${name}-print-media.png`), fullPage: true })
    await page.pdf({ path: path.join(out, `${name}.pdf`), preferCSSPageSize: true, printBackground: false, displayHeaderFooter: false })
    check(`${name}: zero outgoing network requests`, network.length === 0)
    check(`${name}: zero runtime errors`, errors.length === 0)
    results.push({ name, language, network, errors, geometry, pdf: `${name}.pdf`, html: `${name}.html` })
    await context.close()
  }
} catch (error) { failure = error.stack || String(error) }
finally {
  await browser.close()
  await writeFile(path.join(out, "browser-report.json"), JSON.stringify({ result: failure ? "failed" : "passed", checks: checks.length, names: checks, results, failure, limits: ["QA PDFs are Chromium print evidence; FRIDAY exports HTML, and physical printer/installed WebView behavior are separate."] }, null, 2), "utf8")
}
if (failure) { console.error(failure); process.exitCode = 1 } else console.log(`Passed ${checks.length} offline-print checks across ${results.length} documents.`)
