import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import assert from "node:assert/strict"

const require = createRequire(path.resolve(process.argv[2], "canvas-paste-loader.js"))
const { chromium } = require("playwright")
const origin = process.argv[4] || "http://127.0.0.1:1501"
const out = path.resolve(process.argv[5] || "scratch/creative-suite-continuation-2026-11-25/paste-browser")
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true })
await context.grantPermissions(["clipboard-read", "clipboard-write"])
const page = await context.newPage(), checks = [], errors = []
page.setDefaultTimeout(20000)
page.on("pageerror", error => errors.push(error.message))
const check = (name, value) => { assert.ok(value, name); checks.push(name); console.log(name) }
const idle = () => page.locator('.brand-studio[aria-busy="false"][data-preview-state="ready"]').waitFor()
const editor = () => page.locator(".brand-canvas-popover")
const close = async () => { if (await editor().count()) { await page.keyboard.press("Escape"); await editor().waitFor({ state: "hidden" }) } }
const save = async () => { await close(); await idle(); await page.getByRole("button", { name: "Save draft", exact: true }).click(); await page.getByRole("status").filter({ hasText: "Brand draft saved. Review it before using these facts." }).waitFor(); return page.evaluate(() => window.rolloutFixture.readBrand().board) }
const snapshot = () => page.evaluate(() => ({ assets: window.rolloutFixture.assetCount(), puts: window.rolloutFixture.calls.filter(c => c.command === "creative_asset_put").length, saved: JSON.stringify(window.rolloutFixture.readBrand()) }))
const tile = label => page.getByRole("button", { name: label, exact: true })
const pasteText = async (target, text) => { await target.focus(); await page.evaluate(text => navigator.clipboard.writeText(text), text); await page.keyboard.press("Control+V") }
const pasted = async name => { await page.getByRole("status").filter({ hasText: name + " imported and checked" }).waitFor(); await idle() }
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80"><path fill="#da7b36" d="M10 70L60 10l50 60z"/></svg>'
let failure
try {
  await page.goto(origin + "/tests/fixtures/brand-client-rollout.html", { waitUntil: "commit" })
  await page.waitForFunction(() => Boolean(window.rolloutFixture))
  await page.getByLabel("Brand / business name", { exact: true }).fill("Atelier Paste")
  await page.getByRole("button", { name: "Brand Studio", exact: true }).click(); await idle()
  const logoTile = tile("Edit original logo")
  check("Image tiles advertise their paste keyboard shortcut", await logoTile.getAttribute("aria-keyshortcuts") === "Control+V Meta+V")
  await pasteText(logoTile, svg); await pasted("pasted-artwork.svg")
  check("Focus returns to the image tile after paste finishes", await logoTile.evaluate(element => element === document.activeElement))
  let board = await save()
  check("A real clipboard Ctrl+V imports SVG into the focused logo tile", board.logo?.name === "pasted-artwork.svg" && !board.screenshot && !board.texture)
  const logoId = board.logo.id
  const downloadPending = page.waitForEvent("download")
  await page.getByRole("button", { name: "Download original logo", exact: true }).click()
  const download = await downloadPending, stream = await download.createReadStream(), chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  check("Pasting retains exact original SVG bytes for export", Buffer.concat(chunks).toString("utf8") === svg)
  await page.getByLabel("Board composition", { exact: true }).selectOption("campaign"); await idle()
  const fourth = tile("Edit environment or signage image")
  await fourth.focus()
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas"); canvas.width = 120; canvas.height = 80
    const ctx = canvas.getContext("2d"); ctx.fillStyle = "#2871bb"; ctx.fillRect(0, 0, 120, 80)
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"))
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })])
  })
  await page.keyboard.press("Control+V"); await pasted("image.png")
  board = await save(); const fourthId = board.applicationSlots[3]
  check("Real binary clipboard paste fills the fourth slot without shifting earlier tiles", board.applicationSlots.slice(0, 3).every(id => id === null) && board.applications.length === 1 && fourthId === board.applications[0].id && board.logo.id === logoId)
  await tile("Edit campaign hero image").click()
  check("Image editor explains paste without opening a file picker", await editor().getByText(/Paste an image or SVG with Ctrl\+V/).isVisible())
  await pasteText(editor().locator("[data-canvas-primary]"), "```svg\n" + svg + "\n```"); await pasted("pasted-artwork.svg")
  check("An editor paste retains keyboard focus in its contextual editor", await editor().locator("[data-canvas-primary]").evaluate(element => element === document.activeElement))
  board = await save(); const heroId = board.applicationSlots[0]
  check("Pasting a generated fenced SVG in the open editor updates only its tile", Boolean(heroId) && heroId !== fourthId && board.applicationSlots[3] === fourthId && board.logo.id === logoId)
  const beforeInvalid = await snapshot()
  await pasteText(fourth, "<html><svg></svg></html>")
  await page.getByRole("alert").filter({ hasText: "Paste an image or plain SVG" }).waitFor()
  check("Pasted HTML is rejected without any native write", JSON.stringify(await snapshot()) === JSON.stringify(beforeInvalid))
  await fourth.evaluate(element => {
    const clipboardData = new DataTransfer()
    for (const name of ["one.svg", "two.svg"]) clipboardData.items.add(new File(['<svg viewBox="0 0 1 1"/>'], name, { type: "image/svg+xml" }))
    element.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }))
  })
  await page.getByRole("alert").filter({ hasText: "Paste one image at a time" }).waitFor()
  check("Multiple clipboard files are rejected as one explicit error", JSON.stringify(await snapshot()) === JSON.stringify(beforeInvalid))
  await pasteText(fourth, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><script>window.canvasPasteExecuted=true</script></svg>')
  await page.getByRole("alert").filter({ hasText: "script is not supported" }).waitFor(); await idle()
  check("SVG paste takes the strict importer and never executes SVG script", JSON.stringify(await snapshot()) === JSON.stringify(beforeInvalid) && await page.evaluate(() => !window.canvasPasteExecuted))
  await tile("Edit board wordmark").click()
  const wordmark = page.getByLabel("Wordmark text", { exact: true })
  await wordmark.fill(""); await pasteText(wordmark, "Clipboard Atelier")
  check("Text inputs retain native Ctrl+V editing and create no image import", await wordmark.inputValue() === "Clipboard Atelier" && (await snapshot()).puts === beforeInvalid.puts)
  await editor().getByRole("button", { name: "Apply to canvas", exact: true }).click(); await idle(); await save()
  const beforeCancel = await snapshot()
  await fourth.click(); await page.evaluate(() => window.rolloutFixture.holdAssetWrite())
  await pasteText(editor().locator("[data-canvas-primary]"), svg)
  await page.waitForFunction(() => window.rolloutFixture.writePending)
  check("Pasted imports lock layout changes while owning their pending write", await page.getByLabel("Board composition", { exact: true }).isDisabled())
  await page.keyboard.press("Escape")
  await page.evaluate(() => window.rolloutFixture.releaseAssetWrite()); await idle()
  board = await save()
  check("Escape cancels pasted artwork and cleans the late native write", board.applicationSlots[0] === heroId && board.applicationSlots[3] === fourthId && (await snapshot()).assets === beforeCancel.assets)
  const beforeLeave = await snapshot()
  await fourth.click(); await page.evaluate(() => window.rolloutFixture.holdAssetWrite())
  await pasteText(editor().locator("[data-canvas-primary]"), svg)
  await page.waitForFunction(() => window.rolloutFixture.writePending)
  await page.getByRole("button", { name: "Client queue fixture", exact: true }).click({ force: true })
  check("The ownership test actually unmounts Brand Studio", await page.locator(".brand-studio").count() === 0)
  await page.evaluate(() => window.rolloutFixture.releaseAssetWrite())
  await page.waitForFunction(count => window.rolloutFixture.assetCount() === count && !window.rolloutFixture.writePending, beforeCancel.assets)
  check("Leaving the canvas during paste does not publish an orphan or change the saved draft", (await snapshot()).saved === beforeLeave.saved)
  await page.getByRole("button", { name: "Brand kit fixture", exact: true }).click()
  await page.getByRole("button", { name: "Brand Studio", exact: true }).click(); await idle()
  await page.reload(); await page.waitForFunction(() => Boolean(window.rolloutFixture))
  if (!await page.locator(".brand-studio").count()) await page.getByRole("button", { name: "Brand Studio", exact: true }).click()
  await idle(); board = await page.evaluate(() => window.rolloutFixture.readBrand().board)
  check("Saved pasted original metadata and exact placements survive reload", board.logo.id === logoId && board.applicationSlots[0] === heroId && board.applicationSlots[3] === fourthId)
  await page.setViewportSize({ width: 390, height: 844 })
  await tile("Edit campaign hero image").click()
  await page.screenshot({ path: path.join(out, "paste-editor-390.png"), fullPage: true })
  await page.screenshot({ path: path.join(out, "paste-editor-390-viewport.png") })
  check("Paste help and editor stay within the narrow viewport", await editor().evaluate(element => { const r = element.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 }))
  await close(); await page.setViewportSize({ width: 1440, height: 1000 })
  await page.screenshot({ path: path.join(out, "pasted-board-desktop.png"), fullPage: true })
  check("Canvas paste has no runtime page errors", errors.length === 0)
} catch (error) { failure = error.stack || String(error); await page.screenshot({ path: path.join(out, "failure.png") }).catch(() => {}) }
finally { await writeFile(path.join(out, "report.json"), JSON.stringify({ result: failure ? "failed" : "passed", checks, errors, failure, limits: ["Real Chromium clipboard text and binary paste into compiled production components; native asset storage is isolated and mocked.", "No private profile, running training, external provider or installed app is used."] }, null, 2)); await browser.close() }
if (failure) throw new Error(failure)
