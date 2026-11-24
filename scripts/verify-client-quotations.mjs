import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import path from "node:path"

const require = createRequire(path.resolve(process.argv[2] || "C:/Users/anesx/node_modules", "quotation-verifier-loader.js"))
const { chromium } = require("playwright")
const executablePath = process.argv[3] || "C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"
const origin = process.argv[4] || "http://127.0.0.1:1473"
const out = path.resolve(process.argv[5] || "scratch/quotation-snapshots-2026-11-13/rendered")
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath })
const context = await browser.newContext({ viewport: { width: 1440, height: 1040 }, acceptDownloads: true, reducedMotion: "reduce" })
const page = await context.newPage(), checks = [], errors = [], screenshots = [], downloads = [], layouts = []
page.setDefaultTimeout(20000)
page.on("pageerror", error => errors.push(error.message))
const check = (name, condition) => { assert.ok(condition, name); checks.push(name) }
const screenshot = async name => { const file = path.join(out, `${name}.png`); await page.screenshot({ path: file, fullPage: true }); screenshots.push(file) }
const region = () => page.getByRole("region", { name: "Client quotations", exact: true })
const openQuotations = async () => { await page.getByRole("tab", { name: "Quotations", exact: true }).click(); await region().waitFor() }
const chooseSource = async (text = /r7 · Texte client fourni/) => { await page.getByLabel("Saved engagement", { exact: true }).click(); await page.getByRole("option", { name: text }).click() }
const selectLanguage = async language => { await page.getByLabel("Quotation language", { exact: true }).click(); await page.getByRole("option", { name: language, exact: true }).click() }
const prepare = async () => { await page.getByRole("button", { name: "Prepare quotation", exact: true }).click(); await page.getByRole("status").filter({ hasText: "Quotation prepared from the reviewed saved version." }).waitFor() }
const copy = async (scope = region()) => { await scope.getByRole("button", { name: "Copy Markdown", exact: true }).click(); await scope.getByRole("status").filter({ hasText: "copied as Markdown" }).waitFor(); return page.evaluate(() => window.quotationFixture.copiedText) }
const download = async (label, scope = region()) => {
  const pending = page.waitForEvent("download"); await scope.getByRole("button", { name: "Download Markdown", exact: true }).click()
  const result = await pending, file = path.join(out, `${label}.md`); await result.saveAs(file)
  const bytes = await readFile(file); downloads.push(file)
  return { text: bytes.toString("utf8"), sha256: createHash("sha256").update(bytes).digest("hex"), name: result.suggestedFilename() }
}
const downloadHtml = async (label, scope = region()) => {
  const before = await page.evaluate(() => JSON.stringify({ quotes: window.quotationFixture.quotes, calls: window.quotationFixture.calls }))
  const pending = page.waitForEvent("download"); await scope.getByRole("button", { name: "Download printable HTML", exact: true }).click()
  const result = await pending, file = path.join(out, `${label}.html`); await result.saveAs(file)
  const bytes = await readFile(file); downloads.push(file)
  const expected = await page.evaluate(async filename => {
    const id = filename.match(/-([0-9a-f]{8})\.html$/)?.[1]
    const quote = window.quotationFixture.quotes.find(value => value.id.startsWith(id))
    if (!quote) throw new Error("Downloaded snapshot identity missing")
    const { clientQuotationHtml } = await import("/src/lib/client-quotation-print.ts")
    return clientQuotationHtml(quote)
  }, result.suggestedFilename())
  check(`${label}: actual UTF-8 HTML matches the exact saved snapshot`, bytes.toString("utf8") === expected)
  check(`${label}: export does not mutate records or call native commands`, await page.evaluate(() => JSON.stringify({ quotes: window.quotationFixture.quotes, calls: window.quotationFixture.calls })) === before)
  return { text: bytes.toString("utf8"), sha256: createHash("sha256").update(bytes).digest("hex"), name: result.suggestedFilename() }
}
const layout = async label => {
  const value = await page.evaluate(() => {
    const host = document.querySelector(".project-main"), quote = document.querySelector(".client-quotations"), table = document.querySelector(".client-quotation-table")
    const box = element => { const value = element?.getBoundingClientRect(); return value ? { left: value.left, right: value.right, width: value.width, height: value.height } : null }
    return { viewport: innerWidth, scrollWidth: document.documentElement.scrollWidth, host: box(host), quote: box(quote), table: box(table), tableScrollWidth: table?.scrollWidth, tableClientWidth: table?.clientWidth }
  })
  layouts.push({ label, ...value }); check(`${label}: page and quotation stay inside the pane`, value.scrollWidth <= value.viewport + 1 && value.quote && value.quote.left >= value.host.left - 1 && value.quote.right <= value.host.right + 1)
}
try {
  await page.goto(`${origin}/tests/fixtures/client-quotations.html`, { waitUntil: "domcontentloaded", timeout: 90000 })
  check("selected exact client starts with its own contact", await page.getByLabel("Contact name (if known)", { exact: true }).inputValue() === "Samira")
  await openQuotations()
  await page.getByLabel("Saved engagement", { exact: true }).click()
  check("service selector includes two exact owned engagements and excludes same-name foreign project", await page.getByRole("option").count() === 2)
  await page.getByRole("option", { name: /r7 · Texte client fourni/ }).click()
  check("French preview uses exact 2400.80 DZD line total", await page.getByRole("region", { name: "Quotation to prepare", exact: true }).locator(".client-quotation-total").innerText().then(text => /2.?400,80 DZD/.test(text)))
  check("French headings and literal supplied item text are visible", await page.getByRole("columnheader", { name: "Désignation", exact: true }).count() === 1 && await page.getByRole("cell", { name: "Planche | marque <script> & aperçu", exact: true }).count() === 1)
  await page.getByRole("tab", { name: "Brief & sources", exact: true }).click()
  await page.getByLabel("Proposed work", { exact: true }).fill("Retained unsaved client scope")
  await openQuotations(); await chooseSource()
  check("dirty client preparation is disabled without clearing its draft", await page.getByRole("button", { name: "Prepare quotation", exact: true }).isDisabled() && await page.evaluate(() => window.quotationFixture.quotes.length === 0))
  await page.getByRole("button", { name: "Save lead", exact: true }).click(); await page.getByText("Client lead saved.", { exact: true }).waitFor()
  await prepare()
  const french = await copy()
  check("French copy escapes quoted markup and pipe cells", french.includes("# Devis") && french.includes("Planche \\| marque &lt;script&gt; &amp; aperçu") && !french.includes("<script>"))
  check("French copy isolates exact total and phone", french.includes("\u20662 400,80 DZD\u2069") && french.includes("\u2066+213 555 010 203\u2069"))
  const frenchFile = await download("quotation-fr")
  check("real French UTF-8 Markdown download matches copied saved snapshot", frenchFile.text === french && /-fr-/.test(frenchFile.name))
  const frenchHtml = await downloadHtml("quotation-fr")
  check("French printable download explains the next printing step", await region().getByRole("status").filter({ hasText: "Open the saved HTML file in a browser and choose Print" }).count() === 1)
  await layout("dark desktop"); await screenshot("quotation-fr-dark-desktop")
  await page.getByRole("button", { name: "Fixture theme", exact: true }).click()
  await layout("light desktop"); await screenshot("quotation-fr-light-desktop")
  await page.getByRole("button", { name: "Review engagement", exact: true }).click(); await selectLanguage("العربية"); await prepare()
  const arabic = await copy(), arabicFile = await download("quotation-ar")
  check("real Arabic download uses Arabic headings and exact isolated DZD amounts", arabicFile.text === arabic && arabic.includes("# عرض سعر") && arabic.includes("سعر الوحدة") && arabic.includes("\u20662 400,80 DZD\u2069"))
  const arabicHtml = await downloadHtml("quotation-ar")
  check("Arabic printable export retains literal terms and RTL document direction", arabicHtml.text.includes('<html lang="ar" dir="rtl">') && arabicHtml.text.includes("&lt;b&gt;original&lt;/b&gt;"))
  const preview = page.getByRole("region", { name: "Prepared quotation preview", exact: true })
  check("Arabic preview is RTL with LTR currency and contact isolates", await preview.getAttribute("dir") === "rtl" && await preview.locator('bdi[dir="ltr"]').count() >= 9)
  await page.setViewportSize({ width: 390, height: 920 }); await layout("Arabic light narrow"); await screenshot("quotation-ar-light-390")
  check("printable export is reachable in the narrow quotation pane", await region().getByRole("button", { name: "Download printable HTML", exact: true }).isVisible())
  check("narrow line items scroll in a keyboard reachable region", await preview.locator(".client-quotation-table").getAttribute("tabindex") === "0")
  await preview.locator(".client-quotation-table").focus()
  const scrollBefore = await preview.locator(".client-quotation-table").evaluate(element => element.scrollLeft)
  await page.keyboard.press("ArrowLeft")
  await page.waitForFunction(previous => document.querySelector(".client-quotation-table")?.scrollLeft !== previous, scrollBefore)
  check("keyboard scroll reveals the remaining Arabic amount columns", await preview.locator(".client-quotation-table").evaluate(element => element.scrollLeft !== 0))
  await page.getByRole("button", { name: "Fixture theme", exact: true }).click(); await screenshot("quotation-ar-dark-390")
  await page.setViewportSize({ width: 1440, height: 1040 })
  await page.getByRole("button", { name: "Remount client fixture", exact: true }).click(); await page.getByRole("button", { name: "Remount client fixture", exact: true }).click(); await openQuotations()
  check("remount retains two prepared immutable versions", await region().locator(".client-quotation-history li").count() === 2)
  await chooseSource(/r7 · Deuxième prestation/)
  check("same-title engagement is selected by its separate record ID", await page.getByRole("region", { name: "Quotation to prepare", exact: true }).locator(".client-quotation-total").innerText().then(text => /2.?500,00 DZD/.test(text)))
  await page.evaluate(() => window.quotationFixture.holdCreate()); await page.getByRole("button", { name: "Prepare quotation", exact: true }).click(); await page.waitForFunction(() => window.quotationFixture.pending)
  await page.getByRole("button", { name: "Same-name client fixture", exact: true }).click(); await openQuotations()
  await page.evaluate(() => window.quotationFixture.releaseCreate()); await page.waitForFunction(() => window.quotationFixture.quotes.length === 3)
  check("delayed preparation retains origin client and cannot replace same-name editor", await page.evaluate(() => window.quotationFixture.quotes[2].clientId === window.quotationFixture.ids.primary) && await region().locator(".client-quotation-history li").count() === 0 && await region().getByText(/Quotation prepared from/).count() === 0)
  await page.getByRole("tab", { name: "Brief & sources", exact: true }).click()
  check("same-name editor still belongs to Yasmine", await page.getByLabel("Contact name (if known)", { exact: true }).inputValue() === "Yasmine")
  await page.getByRole("button", { name: "Primary client fixture", exact: true }).click(); await openQuotations(); await chooseSource()
  await page.evaluate(() => window.quotationFixture.holdCreate()); await page.getByRole("button", { name: "Prepare quotation", exact: true }).click(); await page.waitForFunction(() => window.quotationFixture.pending)
  await page.evaluate(() => { window.quotationFixture.changeSource(window.quotationFixture.ids.service, true); window.quotationFixture.releaseCreate() })
  await region().getByRole("alert").filter({ hasText: "Fixture selected service changed" }).waitFor()
  check("same-revision native raw source change rejects delayed capture without new history", await page.evaluate(() => window.quotationFixture.quotes.length === 3))
  await page.evaluate(() => window.quotationFixture.changeSource(window.quotationFixture.ids.service))
  check("changed source requires an explicit review", await page.getByRole("button", { name: "Review latest engagement", exact: true }).count() === 1 && await page.getByRole("button", { name: "Prepare quotation", exact: true }).isDisabled())
  await page.getByRole("button", { name: "Review latest engagement", exact: true }).click()
  check("reviewing latest source shows changed exact amounts", await page.getByRole("region", { name: "Quotation to prepare", exact: true }).locator(".client-quotation-total").innerText().then(text => /4.?999,95 DZD/.test(text)))
  await region().locator(".client-quotation-history li button").filter({ hasText: /fr · r7/ }).filter({ hasText: /2.?400,80/ }).click()
  check("prior French snapshot remains unchanged after service edit", await copy() === french)
  check("printable snapshot remains byte-identical after service edits", (await downloadHtml("quotation-fr-after-edit")).sha256 === frenchHtml.sha256)
  await page.evaluate(() => window.quotationFixture.failCopy(true))
  await region().getByRole("button", { name: "Copy Markdown", exact: true }).click()
  await region().getByRole("alert").filter({ hasText: "Fixture clipboard unavailable" }).waitFor()
  check("clipboard failure preserves saved quotation and download access", await region().getByRole("region", { name: "Prepared quotation preview", exact: true }).count() === 1 && !await region().getByRole("button", { name: "Download Markdown", exact: true }).isDisabled())
  await page.evaluate(() => window.quotationFixture.failCopy(false))
  await page.evaluate(() => { window.quotationFixture.removeSource(window.quotationFixture.ids.service); window.quotationFixture.removeClient(window.quotationFixture.ids.primary) })
  await page.getByRole("button", { name: "Quotation history", exact: true }).click()
  const history = page.getByRole("region", { name: "Project quotation history", exact: true })
  await history.waitFor(); check("project history retains source/client-deleted versions", await history.locator(".client-quotation-history li").count() === 3)
  await history.locator(".client-quotation-history li button").filter({ hasText: /fr · r7/ }).filter({ hasText: /2.?400,80/ }).click()
  check("removed-source/client snapshot remains locally exportable", await copy(history) === french)
  check("printable snapshot remains byte-identical after source/client removal", (await downloadHtml("quotation-fr-retained-history", history)).sha256 === frenchHtml.sha256)
  await page.evaluate(() => window.quotationFixture.corrupt(true)); await history.getByRole("button", { name: "Reload quotation history", exact: true }).click()
  await history.getByRole("alert").filter({ hasText: "need recovery" }).waitFor()
  check("corrupt history displays a warning while keeping readable exports", await history.locator(".client-quotation-history li").count() === 3 && !await history.getByRole("button", { name: "Download Markdown", exact: true }).isDisabled())
  await page.setViewportSize({ width: 390, height: 920 }); await screenshot("retained-project-history-390")
  await page.getByRole("dialog").press("Escape")
  await page.getByRole("button", { name: "Same-name client fixture", exact: true }).click(); await openQuotations(); await chooseSource(/r7 · Deuxième prestation/)
  check("unreadable project history fails closed for new preparation", await page.getByRole("button", { name: "Prepare quotation", exact: true }).isDisabled())
  check("fixture performed no send, publication or payment command", !await page.evaluate(() => window.quotationFixture.calls.some(command => /send|publish|payment/.test(command))))
  check("zero browser runtime exceptions", errors.length === 0)
  await writeFile(path.join(out, "report.json"), JSON.stringify({ result: "passed", checks: checks.length, checkNames: checks, errors, screenshots, downloads, layouts, scope: "Real client components and local Markdown/printable HTML downloads with isolated native IPC/clipboard; SQLite persistence and physical printing are separate checks." }, null, 2))
  process.stdout.write(JSON.stringify({ result: "passed", checks: checks.length, screenshots: screenshots.length, downloads: downloads.length }) + "\n")
} catch (failure) {
  await screenshot("failure").catch(() => {})
  await writeFile(path.join(out, "failure.json"), JSON.stringify({ result: "failed", checks, errors, message: String(failure), screenshots, layouts }, null, 2))
  throw failure
} finally { await browser.close() }
