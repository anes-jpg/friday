import { createRequire } from "node:module"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import assert from "node:assert/strict"
import { strFromU8, unzipSync } from "fflate"

const require = createRequire(path.resolve(process.argv[2], "real-mockup-verifier.js"))
const { chromium } = require("playwright")
const origin = process.argv[4], out = path.resolve(process.argv[5] || "scratch/brand-repair-2026-11-16/mockup-workflow")
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true })
const checks = [], errors = [], screenshots = [], downloads = [], remote = [], localSpeechRequests = []
const check = (name, result) => { assert.ok(result, name); checks.push(name) }
page.setDefaultTimeout(30000)
page.on("pageerror", error => errors.push(error.message))
page.on("request", request => {
  const url = new URL(request.url())
  if (/\/audio\/speech$/.test(url.pathname)) localSpeechRequests.push(request.url())
  if (url.protocol.startsWith("http") && !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) remote.push(request.url())
})
const snap = async name => { const file = path.join(out, `${name}.png`); await page.screenshot({ path: file, fullPage: true }); screenshots.push(file) }
const idle = async () => { await page.locator(".brand-studio[data-preview-state=ready]").waitFor(); await page.waitForFunction(() => document.querySelector(".brand-mockup-studio")?.getAttribute("aria-busy") === "false") }
const download = async (label, filename) => { const pending = page.waitForEvent("download"); await page.getByRole("button", { name: label, exact: true }).click(); const item = await pending; const file = path.join(out, filename); await item.saveAs(file); downloads.push(file); return file }
let failure
try {
  await page.goto(origin + "/tests/fixtures/brand-client-rollout.html", { waitUntil: "commit" })
  await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  await page.getByLabel("Brand / business name", { exact: true }).fill("Atelier Atlas")
  await page.getByRole("button", { name: "Brand Studio", exact: true }).click()
  await idle()
  check("Real template workflow opens by default", await page.getByRole("button", { name: "Real mockup templates", exact: true }).getAttribute("aria-pressed") === "true")
  check("Artwork export waits for real originals", await page.getByRole("button", { name: "Export artwork kit", exact: true }).isDisabled())
  check("Finished images can be imported before adding a logo", await page.getByRole("button", { name: "Import finished mockups", exact: true }).isEnabled())
  check("Catalog contains verified individual templates", await page.getByLabel("Real mockup template", { exact: true }).locator("option").count() >= 4)
  const sourceLinks = []
  for (const value of await page.getByLabel("Real mockup template", { exact: true }).locator("option").evaluateAll(nodes => nodes.map(node => node.value))) {
    await page.getByLabel("Real mockup template", { exact: true }).selectOption(value)
    const link = await page.getByRole("link", { name: "View & download template" }).getAttribute("href")
    sourceLinks.push(link)
    check(`Template ${value} links to its own Resource Boy page`, /^https:\/\/resourceboy.com\/mockups\/.+\/$/.test(link))
  }
  check("Catalog never loads third-party previews or sends brand data", remote.length === 0)
  const logo = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 100"><path fill="#df663b" d="M10 90 60 10h40l50 80h-35L80 35 45 90z"/></svg>')
  await page.getByLabel("Import logo", { exact: true }).setInputFiles({ name: "atlas-original.svg", mimeType: "image/svg+xml", buffer: logo })
  await idle()
  const kitPath = await download("Export artwork kit", "artwork-kit.zip")
  const files = unzipSync(new Uint8Array(await readFile(kitPath)))
  check("Downloaded kit preserves exact logo bytes", Buffer.from(files["artwork/logo.svg"]).equals(logo))
  check("Downloaded instructions identify actual selected template", sourceLinks.includes(JSON.parse(strFromU8(files["template-source.json"])).url))
  check("Kit does not pretend to include or render a PSD", strFromU8(files["START-HERE.txt"]).includes("FRIDAY does not edit PSD smart objects") && !Object.keys(files).some(name => /\.psd$/i.test(name)))
  await page.getByLabel("Choose finished mockup images", { exact: true }).setInputFiles({ name: "template.psd", mimeType: "image/vnd.adobe.photoshop", buffer: Buffer.from("8BPS") })
  await page.getByRole("alert").filter({ hasText: "PSD editor" }).waitFor()
  check("PSD selection explains the required finished-image export", await page.locator(".real-mockup-result-grid figure").count() === 0)
  const originalPhoto = await readFile("public/brand-mockups/laptop.jpg")
  await page.getByLabel("Choose finished mockup images", { exact: true }).setInputFiles([{ name: "finished-scene-a.jpg", mimeType: "image/jpeg", buffer: originalPhoto }, { name: "finished-scene-b.jpg", mimeType: "image/jpeg", buffer: originalPhoto }])
  await idle()
  await page.waitForFunction(() => [...document.querySelectorAll(".real-mockup-result-grid img")].length === 2 && [...document.querySelectorAll(".real-mockup-result-grid img")].every(image => image.complete && image.naturalWidth > 0))
  check("Batch import creates two full original-image previews", await page.locator(".real-mockup-result-grid figure").count() === 2)
  const originalPath = await download("Download mockup original 1", "original-scene.jpg")
  check("Mockup original download preserves its exact bytes", (await readFile(originalPath)).equals(originalPhoto))
  const setPath = await download("Export finished set", "finished-set.zip")
  const setFiles = unzipSync(new Uint8Array(await readFile(setPath)))
  check("Finished set keeps both full-size originals without recompression", ["images/01-application.jpg", "images/02-application.jpg"].every(name => Buffer.from(setFiles[name]).equals(originalPhoto)))
  await page.getByRole("button", { name: "Show images on board", exact: true }).click(); await idle()
  check("Application board action uses a composition that actually displays imported mockups", await page.getByLabel("Board composition", { exact: true }).inputValue() === "campaign")
  await snap("desktop-real-mockups")
  await page.getByRole("button", { name: "Fixture theme", exact: true }).click()
  await snap("light-real-mockups")
  await page.setViewportSize({ width: 390, height: 880 })
  await snap("narrow-real-mockups")
  check("Narrow source controls and image gallery do not overflow", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.getByRole("button", { name: "Remove mockup image 2", exact: true }).click()
  await idle()
  check("Removing one application keeps the other intact", await page.locator(".real-mockup-result-grid figure").count() === 1)
  await page.evaluate(() => window.rolloutFixture.holdAssetWrite())
  await page.getByLabel("Choose finished mockup images", { exact: true }).setInputFiles({ name: "cancelled-scene.jpg", mimeType: "image/jpeg", buffer: originalPhoto })
  await page.waitForFunction(() => window.rolloutFixture.writePending)
  await page.locator(".brand-mockup-studio").getByRole("button", { name: "Cancel", exact: true }).click()
  await page.evaluate(() => window.rolloutFixture.releaseAssetWrite())
  await idle()
  check("Cancelling a delayed import leaves the brand unchanged", await page.locator(".real-mockup-result-grid figure").count() === 1)
  await page.getByRole("button", { name: "Confirm facts & save", exact: true }).click()
  await page.getByRole("status").filter({ hasText: "Brand facts reviewed and saved" }).waitFor()
  await page.reload(); await page.waitForFunction(() => Boolean(window.rolloutFixture)); await idle()
  check("Saved finished application survives reload", await page.locator(".real-mockup-result-grid figure").count() === 1)
  await page.getByRole("button", { name: "Quick photo scenes", exact: true }).click()
  await page.locator(".brand-mockup-studio[data-preview-state=ready]").waitFor()
  check("Secondary offline photo compositing still renders", await page.locator(".brand-mockup-preview canvas").evaluate(canvas => canvas.width === 1600 && canvas.height === 1089))
  await snap("secondary-photo-scenes")
  check("No runtime errors or remote asset requests", errors.length === 0 && remote.length === 0)
} catch (error) { failure = error.stack || String(error); await snap("failure").catch(() => {}) }
finally {
  await writeFile(path.join(out, "report.json"), JSON.stringify({ result: failure ? "failed" : "passed", checks: checks.length, names: checks, errors, remote, localSpeechRequests, screenshots, downloads, failure, limits: ["Native storage is mocked. Existing bundled photography tests import/retention, not completed PSD artwork quality.", "Source links are inspected but not opened; native source opening and external PSD editing are separate checks.", "Loopback speech warmup requests are recorded separately from remote asset access."] }, null, 2))
  await browser.close()
}
if (failure) { console.error(failure); process.exitCode = 1 } else console.log(`Passed ${checks.length} mockup-workflow checks; ${screenshots.length} captures, ${downloads.length} downloads.`)
