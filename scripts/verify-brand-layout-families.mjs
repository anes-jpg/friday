import { createRequire } from "node:module"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import assert from "node:assert/strict"

const require = createRequire(path.resolve(process.argv[2], "brand-layout-loader.js"))
const { chromium } = require("playwright")
const origin = process.argv[4], out = path.resolve(process.argv[5] || "scratch/brand-layout-families-2026-11-13/rendered")
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const page = await browser.newPage({ viewport: { width: 1440, height: 1040 }, acceptDownloads: true })
const errors = [], checks = [], screenshots = [], downloads = []
const applicationOriginals = []
page.on("pageerror", error => errors.push(error.message))
const check = (name, result) => { assert.ok(result, name); checks.push(name) }
const idle = async () => { await page.locator(".brand-studio[data-preview-state=ready]").waitFor(); await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))); await page.locator(".brand-studio[data-preview-state=ready]").waitFor() }
const snap = async name => { const file = path.join(out, name + ".png"); await page.screenshot({ path: file, fullPage: true }); screenshots.push(file) }
let failure
try {
  await page.goto(origin + "/tests/fixtures/brand-client-rollout.html", { waitUntil: "commit", timeout: 60000 })
  await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  await page.getByLabel("Brand / business name", { exact: true }).fill("Atelier Atlas · أطلس")
  await page.getByRole("button", { name: "Brand Studio", exact: true }).click(); await idle()
  await page.getByLabel("Audience", { exact: true }).fill("Independent architecture and design clients")
  await page.getByLabel("Brand personality", { exact: true }).fill("Precise, confident and expressive")
  const logo = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 100"><path fill="#c6b5a4" d="M0 100 55 0h30L30 100zm70 0L125 0h35l-55 100z"/></svg>'
  await page.getByLabel("Import logo", { exact: true }).setInputFiles({ name: "atlas-study.svg", mimeType: "image/svg+xml", buffer: Buffer.from(logo) }); await idle()
  for (let index = 0; index < 6; index++) {
    const bytes = await page.evaluate(async index => {
      const canvas = document.createElement("canvas"); canvas.width = 640; canvas.height = 400
      const context = canvas.getContext("2d"); context.fillStyle = ["#587b82", "#d7c6b8", "#e85d35", "#395e73", "#555555", "#dfbd6c"][index]; context.fillRect(0, 0, 640, 400)
      context.fillStyle = "#111211"; context.font = "42px Segoe UI"; context.fillText(`Application ${index + 1}`, 40, 90)
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png")); return Array.from(new Uint8Array(await blob.arrayBuffer()))
    }, index)
    applicationOriginals.push(Buffer.from(bytes))
    await page.getByLabel("Import application image", { exact: true }).setInputFiles({ name: `application-${index + 1}.png`, mimeType: "image/png", buffer: Buffer.from(bytes) }); await idle()
  }
  check("Six distinct original applications fill the bounded gallery", await page.locator(".brand-application-assets .brand-studio-asset").count() === 6 && await page.getByLabel("Import application image", { exact: true }).isDisabled())
  const downloadOriginal = page.waitForEvent("download")
  await page.getByRole("button", { name: "Download original application 1", exact: true }).click()
  const original = await downloadOriginal; const originalPath = path.join(out, "original-application-1.png"); await original.saveAs(originalPath); downloads.push(originalPath); await idle()
  check("Application original exports with its original filename", original.suggestedFilename() === "application-1.png")
  check("Application original download preserves exact bytes", (await readFile(originalPath)).equals(applicationOriginals[0]))
  const sizes = { portrait: 1500, personal: 1500, campaign: 1800, typography: 1800, architecture: 1800, guidelines: 1600, landscape: 900 }
  const outputs = new Set()
  for (const [layout, height] of Object.entries(sizes)) {
    await page.getByLabel("Board composition", { exact: true }).selectOption(layout); await idle()
    const dimensions = await page.locator(".brand-board-figure canvas").evaluate(canvas => [canvas.width, canvas.height])
    check(`${layout} preview has its intended composition dimensions`, dimensions[0] === 1200 && dimensions[1] === height)
    await snap(layout + "-desktop")
    const pending = page.waitForEvent("download"); await page.getByRole("button", { name: "Export PNG", exact: true }).click()
    const download = await pending, file = path.join(out, layout + "-2x.png"); await download.saveAs(file); downloads.push(file); await idle()
    const bytes = await readFile(file)
    check(`${layout} exports real full-resolution PNG`, bytes.readUInt32BE(16) === 2400 && bytes.readUInt32BE(20) === height * 2)
    outputs.add(bytes.toString("base64"))
    await page.setViewportSize({ width: 390, height: 880 }); await snap(layout + "-narrow")
    check(`${layout} controls remain inside a narrow pane`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    check(`${layout} preserves current brief and original media`, await page.getByLabel("Audience", { exact: true }).inputValue() === "Independent architecture and design clients" && await page.locator(".brand-application-assets .brand-studio-asset").count() === 6)
    await page.setViewportSize({ width: 1440, height: 1040 })
  }
  check("All seven families produce different artwork", outputs.size === 7)
  await page.getByRole("button", { name: "Remove application 6", exact: true }).click(); await idle()
  check("Removing one gallery asset restores the next upload while retaining other originals", await page.locator(".brand-application-assets .brand-studio-asset").count() === 5 && !await page.getByLabel("Import application image", { exact: true }).isDisabled())
  await page.getByRole("button", { name: "Confirm facts & save", exact: true }).click()
  await page.getByRole("status").filter({ hasText: "Brand facts reviewed and saved" }).waitFor()
  await page.reload(); await page.waitForFunction(() => Boolean(window.rolloutFixture)); await idle()
  check("Chosen family, brief and application originals survive saved reload", await page.getByLabel("Board composition", { exact: true }).inputValue() === "landscape" && await page.locator(".brand-application-assets .brand-studio-asset").count() === 5 && await page.getByLabel("Brand personality", { exact: true }).inputValue() === "Precise, confident and expressive")
  check("No runtime exceptions", errors.length === 0)
} catch (error) { failure = error.stack || String(error); await snap("failure").catch(() => {}) }
finally {
  await writeFile(path.join(out, "report.json"), JSON.stringify({ result: failure ? "failed" : "passed", checks: checks.length, names: checks, errors, screenshots, downloads, failure, limits: ["Synthetic application originals exercise placement and byte retention; they are not photorealistic client mockups.", "Browser fixture mocks native storage. No model/image-provider generation or installed UI is claimed."] }, null, 2))
  await browser.close()
}
if (failure) { console.error(failure); process.exitCode = 1 } else console.log(`Passed ${checks.length} layout-family checks; ${screenshots.length} captures and ${downloads.length} downloads.`)
