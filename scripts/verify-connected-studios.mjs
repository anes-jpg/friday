import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

// The caller owns the server. This verifier neither builds nor starts one.
const [moduleRoot, executablePath, originValue, outputPath] = process.argv.slice(2)
if (!moduleRoot || !executablePath || !originValue || !outputPath) throw new Error("Usage: node scripts/verify-connected-studios.mjs <existing-playwright-node_modules> <chromium-exe> <existing-loopback-origin> <output-directory>")
const origin = new URL(originValue)
if (origin.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname) || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) throw new Error("Use an exact existing loopback HTTP origin")
const { chromium } = createRequire(path.resolve(moduleRoot, "connected-studios-loader.cjs"))("playwright")
const output = path.resolve(outputPath)
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ executablePath, headless: true })
const checks = [], errors = [], consoleErrors = [], externalRequests = [], downloads = [], geometry = [], unexpectedIpc = []
const check = (label, value) => { assert.ok(value, label); checks.push(label); console.log(`PASS ${label}`) }
let context, page, failure
let unexpectedIpcOffset = 0
const snapshot = async () => {
  const state = await page.evaluate(() => window.connectedStudiosFixture.snapshot())
  unexpectedIpc.push(...state.unexpected.slice(unexpectedIpcOffset).map(command => ({ scenario: state.scenario, command })))
  unexpectedIpcOffset = state.unexpected.length
  return state
}
const callCount = async command => (await snapshot()).calls.filter(value => value.command === command).length
async function start(scenario, theme = "dark", width = 1440, height = 1100) {
  if (context) {
    await snapshot()
    await context.close()
  }
  unexpectedIpcOffset = 0
  context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" })
  await context.route("**/*", async route => {
    const url = new URL(route.request().url())
    if (["http:", "https:"].includes(url.protocol) && url.origin !== origin.origin) { externalRequests.push(url.href); await route.abort("blockedbyclient") }
    else await route.continue()
  })
  page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on("pageerror", error => errors.push(error.message))
  page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()) })
  page.on("download", download => downloads.push(download.suggestedFilename()))
  await page.goto(`${origin.origin}/tests/fixtures/connected-studios.html?scenario=${scenario}&theme=${theme}`, { waitUntil: "domcontentloaded", timeout: 120000 })
  await page.waitForFunction(() => window.connectedStudiosFixture?.snapshot().ready)
  await page.locator(".connected-studios").waitFor()
}
async function bounds(label) {
  const value = await page.locator(".connected-studios").evaluate(element => {
    const rect = element.getBoundingClientRect()
    const controls = [...element.querySelectorAll("button,input,textarea,summary,a")].filter(control => control.getClientRects().length && !control.closest("[role=dialog]")).map(control => { const r = control.getBoundingClientRect(); return { label: control.getAttribute("aria-label") || control.textContent?.trim(), x: r.x, right: r.right, width: r.width } })
    const cards = [...element.querySelectorAll(".studio-card")].map(card => { const r = card.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, right: r.right, scrollWidth: card.scrollWidth, clientWidth: card.clientWidth } })
    return { viewport: innerWidth, pageWidth: document.documentElement.scrollWidth, width: rect.width, x: rect.x, right: rect.right, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth, controls, cards }
  })
  geometry.push({ label, ...value })
  check(`${label}: document and studio pane fit horizontally`, value.pageWidth <= value.viewport + 1 && value.scrollWidth <= value.clientWidth + 1 && value.x >= -1 && value.right <= value.viewport + 1)
  check(`${label}: visible controls fit within the studio pane`, value.controls.every(control => control.width > 0 && control.x >= value.x - 1 && control.right <= value.right + 1))
  check(`${label}: both cards fit their own content bounds`, value.cards.length === 2 && value.cards.every(card => card.scrollWidth <= card.clientWidth + 1 && card.x >= value.x - 1 && card.right <= value.right + 1))
  return value
}
async function openReview() {
  const history = page.locator('[aria-label="Creative request history"]')
  await history.getByRole("button", { name: "Review", exact: true }).click()
  await page.getByRole("dialog").waitFor()
  return page.getByRole("dialog")
}
try {
  await start("review")
  await page.getByText("Review the launch film source change", { exact: true }).waitFor()
  check("Actual ConnectedStudios mounts without a selector/render loop", errors.length === 0)
  check("Mounting and displaying pending work does not confirm or dispatch an operation", await callCount("studio:confirm") === 0 && await callCount("studio:start") === 0)
  const desktop = await bounds("desktop dark")
  check("Wide studio pane lays out the two cards beside each other", Math.abs(desktop.cards[0].y - desktop.cards[1].y) <= 2 && desktop.cards[1].x > desktop.cards[0].x)
  await page.screenshot({ path: path.join(output, "review-desktop-dark.png"), fullPage: true })
  await page.evaluate(() => window.connectedStudiosFixture.panel("narrow"))
  await page.waitForFunction(() => document.querySelector(".connected-studios-fixture").getAttribute("data-pane") === "narrow")
  const pane = await bounds("narrow pane in desktop window")
  check("A narrow workspace pane stacks the cards even in a wide window", pane.cards[1].y > pane.cards[0].y && Math.abs(pane.cards[0].x - pane.cards[1].x) <= 2)
  await page.screenshot({ path: path.join(output, "review-narrow-pane.png"), fullPage: true })

  await start("review", "light", 390, 900)
  check("Narrow light case uses the actual light theme selector", await page.evaluate(() => document.documentElement.dataset.theme) === "light")
  await bounds("390px light")
  const dialog = await openReview()
  const dialogText = await dialog.innerText()
  for (const text of ["openmotion_edit_project", "src/LaunchFilm.tsx", "Reviewed launch sequence", "expectedRevision", "expectedVersionId", "Inspect the exact launch source change", "Apply the reviewed OpenMotion file update", "--- a/src/LaunchFilm.tsx", "+Reviewed launch sequence"]) check(`Native review visibly includes ${text}`, dialogText.includes(text))
  check("Opening Review does not dispatch confirmation", await callCount("studio:confirm") === 0)
  const dialogBounds = await dialog.boundingBox()
  check("Review dialog fits the narrow viewport", dialogBounds && dialogBounds.x >= -1 && dialogBounds.x + dialogBounds.width <= 391)
  await page.screenshot({ path: path.join(output, "review-dialog-narrow-light.png"), fullPage: true })
  await dialog.getByRole("button", { name: "Confirm operation", exact: true }).click()
  await page.waitForFunction(() => window.connectedStudiosFixture.snapshot().calls.some(value => value.command === "studio:confirm"))
  const confirmed = (await snapshot()).calls.filter(value => value.command === "studio:confirm")
  check("Only the explicit Confirm operation control dispatches one confirmation", confirmed.length === 1 && confirmed[0].args.confirmation === "confirm")
  check("Explicit confirmation retains the original request and exact native preview", confirmed[0].args.requestId === (await snapshot()).reviewRequestId && JSON.stringify(confirmed[0].args.preview) === JSON.stringify((await snapshot()).reviewedPreview))

  await start("review")
  const staleDialog = await openReview()
  await page.evaluate(() => window.connectedStudiosFixture.replacePreview())
  await page.waitForFunction(() => { const button = [...document.querySelectorAll('[role="dialog"] button')].find(value => value.textContent?.trim() === "Confirm operation"); return !button || button.disabled })
  check("Replacing the native preview invalidates an already-open confirmation", await callCount("studio:confirm") === 0)
  check("A stale preview cannot leave an enabled Confirm operation control", !(await staleDialog.getByRole("button", { name: "Confirm operation", exact: true }).count()) || !(await staleDialog.getByRole("button", { name: "Confirm operation", exact: true }).isEnabled()))
  await page.screenshot({ path: path.join(output, "review-stale-preview.png"), fullPage: true })

  await start("disconnected")
  const designCard = page.locator(".studio-design-card"), motionCard = page.locator(".studio-motion-card")
  check("Disconnected saved Open Design remains visible after tools are cleared", (await designCard.innerText()).includes("Open Design") && (await designCard.getByRole("button", { name: /connect/i }).count()) > 0)
  check("Disconnected saved OpenMotion remains visible after tools are cleared", (await motionCard.innerText()).includes("OpenMotion") && (await motionCard.getByRole("button", { name: /connect/i }).count()) > 0)
  check("Disconnected saved connections do not offer duplicate setup", await page.getByRole("button", { name: "Add OpenMotion Cloud", exact: true }).count() === 0 && await page.getByRole("button", { name: "Save and connect Open Design", exact: true }).count() === 0)
  await bounds("disconnected desktop")
  await page.screenshot({ path: path.join(output, "disconnected-desktop.png"), fullPage: true })
  await designCard.getByRole("button", { name: /^(reconnect|connect)$/i }).click()
  await motionCard.getByRole("button", { name: /^(reconnect|connect)$/i }).click()
  const reconnects = (await snapshot()).calls.filter(value => value.command === "mcp:connection")
  check("Reconnect uses both existing saved connection identities", reconnects.length === 2 && reconnects.every(value => value.args.connect === true) && reconnects.some(value => value.args.id === "fixture-design") && reconnects.some(value => value.args.id === "fixture-motion"))

  await start("linked-disconnected")
  const linkedDesignCard = page.locator(".studio-design-card"), linkedMotionCard = page.locator(".studio-motion-card")
  const capturedLinks = (await snapshot()).linkedConnections
  check("Disconnected folder studios retain both captured connection identities", capturedLinks.length === 2 && capturedLinks.every(link => link.connectionId === link.bindingConnectionId) && capturedLinks.some(link => link.service === "design" && link.connectionId === "fixture-design") && capturedLinks.some(link => link.service === "motion" && link.connectionId === "fixture-motion"))
  check("Disconnected linked Open Design offers its exact reconnect control", await linkedDesignCard.getByRole("button", { name: "Reconnect Open Design", exact: true }).isVisible())
  check("Disconnected linked OpenMotion offers its exact reconnect control", await linkedMotionCard.getByRole("button", { name: "Reconnect OpenMotion", exact: true }).isVisible())
  check("Disconnected folder studios do not offer duplicate setup", await page.getByRole("button", { name: "Add OpenMotion Cloud", exact: true }).count() === 0 && await page.getByRole("button", { name: "Save and connect Open Design", exact: true }).count() === 0)
  await bounds("linked disconnected desktop")
  await page.screenshot({ path: path.join(output, "linked-disconnected-desktop.png"), fullPage: true })
  await linkedDesignCard.getByRole("button", { name: "Reconnect Open Design", exact: true }).click()
  await linkedMotionCard.getByRole("button", { name: "Reconnect OpenMotion", exact: true }).click()
  const linkedReconnectState = await snapshot()
  const linkedReconnects = linkedReconnectState.calls.filter(value => value.command === "mcp:connection")
  check("Folder studio reconnects use only their exact captured connection identities", linkedReconnects.length === capturedLinks.length && linkedReconnects.every(value => value.args.connect === true && capturedLinks.some(link => link.connectionId === value.args.id)) && capturedLinks.every(link => linkedReconnects.some(value => value.args.id === link.bindingConnectionId)))
  check("Folder studio reconnects never save duplicate connections", linkedReconnectState.calls.every(value => value.command !== "mcp:save"))

  await start("export-completed")
  await page.getByRole("link", { name: /Open short-lived export link/ }).waitFor()
  check("A valid matching export status exposes its remote artifact truthfully", (await page.locator(".studio-motion-card").innerText()).includes("not downloaded to this PC") && await page.getByRole("link", { name: /Open short-lived export link/ }).getAttribute("href") === "https://media.fixture.invalid/owned-export.mp4")
  await page.evaluate(() => window.connectedStudiosFixture.malformedExportStatus())
  await page.getByRole("link", { name: /Open short-lived export link/ }).waitFor({ state: "detached" })
  check("A newer malformed export status cannot expose the previous valid artifact", await page.getByRole("link", { name: /Open short-lived export link/ }).count() === 0)
  const malformedText = await page.locator(".studio-motion-card").innerText()
  check("A newer malformed export status cannot present the previous completed job as current", !malformedText.includes("fixture-owned-export · completed") && !malformedText.includes("product-launch.mp4"))
  check("Malformed export status surfaces a visible receipt error", (await page.getByRole("alert").allTextContents()).some(text => /export|receipt/i.test(text)))
  await page.screenshot({ path: path.join(output, "malformed-export-hidden.png"), fullPage: true })
  await snapshot()
  check("Controlled fixture encountered no unexpected native route", unexpectedIpc.length === 0)
  check("No browser runtime or console errors occurred", errors.length === 0 && consoleErrors.length === 0)
  check("No external requests or downloads occurred", externalRequests.length === 0 && downloads.length === 0)
} catch (error) {
  failure = error instanceof Error ? error.stack : String(error)
  if (page) await page.screenshot({ path: path.join(output, "failure.png"), fullPage: true }).catch(() => {})
} finally {
  const state = page ? await snapshot().catch(() => null) : null
  const report = { checkedAt: new Date().toISOString(), scope: "Actual ConnectedStudios and production adapters/styles with controlled stores and synthetic IPC. No native, remote-service or packaged-app acceptance.", checks, errors, consoleErrors, externalRequests, downloads, geometry, unexpectedIpc, snapshot: state, failure: failure ?? null }
  await writeFile(path.join(output, "report.json"), JSON.stringify(report, null, 2))
  console.log(JSON.stringify({ passed: checks.length, failure: report.failure, report: path.join(output, "report.json") }))
  await browser.close()
}
if (failure) process.exitCode = 1
