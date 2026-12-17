import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

const { chromium } = createRequire(path.resolve(process.argv[2], "font-catalog-check.js"))("playwright")
const executablePath = process.argv[3], origin = process.argv[4], out = path.resolve(process.argv[5])
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath })
const page = await browser.newPage({ viewport: { width: 1440, height: 1040 } })
page.setDefaultTimeout(25000)
const checks = [], errors = [], requestFailures = []
const check = (name, passed) => { assert.ok(passed, name); checks.push(name); console.log(name) }
page.on("pageerror", error => errors.push(error.message))
page.on("requestfailed", request => requestFailures.push({ url: request.url(), failure: request.failure()?.errorText }))
let holdNext = true, held, failure
await page.route("**/scratch/font-library-2026-11-25/catalog.json", async route => {
  if (holdNext) { holdNext = false; held = route; return }
  await route.continue()
})
const collection = () => page.getByRole("region", { name: "Installed font collection" })
const open = () => page.getByText("Browse installed font collection", { exact: true }).click()
try {
  await page.goto(origin + "/tests/fixtures/font-catalog-recovery.html", { waitUntil: "commit" })
  await page.waitForFunction(() => Boolean(window.fontCatalogFixture), null, { timeout: 60000 })
  await open()
  await collection().getByText("Reading the local font collection…", { exact: true }).waitFor()
  await collection().getByRole("alert").waitFor()
  check("A stalled catalog leaves loading and offers an actionable retry", (await collection().getByRole("alert").innerText()).includes("too long") && await collection().getByRole("button", { name: "Refresh font collection" }).isEnabled())
  await page.screenshot({ path: path.join(out, "catalog-timeout.png"), fullPage: true })
  await collection().getByRole("button", { name: "Refresh font collection" }).click()
  await collection().getByLabel("Search fonts", { exact: true }).waitFor()
  check("Retry opens the actual catalog", (await collection().innerText()).includes("223 families"))
  assert.ok(held)
  await held.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ version: 1, commit: "stale", families: [] }) })
  held = undefined
  await page.waitForTimeout(200)
  check("An expired response cannot replace the retried collection", await collection().getByLabel("Search fonts", { exact: true }).isVisible() && await collection().getByRole("alert").count() === 0)
  await open()
  holdNext = true
  await open()
  await collection().getByText("Reading the local font collection…", { exact: true }).waitFor()
  await open()
  check("Closing a pending collection removes its panel", await collection().count() === 0)
  await open()
  await collection().getByLabel("Search fonts", { exact: true }).waitFor()
  assert.ok(held)
  await held.fulfill({ status: 500, body: "Late read failure after close" })
  held = undefined
  await page.waitForTimeout(200)
  check("A closed panel's late failure cannot poison its replacement", await collection().getByRole("alert").count() === 0 && (await collection().innerText()).includes("223 families"))
  await collection().getByLabel("Search fonts", { exact: true }).fill("Amiri")
  check("Search works after recovery", (await collection().getByLabel("Font family", { exact: true }).inputValue()) === "amiri")
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: path.join(out, "catalog-recovered-mobile.png"), fullPage: true })
  check("Recovery creates no original assets or original-font reads", await page.evaluate(() => window.fontCatalogFixture.calls.every(command => command === "font_library_catalog")))
  check("No runtime exceptions", errors.length === 0)
} catch (error) { failure = String(error?.stack || error); await page.screenshot({ path: path.join(out, "failure.png"), timeout: 4000 }).catch(() => {}) }
finally {
  if (held) await held.abort().catch(() => {})
  await writeFile(path.join(out, "report.json"), JSON.stringify({ passed: !failure, checks, errors, requestFailures, failure, limits: ["Actual BrandFontLibrary component and real catalog in an isolated browser fixture; native IPC/storage are mocked. This does not verify the whole Brand Studio or native font loading.", "Native requests are not killed; read-only late replies are ignored by the cancelled/timed-out owner."] }, null, 2))
  await browser.close()
}
if (failure) throw new Error(failure)
