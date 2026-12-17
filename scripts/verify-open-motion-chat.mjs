import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

// Reuse a caller-owned fixture server. This script never builds or starts one.
const [moduleRoot, executablePath, originValue, outputPath] = process.argv.slice(2)
if (!moduleRoot || !executablePath || !originValue || !outputPath) throw new Error("Usage: node scripts/verify-open-motion-chat.mjs <playwright-node_modules> <chromium-exe> <existing-loopback-origin> <output-directory>")
const origin = new URL(originValue)
if (origin.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname) || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) throw new Error("Use an exact existing loopback HTTP origin")
const { chromium } = createRequire(path.resolve(moduleRoot, "open-motion-chat-loader.cjs"))("playwright")
const output = path.resolve(outputPath)
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ executablePath, headless: true })
const checks = [], errors = [], consoleErrors = [], externalRequests = [], downloads = [], geometry = [], unexpectedIpc = []
const check = (label, value) => { assert.ok(value, label); checks.push(label); console.log(`PASS ${label}`) }
let context, page, failure
const snapshot = () => page.evaluate(() => window.openMotionChatFixture.snapshot())
const count = async command => (await snapshot()).calls.filter(call => call.command === command).length
async function start(scenario = "empty", theme = "dark", width = 1100, height = 1100) {
  if (context) { unexpectedIpc.push(...(await snapshot()).unexpected); await context.close() }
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
  await page.goto(`${origin.origin}/tests/fixtures/open-motion-chat.html?scenario=${scenario}&theme=${theme}`, { waitUntil: "domcontentloaded", timeout: 120000 })
  await page.waitForFunction(() => window.openMotionChatFixture?.snapshot().ready)
  await page.locator(".motion-chat").waitFor()
}
async function expand() { const toggle = page.getByRole("button", { name: /Make a video OpenMotion|Make a video A video|Make a video Export/ }); if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click() }
async function bounds(label) {
  const value = await page.locator(".motion-chat").evaluate(element => {
    const rect = element.getBoundingClientRect()
    return { viewport: innerWidth, pageWidth: document.documentElement.scrollWidth, x: rect.x, right: rect.right, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth, controls: [...element.querySelectorAll("button,input,textarea,summary,select,video,a")].filter(control => control.getClientRects().length).map(control => { const bounds = control.getBoundingClientRect(); return { name: control.getAttribute("aria-label") || control.textContent?.trim(), x: bounds.x, right: bounds.right, width: bounds.width } }) }
  })
  geometry.push({ label, ...value })
  check(`${label}: chat panel fits without horizontal overflow`, value.pageWidth <= value.viewport + 1 && value.scrollWidth <= value.clientWidth + 1 && value.x >= -1 && value.right <= value.viewport + 1)
  check(`${label}: every visible control fits the chat panel`, value.controls.every(control => control.width > 0 && control.x >= value.x - 1 && control.right <= value.right + 1))
}
try {
  await start()
  const composer = page.getByRole("textbox", { name: "Message FRIDAY", exact: true })
  await composer.fill("/openmotion Make a concise launch film with exact on-screen copy")
  await composer.press("Enter")
  await page.getByRole("textbox", { name: "What should the video contain?", exact: true }).waitFor()
  check("The actual composer command opens a video brief without sending ordinary chat", await composer.inputValue() === "" && await count("fixture:ordinary-chat") === 0)
  check("The full command brief survives intact", await page.getByRole("textbox", { name: "What should the video contain?", exact: true }).inputValue() === "Make a concise launch film with exact on-screen copy")
  check("The persisted conversation folder wins over the unrelated active folder", await page.locator(".motion-chat").getAttribute("data-project-id") === "video-folder-1")
  await page.getByRole("button", { name: "Prepare video for review", exact: true }).click()
  await page.getByRole("button", { name: "Review", exact: true }).waitFor()
  const submitted = (await snapshot()).calls.find(call => call.command === "studio:start")
  check("Video creation uses the reviewed store with exact conversation and destination", submitted?.args.projectId === "video-folder-1" && submitted.args.origin.kind === "chat" && submitted.args.origin.conversationId === "chat-1" && submitted.args.tool === "openmotion_create_project")
  check("Staging a video request never confirms it automatically", await count("studio:confirm") === 0)
  await page.getByRole("button", { name: "Review", exact: true }).click()
  const review = page.getByRole("region", { name: "Exact OpenMotion action review" })
  await review.waitFor()
  await review.getByText("Exact tool arguments and change preview", { exact: true }).click()
  check("The inline review shows exact native arguments and source preview", (await review.innerText()).includes("openmotion_create_project") && (await review.innerText()).includes("requirements") && (await review.innerText()).includes("Reviewed source change"))
  await review.getByRole("button", { name: "Confirm exact action", exact: true }).click()
  await page.getByText("Project created. Inspect its saved version before linking or exporting.", { exact: true }).waitFor()
  check("Explicit confirmation dispatches once and does not call a created project a finished video", await count("studio:confirm") === 1 && await page.locator("video").count() === 0)
  await bounds("desktop brief and create receipt")
  await page.screenshot({ path: path.join(output, "chat-created-desktop.png"), fullPage: true })

  await start("review")
  await expand()
  await page.getByRole("button", { name: "Review", exact: true }).click()
  await page.evaluate(() => window.openMotionChatFixture.replacePreview())
  await page.waitForFunction(() => [...document.querySelectorAll("button")].find(button => button.textContent?.trim() === "Confirm exact action")?.disabled)
  check("A replaced native preview disables an already-open chat review", await count("studio:confirm") === 0)
  await page.getByRole("button", { name: "Second conversation", exact: true }).click()
  await expand()
  check("Switching conversation removes the prior conversation’s review and receipts", await page.getByRole("region", { name: "Exact OpenMotion action review" }).count() === 0 && await page.getByRole("list", { name: "This conversation’s video requests" }).count() === 0 && await page.locator(".motion-chat").getAttribute("data-project-id") === "video-folder-2")
  await page.getByRole("button", { name: "Harness session", exact: true }).click()
  await expand()
  check("A Harness session cannot borrow a chat receipt with the same raw ID", await page.getByRole("list", { name: "This conversation’s video requests" }).count() === 0)

  await start("linked")
  await expand()
  await page.getByRole("textbox", { name: "Message FRIDAY", exact: true }).fill("Keep my existing draft")
  await page.getByRole("textbox", { name: "What should change in this video?", exact: true }).fill("Shorten the opening and keep the brand words")
  await page.getByRole("button", { name: "Add video edit to chat", exact: true }).click()
  const followUp = await page.getByRole("textbox", { name: "Message FRIDAY", exact: true }).inputValue()
  check("A video follow-up preserves the existing draft and adds exact project/version identity", followUp.startsWith("Keep my existing draft\n\n") && followUp.includes("61111111-2222-4333-8444-555555555555") && followUp.includes("video-version-1") && followUp.includes("Shorten the opening") && followUp.includes("Discover the connected MCP tools"))
  check("Adding a follow-up to the draft performs no remote video action", await count("studio:start") === 0 && await count("studio:confirm") === 0)

  await start("goal")
  await expand()
  await page.getByRole("textbox", { name: "What should change in this video?", exact: true }).fill("A follow-up for the active goal")
  check("Active-goal sessions retain the brief and explain the actual follow-up destination", !(await page.getByRole("button", { name: "Add video edit to chat", exact: true }).isEnabled()) && (await page.locator(".motion-chat").innerText()).includes("Goal inputs form") && await page.getByRole("textbox", { name: "Message FRIDAY", exact: true }).inputValue() === "")

  await start("empty")
  await page.getByRole("textbox", { name: "Message FRIDAY", exact: true }).fill("/openmotion A video that will stay on its original folder")
  await page.getByRole("textbox", { name: "Message FRIDAY", exact: true }).press("Enter")
  await page.evaluate(() => window.openMotionChatFixture.deferNext())
  await page.getByRole("button", { name: "Prepare video for review", exact: true }).click()
  await page.waitForFunction(() => document.querySelector(".motion-chat")?.getAttribute("aria-busy") === "true")
  await page.evaluate(() => window.openMotionChatFixture.moveOwnerRoot())
  await page.waitForFunction(() => document.querySelector(".motion-chat")?.getAttribute("aria-busy") === "false")
  await page.evaluate(() => window.openMotionChatFixture.release())
  check("A same-conversation root change clears local busy state without rebinding or replaying work", await page.locator(".motion-chat").getAttribute("aria-busy") === "false" && await count("studio:start") === 1 && (await snapshot()).entries[0].operation.expectedProjectRoot === "C:/Fixture/Product")
  check("A root change removes stale review and request controls", await page.getByRole("region", { name: "Exact OpenMotion action review" }).count() === 0 && await page.getByRole("list", { name: "This conversation’s video requests" }).count() === 0)

  await start("queued", "light", 390, 950)
  await expand()
  check("A queued remote export has actual queued status and no playable artifact", (await page.getByRole("region", { name: "OpenMotion export result" }).innerText()).includes("OpenMotion export: queued") && await page.locator("video").count() === 0)
  await bounds("390px light queued export")
  await page.evaluate(() => window.openMotionChatFixture.completeExport())
  await page.locator("video").waitFor()
  check("Only a validated completed remote receipt exposes the MP4 preview", await page.locator("video").getAttribute("src") === "https://media.fixture.invalid/launch.mp4" && await page.locator("video").getAttribute("preload") === "none" && (await page.getByRole("region", { name: "OpenMotion export result" }).innerText()).includes("not been downloaded"))
  await bounds("390px light completed export")
  await page.screenshot({ path: path.join(output, "chat-export-narrow-light.png"), fullPage: true })
  await page.evaluate(() => window.openMotionChatFixture.malformedExport())
  await page.locator("video").waitFor({ state: "detached" })
  check("A newer originless workspace export receipt hides the stale playable preview", await page.locator("video").count() === 0)
  unexpectedIpc.push(...(await snapshot()).unexpected)
  check("The isolated chat fixture used no unexpected native routes", unexpectedIpc.length === 0)
  check("No browser runtime or console errors occurred", errors.length === 0 && consoleErrors.length === 0)
  check("Video previews made no external requests or downloads", externalRequests.length === 0 && downloads.length === 0)
} catch (error) {
  failure = error instanceof Error ? error.stack : String(error)
  if (page) await page.screenshot({ path: path.join(output, "failure.png"), fullPage: true }).catch(() => {})
} finally {
  const state = page ? await snapshot().catch(() => null) : null
  const report = { checkedAt: new Date().toISOString(), scope: "Actual OpenMotionChat + FridayComposer and production adapters/styles with synthetic service/IPC state. No native provider, remote service or packaged-app acceptance.", checks, errors, consoleErrors, externalRequests, downloads, geometry, unexpectedIpc, snapshot: state, failure: failure ?? null }
  await writeFile(path.join(output, "report.json"), JSON.stringify(report, null, 2))
  console.log(JSON.stringify({ passed: checks.length, failure: report.failure, report: path.join(output, "report.json") }))
  await browser.close()
}
if (failure) process.exitCode = 1
