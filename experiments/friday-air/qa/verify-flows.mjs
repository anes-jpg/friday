import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const output = resolve(here, "flows")
const playwrightPath = process.argv[2] || "C:/Users/anesx/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright"
const executablePath = process.argv[3] || "C:/Users/anesx/.cache/hyperframes/chrome/chrome-headless-shell/win64-152.0.7977.30/chrome-headless-shell-win64/chrome-headless-shell.exe"
const origin = process.argv[4] || "http://127.0.0.1:1430"
const { chromium } = createRequire(resolve(playwrightPath, "package.json"))("playwright")
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath })
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce", acceptDownloads: true })
const page = await context.newPage()
page.setDefaultTimeout(12000)
const errors = []
const externalRequests = []
const screenshots = []
const checks = []
page.on("pageerror", error => errors.push(error.message))
await context.route("**/*", route => {
  const url = route.request().url()
  if (url.startsWith(origin) || url.startsWith("data:") || url.startsWith("blob:")) return route.continue()
  externalRequests.push(url)
  return route.abort()
})
const flow = page.getByRole("region", { name: "Workflow studio" })
async function open(theme = "nightfall") {
  await page.goto(`${origin}/?theme=${theme}&view=flows`, { waitUntil: "networkidle" })
  await flow.waitFor()
  await page.evaluate(() => document.fonts.ready)
}
async function screenshot(name) {
  const path = resolve(output, `${name}.png`)
  await page.screenshot({ path, fullPage: true })
  screenshots.push(path)
}
async function checkNoOverflow(label) {
  const layout = await page.evaluate(() => ({ viewport: innerWidth, pageWidth: document.documentElement.scrollWidth, flowWidth: document.querySelector(".flows-view").getBoundingClientRect().width }))
  assert(layout.pageWidth <= layout.viewport + 1, `${label}: horizontal page overflow ${JSON.stringify(layout)}`)
  checks.push({ name: label, ...layout })
}

