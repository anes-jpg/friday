import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir } from "node:fs/promises"

const packageRoot = process.argv[2]
const executablePath = process.argv[3]
const origin = process.argv[4] || "http://127.0.0.1:1420"
assert(packageRoot && executablePath, "Provide existing node_modules and Chromium paths")
const { chromium } = createRequire(resolve(packageRoot, "../package.json"))("playwright")
await mkdir("scratch/workbench-qa", { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath })
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" })
const page = await context.newPage()
page.setDefaultTimeout(20000)
const errors = []
page.on("pageerror", error => errors.push(error.message))
try {
  await context.addInitScript(() => {
    if (localStorage.getItem("workbench-fixture")) return
    localStorage.setItem("workbench-fixture", "true")
    localStorage.setItem("friday_onboarded_v1_0", "true")
    const timestamp = new Date().toISOString()
    localStorage.setItem("friday-project-workspace-v2", JSON.stringify({ version: 2, activeId: "alpha", projects: [{ id: "alpha", name: "Workspace QA", kind: "general", responseLanguage: "auto", created_at: timestamp, updated_at: timestamp }], items: [] }))
    localStorage.setItem("friday-workbench-v1", JSON.stringify({ version: 1, documents: [], closed: [], mainId: null, sideId: null, selectedSkills: [], layout: { direction: "horizontal", ratio: 5, explorer: false, dock: true, dockTab: "activity", maximized: "none" } }))
  })
  await page.goto(`${origin}/?surface=console`, { waitUntil: "domcontentloaded" })
  await page.getByRole("button", { name: "Open files", exact: true }).waitFor()
  await page.locator(".project-list button").first().waitFor()
  await page.screenshot({ path: "scratch/workbench-qa/initial.png" })
  await page.locator('input[aria-label="Open workspace files"]').setInputFiles([
    { name: "brief.md", mimeType: "text/markdown", buffer: Buffer.from("# Brief\n\nKeep the source visible.") },
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Original text") },
  ])
  const editor = page.getByRole("textbox", { name: "Edit notes.txt", exact: true })
  await editor.fill("Draft survives switching")
  await page.getByRole("button", { name: "Attach file to next request", exact: true }).click()
  await page.getByRole("tab", { name: "Context", exact: true }).waitFor()
  assert.match(await page.locator(".wb-dock").innerText(), /Draft survives switching/)
  await page.locator(".wb-dock").getByRole("button", { name: "Remove", exact: true }).click()
  await page.getByRole("tab", { name: "brief.md", exact: true }).click()
  await page.getByRole("heading", { name: "Brief", exact: true }).waitFor()
  await page.getByRole("tab", { name: "notes.txt •", exact: true }).click()
  assert.equal(await editor.inputValue(), "Draft survives switching")
  await page.getByRole("button", { name: "Close notes.txt", exact: true }).click()
  await page.getByRole("button", { name: "Keep editing", exact: true }).click()
  await page.getByRole("button", { name: "Move notes.txt to other pane", exact: true }).click()
  assert.equal(await page.locator('.wb-main textarea[aria-label="Edit notes.txt"]').inputValue(), "Draft survives switching")
  await page.getByRole("button", { name: "Split top and bottom", exact: true }).click()
  assert.equal(await page.locator(".wb-split").getAttribute("data-direction"), "vertical")
  await page.getByRole("separator", { name: "Resize file split" }).focus()
  await page.keyboard.press("ArrowUp")
  assert.equal(await page.locator(".wb-split").getAttribute("data-ratio"), "4")
  await page.getByRole("button", { name: "Workspace layout menu", exact: true }).click()
  await page.getByRole("menuitem", { name: "Save layout", exact: true }).click()
  await page.reload({ waitUntil: "domcontentloaded" })
  await editor.waitFor()
  assert.equal(await editor.inputValue(), "Draft survives switching")
  assert.equal(await page.locator(".wb-split").getAttribute("data-direction"), "vertical")
  console.log("PASS: open, edit, switch, close protection, move, resize and restore drafts")
  await page.getByRole("tab", { name: "Workspace", exact: true }).click()
  await page.getByRole("button", { name: "Close brief.md", exact: true }).click()
  await page.getByRole("button", { name: "Extensions", exact: true }).click()
  await page.getByRole("tab", { name: "Marketplace", exact: true }).click()
  const card = page.locator(".extension-card").filter({ has: page.getByRole("heading", { name: "Cited research", exact: true }) })
  await card.getByRole("button", { name: "Preview install" }).click()
  await page.getByRole("button", { name: "Install", exact: true }).click()
  const installed = page.locator(".extension-card").filter({ has: page.getByRole("heading", { name: "Cited research", exact: true }) })
  await installed.getByRole("button", { name: "Enable", exact: true }).click()
  await installed.getByRole("button", { name: "Use in next request", exact: true }).click()
  await page.getByRole("tab", { name: "Context", exact: true }).click()
  assert.match(await page.locator(".wb-dock").innerText(), /Cited research/)
  await page.screenshot({ path: "scratch/workbench-qa/extensions.png" })
  await installed.getByRole("button", { name: "Disable", exact: true }).click()
  assert.doesNotMatch(await page.locator(".wb-dock").innerText(), /Cited research/)
  console.log("PASS: marketplace preview, install, enable, context selection and disable")
  await page.locator('input[aria-label="Open workspace files"]').setInputFiles({ name: "state.openui", mimeType: "text/plain", buffer: Buffer.from('$amount = 10\nroot = Slider($amount, 0, 100, 1, "Amount")') })
  const slider = page.getByRole("slider", { name: "Amount", exact: true })
  await slider.focus()
  await page.keyboard.press("End")
  assert.equal(await slider.inputValue(), "100")
  await page.getByRole("button", { name: "Close state.openui", exact: true }).click()
  await page.keyboard.press("Control+Shift+T")
  assert.equal(await slider.inputValue(), "100")
  await page.getByRole("button", { name: "Close state.openui", exact: true }).click()
  console.log("PASS: OpenUI reactive control survives close and reopen")
  await page.locator('input[aria-label="Open workspace files"]').setInputFiles({ name: "answer.openui", mimeType: "text/plain", buffer: Buffer.from('root = Grid([Title("Generated result"), Text("Source-backed answer")], 2)') })
  await page.getByRole("heading", { name: "Generated result", exact: true }).waitFor()
  await page.getByRole("tab", { name: "Source", exact: true }).click()
  await page.getByRole("textbox", { name: "Edit answer.openui", exact: true }).fill('root = Title("Incomplete')
  await page.getByRole("tab", { name: "Preview", exact: true }).click()
  await page.getByText("This generated view is incomplete.", { exact: false }).waitFor()
  await page.getByRole("tab", { name: "Source", exact: true }).click()
  await page.getByRole("textbox", { name: "Edit answer.openui", exact: true }).fill(JSON.stringify({ component: "Title", title: { invalid: "label" }, subtitle: "Still readable" }))
  await page.getByRole("tab", { name: "Preview", exact: true }).click()
  await page.getByText("Still readable", { exact: true }).waitFor()
  assert.equal(await page.locator(".wb-toolbar").count(), 1)
  await page.screenshot({ path: "scratch/workbench-qa/openui.png" })
  await page.locator('input[aria-label="Open workspace files"]').setInputFiles([
    { name: "data.csv", mimeType: "text/csv", buffer: Buffer.from('Name,Note\nAlpha,"One, two"') },
    { name: "data.json", mimeType: "application/json", buffer: Buffer.from('{"checked":true}') },
    { name: "pixel.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=", "base64") },
  ])
  const previewImage = page.getByRole("img", { name: "pixel.png", exact: true })
  await previewImage.waitFor()
  await page.waitForFunction(() => document.querySelector('.wb-image')?.naturalWidth > 0)
  await page.getByRole("tab", { name: "data.csv", exact: true }).click()
  await page.getByRole("cell", { name: "One, two", exact: true }).waitFor()
  await page.getByRole("tab", { name: "data.json", exact: true }).click()
  assert.match(await page.locator(".wb-side .wb-preview").innerText(), /"checked": true/)
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>",
    "<< /Length 0 >>\nstream\n\nendstream",
  ]
  let pdf = "%PDF-1.4\n"
  const offsets = [0]
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${index + 1} 0 obj\n${object}\nendobj\n` })
  const xref = Buffer.byteLength(pdf)
  pdf += `xref\n0 5\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  await page.locator('input[aria-label="Open workspace files"]').setInputFiles({ name: "preview.pdf", mimeType: "application/pdf", buffer: Buffer.from(pdf) })
  await page.locator('object[aria-label="preview.pdf"]').waitFor()
  const pdfData = await page.locator('object[aria-label="preview.pdf"]').getAttribute("data")
  assert.match(pdfData, /^blob:/)
  assert.match(await page.evaluate(async url => (await fetch(url)).text(), pdfData), /^%PDF-/)
  await page.locator('input[aria-label="Open workspace files"]').setInputFiles({ name: "invalid.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a pdf") })
  await page.getByRole("alert").filter({ hasText: "valid PDF header" }).waitFor()
  console.log("PASS: text context, CSV, JSON, decoded image, PDF blob preview and invalid-PDF recovery")
  await page.setViewportSize({ width: 800, height: 740 })
  if (await page.getByRole("button", { name: "Close AI work panel", exact: true }).isVisible()) await page.getByRole("button", { name: "Close AI work panel", exact: true }).click()
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  await page.screenshot({ path: "scratch/workbench-qa/compact.png" })
  assert.deepEqual(errors, [])
  console.log("PASS: OpenUI incomplete-source recovery, malformed labels, compact window, no page errors")
} finally { await browser.close() }
