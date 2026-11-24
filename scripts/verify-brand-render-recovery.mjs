import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

const require = createRequire(path.resolve(process.argv[2], "brand-render-loader.js"))
const { chromium } = require("playwright")
const origin = process.argv[4], out = path.resolve(process.argv[5] || "scratch/brand-render-repair-2026-11-16/rendered")
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const page = await browser.newPage({ viewport: { width: 1440, height: 1040 }, acceptDownloads: true })
const checks = [], errors = [], screenshots = []
page.on("pageerror", error => errors.push(error.message))
const check = (name, value) => { assert.ok(value, name); checks.push(name) }
const ready = async () => {
  await page.locator(".brand-studio[data-preview-state=ready]").waitFor()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await page.locator(".brand-studio[data-preview-state=ready]").waitFor()
}
const capture = async name => { const target = path.join(out, name + ".png"); await page.locator(".brand-board-stage").screenshot({ path: target }); screenshots.push(target) }
const image = async () => Buffer.from(await page.evaluate(async () => {
  const canvas = document.createElement("canvas"); canvas.width = 320; canvas.height = 640
  const context = canvas.getContext("2d"); context.fillStyle = "#167fd1"; context.fillRect(0, 0, 320, 640)
  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png")); return [...new Uint8Array(await blob.arrayBuffer())]
}))
let failure
try {
  await page.goto(origin + "/tests/fixtures/brand-client-rollout.html", { waitUntil: "commit" })
  await page.waitForFunction(() => Boolean(window.rolloutFixture), null, { timeout: 180000 })
  await page.getByLabel("Brand / business name", { exact: true }).fill("Studio Atlas")
  await page.getByRole("button", { name: "Brand Studio", exact: true }).click(); await ready()
  await page.getByLabel("Import logo", { exact: true }).setInputFiles({ name: "atlas.svg", mimeType: "image/svg+xml", buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path fill="#ffffff" d="M10 90 50 10 90 90z"/></svg>') })
  await page.getByRole("status").filter({ hasText: "atlas.svg imported and checked" }).waitFor(); await ready()
  await page.getByLabel("Import mobile screenshot", { exact: true }).setInputFiles({ name: "blue-screen.png", mimeType: "image/png", buffer: await image() })
  await page.getByRole("status").filter({ hasText: "blue-screen.png imported and checked" }).waitFor(); await ready()
  await page.getByLabel("Board composition", { exact: true }).selectOption("personal"); await ready()
  const missing = await page.evaluate(() => {
    const projectId = window.rolloutFixture.projectIds.project
    const recoveryKey = `friday-brand-recovery-v1:${projectId}`
    const saved = JSON.parse(localStorage.getItem(recoveryKey)), board = saved.draft.board
    const key = `brand-client-rollout-fixture:asset:${board.assetNamespace}:${board.screenshot.id}`, bytes = localStorage.getItem(key)
    localStorage.removeItem(key)
    return { key, bytes, recoveryKey, recovery: localStorage.getItem(recoveryKey), logoId: board.logo.id }
  })
  await page.reload({ waitUntil: "commit" }); await ready()
  check("Missing unused screenshot does not blank the personal identity board", await page.locator(".brand-board-figure canvas").evaluate(canvas => canvas.getContext("2d").getImageData(0, 0, 1, 1).data[3] === 255))
  check("Ignoring unused media preserves its saved metadata and draft", await page.evaluate(key => localStorage.getItem(key), missing.recoveryKey) === missing.recovery)
  await capture("unused-image-personal")
  await page.getByLabel("Board composition", { exact: true }).selectOption("landscape")
  await page.locator(".brand-studio[data-preview-state=error]").waitFor()
  check("A missing visible screenshot reports a preview error", await page.locator(".brand-board-stage [role=alert]").innerText().then(value => value.includes("missing")))
  check("Incomplete board cannot be exported", await page.getByRole("button", { name: "Export PNG", exact: true }).isDisabled())
  check("A failed preview does not display stale board pixels", await page.locator(".brand-board-figure canvas").evaluate(canvas => canvas.getContext("2d").getImageData(0, 0, 1, 1).data[3] === 0))
  await capture("missing-visible-image")
  await page.evaluate(({ key, bytes }) => localStorage.setItem(key, bytes), missing)
  const unchanged = await page.evaluate(key => localStorage.getItem(key), missing.recoveryKey)
  await page.getByRole("button", { name: "Retry board preview", exact: true }).click(); await ready()
  check("Retry recovers the preview without changing the brand draft", await page.evaluate(key => localStorage.getItem(key), missing.recoveryKey) === unchanged)
  check("Recovered board displays the original screenshot pixels", await page.locator(".brand-board-figure canvas").evaluate(canvas => { const pixel = canvas.getContext("2d").getImageData(230, 300, 1, 1).data; return pixel[2] > 180 && pixel[0] < 60 && pixel[3] === 255 }))
  // The template library performs no background artwork composition; native
  // reads of the logo belong to the board preview under test.
  await page.getByLabel("Board composition", { exact: true }).selectOption("personal"); await ready()
  await page.getByRole("button", { name: "Real mockup templates", exact: true }).click()
  const logoReads = () => page.evaluate(id => window.rolloutFixture.calls.filter(call => call.command === "creative_asset_get" && call.assetId === id).length, missing.logoId)
  const initialReads = await logoReads()
  const before = await page.locator(".brand-board-figure canvas").evaluate(canvas => canvas.toDataURL())
  await page.getByLabel("Board wordmark", { exact: true }).fill("Atlas refreshed")
  await page.getByLabel("Industry", { exact: true }).fill("Independent design studio")
  await page.getByLabel("Base color · 500", { exact: true }).fill("#af5829")
  await ready()
  check("Text and palette edits reuse decoded board media", await logoReads() === initialReads)
  check("Text and palette edits still redraw the board", await page.locator(".brand-board-figure canvas").evaluate(canvas => canvas.toDataURL()) !== before)
  await page.getByLabel("Typeface", { exact: false }).selectOption("Archivo Black"); await ready()
  check("Typeface changes invalidate the font/media preparation", await logoReads() === initialReads + 1)
  await capture("recovered-edited-board")
  const pending = page.waitForEvent("download")
  await page.getByRole("button", { name: "Export PNG", exact: true }).click()
  const download = await pending, filename = path.join(out, "recovered-board-2x.png")
  await download.saveAs(filename)
  check("Recovered board produces a real PNG download", download.suggestedFilename() === "brand-board-2x.png")
  await page.setViewportSize({ width: 390, height: 844 }); await ready(); await capture("recovered-narrow-board")
  check("Narrow board stays inside its stage", await page.locator(".brand-board-stage").evaluate(stage => stage.scrollWidth <= stage.clientWidth + 1))
  check("No unhandled rendering exceptions", errors.length === 0)
} catch (error) { failure = error; await page.screenshot({ path: path.join(out, "failure.png"), fullPage: true }).catch(() => {}) }
finally { await writeFile(path.join(out, "report.json"), JSON.stringify({ checks, errors, screenshots, failure: failure?.stack }, null, 2)); await browser.close() }
if (failure) throw failure
console.log(`Passed ${checks.length} brand rendering recovery checks; ${screenshots.length} captures; one real PNG export.`)