try {
  await open()
  await screenshot("nightfall-desktop-initial")
  await checkNoOverflow("Initial desktop layout")
  const canvasControls = await flow.locator(".flows-canvas-controls").boundingBox()
  const runStrip = await flow.locator(".flows-run-strip").boundingBox()
  const workspace = await flow.locator(".flows-workspace").boundingBox()
  assert(canvasControls && runStrip && workspace)
  assert(canvasControls.y + canvasControls.height <= workspace.y + workspace.height + 1, "Canvas controls must remain inside their card")
  assert(runStrip.y + runStrip.height <= 972, "Run status remains visible above the desktop shell footer")
  checks.push({ name: "Desktop canvas controls and run status stay visible", passed: true })
  assert.equal(await flow.locator(".flows-node").count(), 5)

  await flow.getByRole("tab", { name: "Configure" }).focus()
  await page.keyboard.press("ArrowRight")
  assert.equal(await flow.getByRole("tab", { name: "Output", exact: true }).getAttribute("aria-selected"), "true")
  await page.keyboard.press("Home")
  assert.equal(await flow.getByRole("tab", { name: "Configure" }).getAttribute("aria-selected"), "true")
  checks.push({ name: "Inspector keyboard tabs", passed: true })

  await flow.locator(".flows-node").filter({ hasText: "Find the essentials" }).click()
  await flow.getByLabel("Step name", { exact: true }).fill("Find the useful details")
  await flow.getByLabel("Step model", { exact: true }).selectOption("Local model")
  const instructions = "Read this brief and list the three details a reader can act on. Keep every claim grounded in the supplied text."
  await flow.getByLabel("Step instructions", { exact: true }).fill(instructions)
  await flow.getByLabel("Workflow name", { exact: true }).fill("A thoughtful launch")
  await flow.getByRole("button", { name: "Save", exact: true }).click()
  await page.reload({ waitUntil: "networkidle" })
  await flow.locator(".flows-node").filter({ hasText: "Find the useful details" }).click()
  assert.equal(await flow.getByLabel("Step model", { exact: true }).inputValue(), "Local model")
  assert.equal(await flow.getByLabel("Step instructions", { exact: true }).inputValue(), instructions)
  assert.equal(await flow.getByLabel("Workflow name", { exact: true }).inputValue(), "A thoughtful launch")
  checks.push({ name: "Edit and save/reload owned workflow data", passed: true })

  await flow.getByRole("button", { name: /^Add a step/ }).click()
  const palette = page.getByRole("dialog", { name: "Add a little possibility" })
  await palette.waitFor()
  const search = palette.getByRole("combobox", { name: "Find a workflow step" })
  assert(await search.evaluate(element => element === document.activeElement))
  await search.fill("no-such-step")
  await search.press("ArrowDown")
  await search.press("Enter")
  await palette.getByText("No matching steps", { exact: true }).waitFor()
  await search.fill("review")
  await screenshot("palette-search")
  await search.press("Enter")
  await palette.waitFor({ state: "hidden" })
  assert.equal(await flow.locator(".flows-node").count(), 6)
  assert(await flow.getByRole("button", { name: /^Add a step/ }).evaluate(element => element === document.activeElement))
  await flow.getByRole("button", { name: /^Add a step/ }).click()
  await palette.getByRole("combobox").fill("copy")
  await palette.getByRole("combobox").press("Enter")
  await palette.waitFor({ state: "hidden" })
  assert.equal(await flow.locator(".flows-node").count(), 7)
  assert(await flow.getByRole("button", { name: /^Add a step/ }).isDisabled())
  assert(await flow.getByLabel("Step name", { exact: true }).evaluate(element => element === document.activeElement), "Full palette returns focus to the newly added step name")
  await flow.getByRole("button", { name: "Remove this step", exact: true }).click()
  assert.equal(await flow.locator(".flows-node").count(), 6)
  assert(await flow.getByRole("button", { name: /^Add a step/ }).isEnabled())
  checks.push({ name: "Palette search, zero-result keyboard safety, additions, capacity and removal", passed: true })

  await flow.getByLabel("Step instructions", { exact: true }).fill("")
  await flow.getByRole("button", { name: "Run preview", exact: true }).click()
  assert.equal(await flow.getByRole("button", { name: "Stop preview", exact: true }).count(), 0)
  await flow.getByLabel("Step instructions", { exact: true }).fill("Write a thoughtful, grounded announcement using the brief and voice direction.")
  await flow.getByRole("button", { name: "Run preview", exact: true }).click()
  await flow.getByRole("button", { name: "Stop preview", exact: true }).waitFor()
  assert(await flow.getByLabel("Step instructions", { exact: true }).isDisabled())
  await page.waitForFunction(() => document.querySelectorAll(".flows-node[data-status='complete']").length >= 1)
  await flow.getByRole("button", { name: "Stop preview", exact: true }).click()
  await flow.getByRole("status").filter({ hasText: "Preview stopped" }).waitFor()
  const stoppedCount = await flow.locator(".flows-node[data-status='complete']").count()
  const stoppedTime = await flow.locator(".flows-run-strip > div > span").first().textContent()
  await page.waitForTimeout(1400)
  assert.equal(await flow.locator(".flows-node[data-status='complete']").count(), stoppedCount)
  assert.equal(await flow.locator(".flows-run-strip > div > span").first().textContent(), stoppedTime)
  await screenshot("stopped-preview")
  checks.push({ name: "Validation, running field lock, stop prevents later steps/timer updates", passed: true })

  await flow.getByRole("button", { name: "Run preview", exact: true }).click()
  await flow.getByRole("status").filter({ hasText: "Your example draft is ready" }).waitFor({ timeout: 12000 })
  assert.equal(await flow.locator(".flows-node[data-status='complete']").count(), 6)
  assert.equal(await flow.getByRole("tab", { name: "Output", exact: true }).getAttribute("aria-selected"), "true")
  assert.match(await flow.locator(".flows-result pre").textContent(), /Example draft for this demo/)
  await flow.locator(".flows-inspector").scrollIntoViewIfNeeded()
  await screenshot("completed-preview")
  const downloaded = page.waitForEvent("download")
  await flow.getByRole("button", { name: "Download workflow JSON", exact: true }).click()
  const download = await downloaded
  assert.equal(download.suggestedFilename(), "a-thoughtful-launch.json")
  const downloadedPath = resolve(output, "downloaded-workflow.json")
  await download.saveAs(downloadedPath)
  const exported = JSON.parse(await readFile(downloadedPath, "utf8"))
  assert.equal(exported.version, 1)
  assert.equal(exported.mode, "demo")
  assert.equal(exported.nodes.length, 6)
  assert.equal(exported.connections.length, 6)
  assert.equal(exported.nodes.find(node => node.id === "research").prompt, instructions)
  checks.push({ name: "Complete run, selected output and exported editable graph", passed: true })

  await flow.getByRole("button", { name: "Restore example", exact: true }).click()
  assert.equal(await flow.locator(".flows-node").count(), 5)
  assert.equal(await flow.getByLabel("Workflow name", { exact: true }).inputValue(), "Product launch story")
  await flow.getByRole("button", { name: "Save", exact: true }).click()
  checks.push({ name: "Restore example reconnects the five starter nodes", passed: true })

  for (const theme of ["daylight", "nightfall", "bloom"]) {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await open(theme)
    await checkNoOverflow(`${theme} desktop`)
    assert(await flow.locator(".flows-board").isVisible())
    await flow.getByRole("button", { name: "Zoom in", exact: true }).click()
    await flow.getByRole("button", { name: "Zoom out", exact: true }).click()
    await flow.getByRole("button", { name: "Fit workflow to canvas", exact: true }).click()
    await screenshot(`${theme}-desktop`)
    await page.setViewportSize({ width: 390, height: 844 })
    await checkNoOverflow(`${theme} mobile`)
    assert(await flow.locator(".flows-mobile-steps").isVisible())
    assert(!(await flow.locator(".flows-board").isVisible()))
    await screenshot(`${theme}-mobile`)
    await flow.locator(".flows-step").filter({ hasText: "Brand voice" }).click()
    await flow.getByLabel("Step instructions", { exact: true }).scrollIntoViewIfNeeded()
    assert.match(await flow.getByLabel("Step instructions", { exact: true }).inputValue(), /thoughtful teammate/)
    await screenshot(`${theme}-mobile-inspector`)
  }
  await page.setViewportSize({ width: 1440, height: 1000 })
  await open("nightfall")
  const reduced = await flow.locator(".flows-plane").evaluate(element => getComputedStyle(element).transitionDuration)
  assert.equal(reduced, "0s")
  assert.deepEqual(errors, [])
  assert.deepEqual(externalRequests, [])
  const report = { status: "passed", checks, screenshots, pageErrors: errors, externalRequests, reducedMotionTransition: reduced }
  await writeFile(resolve(output, "verification.json"), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
} catch (error) {
  await screenshot("failure")
  await writeFile(resolve(output, "failure.json"), JSON.stringify({ error: String(error), checks, pageErrors: errors, externalRequests }, null, 2))
  throw error
} finally { await browser.close() }
