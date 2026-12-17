import { createRequire } from "node:module"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import assert from "node:assert/strict"

const require = createRequire(path.resolve(process.argv[2], "brand-font-loader.js"))
const { chromium } = require("playwright")
const origin = process.argv[4], out = path.resolve(process.argv[5] || "scratch/brand-font-loading-2026-11-25/browser")
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const page = await browser.newPage({ viewport: { width: 1440, height: 1040 }, acceptDownloads: true })
const errors = [], checks = [], screenshots = [], downloads = []
page.on("pageerror", error => errors.push(error.message))
await page.addInitScript(() => {
  window.supportingFontDraws = []
  const fillText = CanvasRenderingContext2D.prototype.fillText
  CanvasRenderingContext2D.prototype.fillText = function (...args) {
    if (this.font.includes("BrandSupporting_")) window.supportingFontDraws.push({ text: args[0], font: this.font })
    return fillText.apply(this, args)
  }
})
const check = (name, result) => { assert.ok(result, name); checks.push(name) }
const ready = async () => {
  await page.locator(".brand-studio[data-preview-state=ready]").waitFor()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await page.locator(".brand-studio[data-preview-state=ready]").waitFor()
}
const capture = async name => { const file = path.join(out, name + ".png"); await page.locator(".brand-board-stage").screenshot({ path: file }); screenshots.push(file) }
const download = async (name, filename) => {
  const pending = page.waitForEvent("download")
  await page.getByRole("button", { name, exact: true }).click()
  const result = await pending, file = path.join(out, filename)
  await result.saveAs(file); downloads.push(file); await ready()
  return { bytes: await readFile(file), filename: result.suggestedFilename() }
}
const supportingReads = id => page.evaluate(assetId => window.rolloutFixture.calls.filter(call => call.command === "creative_asset_get" && call.assetId === assetId).length, id)
let failure
try {
  await page.goto(origin + "/tests/fixtures/brand-client-rollout.html", { waitUntil: "commit" })
  await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  await page.getByLabel("Brand / business name", { exact: true }).fill("Atelier Atlas")
  await page.getByRole("button", { name: "Brand Studio", exact: true }).click(); await ready()
  await page.getByLabel("Board composition", { exact: true }).selectOption("personal"); await ready()
  await page.getByLabel("Import primary font file", { exact: true }).setInputFiles(path.resolve("src/assets/fonts/ArchivoBlack-Regular.ttf"))
  await page.getByRole("status").filter({ hasText: "ArchivoBlack-Regular.ttf imported and checked" }).waitFor(); await ready()
  const supportingBytes = await readFile("src/assets/fonts/IBMPlexSans-Regular.woff2")
  await page.getByLabel("Import supporting font file", { exact: true }).setInputFiles(path.resolve("src/assets/fonts/IBMPlexSans-Regular.woff2"))
  await page.getByRole("status").filter({ hasText: "IBMPlexSans-Regular.woff2 imported and checked" }).waitFor(); await ready()
  check("Importing a supporting WOFF2 preserves the custom primary TTF selection", await page.getByRole("combobox", { name: /^Typeface/ }).inputValue() === "custom")
  check("Both real imported font faces are loaded", await page.evaluate(() => ["BrandCustom_", "BrandSupporting_"].every(prefix => [...document.fonts].some(face => face.family.startsWith(prefix) && face.status === "loaded"))))
  for (const layout of ["personal", "typography"]) {
    await page.evaluate(() => { window.supportingFontDraws = [] })
    await page.getByLabel("Board composition", { exact: true }).selectOption(layout); await ready()
    if (layout === "personal") await page.getByLabel("Board wordmark", { exact: true }).fill("Atelier Atlas · Type study")
    await ready()
    check(`${layout} draws its supporting specimen with the imported face`, await page.evaluate(() => window.supportingFontDraws.length > 0))
    await capture(layout + "-desktop")
    const png = await download("Export PNG", layout + "-2x.png")
    check(`${layout} exports a full resolution PNG`, png.bytes.readUInt32BE(16) === 2400 && png.bytes.readUInt32BE(20) === (layout === "personal" ? 3000 : 3600))
  }
  const original = await download("Download original supporting font file", "supporting-original.woff2")
  check("Supporting original download preserves its exact name and bytes", original.filename === "IBMPlexSans-Regular.woff2" && original.bytes.equals(supportingBytes))
  await page.getByRole("button", { name: "Confirm facts & save", exact: true }).click()
  await page.getByRole("status").filter({ hasText: "Brand facts reviewed and saved" }).waitFor()
  await page.reload({ waitUntil: "commit" }); await ready()
  check("Saved reload preserves both font assets", await page.evaluate(() => { const board = window.rolloutFixture.readBrand().board; return board.font === "custom" && board.customFont.name === "ArchivoBlack-Regular.ttf" && board.supportingFont.name === "IBMPlexSans-Regular.woff2" }))
  const missing = await page.evaluate(() => {
    const board = window.rolloutFixture.readBrand().board
    const key = `brand-client-rollout-fixture:asset:${board.assetNamespace}:${board.supportingFont.id}`
    const bytes = localStorage.getItem(key)
    localStorage.removeItem(key)
    return { key, bytes, id: board.supportingFont.id }
  })
  const before = await supportingReads(missing.id)
  for (const layout of ["portrait", "landscape", "campaign", "architecture", "guidelines"]) {
    await page.getByLabel("Board composition", { exact: true }).selectOption(layout); await ready()
    check(`${layout} stays usable with the missing unused supporting font`, !await page.getByRole("button", { name: "Export PNG", exact: true }).isDisabled())
  }
  check("Unrelated compositions never request the missing supporting original", await supportingReads(missing.id) === before)
  await page.getByLabel("Board composition", { exact: true }).selectOption("personal")
  await page.locator(".brand-studio[data-preview-state=error]").waitFor()
  check("Switching to a supporting specimen rejects the missing original", await page.getByRole("button", { name: "Export PNG", exact: true }).isDisabled())
  check("Failed font preview clears stale canvas pixels", await page.locator(".brand-board-figure canvas").evaluate(canvas => canvas.getContext("2d").getImageData(0, 0, 1, 1).data[3] === 0))
  await page.evaluate(({ key, bytes }) => { const corrupted = JSON.parse(bytes); corrupted[0] ^= 1; localStorage.setItem(key, JSON.stringify(corrupted)) }, missing)
  await page.getByRole("button", { name: "Retry board preview", exact: true }).click()
  await page.locator(".brand-board-stage [role=alert]").filter({ hasText: "bytes do not match" }).waitFor()
  check("Changed font bytes are rejected before rendering", (await page.locator(".brand-board-stage [role=alert]").innerText()).includes("bytes do not match"))
  await page.evaluate(({ key, bytes }) => localStorage.setItem(key, bytes), missing)
  await page.getByRole("button", { name: "Retry board preview", exact: true }).click(); await ready()
  check("Restored original recovers the paired specimen", !await page.getByRole("button", { name: "Export PNG", exact: true }).isDisabled())
  await page.setViewportSize({ width: 390, height: 844 }); await ready(); await capture("personal-narrow")
  check("Narrow board stays inside its stage", await page.locator(".brand-board-stage").evaluate(stage => stage.scrollWidth <= stage.clientWidth + 1))
  check("No unhandled page exceptions", errors.length === 0)
} catch (error) { failure = error.stack || String(error); await page.screenshot({ path: path.join(out, "failure.png"), fullPage: true }).catch(() => {}) }
finally {
  await writeFile(path.join(out, "report.json"), JSON.stringify({ result: failure ? "failed" : "passed", checks, errors, screenshots, downloads, failure, limits: ["Real local font bytes and Chromium rendering; native asset storage is mocked by the isolated fixture.", "No installed Windows app, external PSD editor, model provider or publication is tested."] }, null, 2))
  await browser.close()
}
if (failure) throw new Error(failure)
console.log(`Passed ${checks.length} supporting font checks; ${screenshots.length} captures and ${downloads.length} downloads.`)
