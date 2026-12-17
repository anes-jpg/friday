import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

const [modulesRoot, chromiumPath, origin, outputPath] = process.argv.slice(2)
if (!modulesRoot || !chromiumPath || !origin || !outputPath) throw new Error("Usage: node scripts/verify-directory-preference.mjs <existing-playwright-node_modules> <chromium-exe> <origin> <output>")
const { chromium } = createRequire(path.resolve(modulesRoot, "directory-preference-loader.js"))("playwright")
const output = path.resolve(outputPath)
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ executablePath: chromiumPath, headless: true })
const checks = [], errors = [], observations = [], captures = []
const fixturePath = "/tests/fixtures/command-shell.html?shortcut=ready"
const preferenceKey = "command-shell-fixture:daily-preferences"
const cases = [
  { name: "1920", width: 1920, height: 1080, scale: 1 },
  { name: "1536-125pct", width: 1536, height: 864, scale: 1.25 },
  { name: "1280", width: 1280, height: 720, scale: 1 },
  { name: "390", width: 390, height: 900, scale: 1 },
]
const forbidden = new Set(["submit_utterance", "extension_save", "extension_read_source", "mcp_save", "mcp_remove", "mcp_connect", "mcp_disconnect", "mcp_oauth_start", "mcp_oauth_open", "mcp_oauth_signout", "start_speech", "speech_start", "start_recording", "barge_in", "cancel_run", "project_command", "app_open", "focus_window"])
const check = (name, passed) => { assert.ok(passed, name); checks.push(name); console.log(name) }
const ready = page => page.waitForFunction(() => {
  const state = window.commandShellFixture?.state()
  return state?.ready && state.launchReady
}, null, { timeout: 120000 })
async function assertPreference(page, size, stage, view) {
  await page.waitForFunction(({ key, expected }) => {
    const state = window.commandShellFixture.state()
    const saved = localStorage.getItem(key)
    return state.preferences.previousWorkView === expected && saved !== null && JSON.parse(saved).previousWorkView === expected
  }, { key: preferenceKey, expected: view })
  check(`${size} ${stage}: ${view} reaches the preferences store and persisted data`, true)
  check(`${size} ${stage}: no project or enum validation error is displayed`, await page.locator(".project-error").count() === 0 && await page.getByText(/invalid_enum_value|Invalid enum value|received 'directory'/).count() === 0)
}
async function assertSafe(page, size, stage) {
  const audit = await page.evaluate(() => ({ calls: window.commandShellFixture.calls, unexpected: window.commandShellFixture.unexpected }))
  assert.deepEqual(audit.unexpected, [], `${size} ${stage}: unexpected IPC`)
  assert.deepEqual(audit.calls.filter(call => forbidden.has(call.command)), [], `${size} ${stage}: prohibited workflow action`)
  check(`${size} ${stage}: no unexpected IPC, provider, install or voice action`, true)
}
async function folderCapture(page, size, theme) {
  await page.evaluate(next => window.commandShellFixture.setTheme(next), theme)
  await page.locator(".folder-directory").waitFor()
  const metrics = await page.locator(".folder-directory").evaluate(element => {
    const rect = element.getBoundingClientRect()
    return { viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio }, documentWidth: document.documentElement.scrollWidth, x: rect.x, width: rect.width, clientWidth: element.clientWidth, scrollWidth: element.scrollWidth }
  })
  check(`${size.name} ${theme}: folder directory stays within the viewport`, metrics.documentWidth <= metrics.viewport.width + 1 && metrics.scrollWidth <= metrics.clientWidth + 1 && metrics.x >= -1 && metrics.x + metrics.width <= metrics.viewport.width + 1)
  const file = `${size.name}-folder-directory-${theme}.png`
  await page.screenshot({ path: path.join(output, file) })
  captures.push(file)
  observations.push({ size: size.name, theme, ...metrics })
}
let activePage
try {
  for (const size of cases) {
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale, reducedMotion: "reduce" })
    const page = await context.newPage()
    activePage = page
    page.setDefaultTimeout(30000)
    page.on("pageerror", error => errors.push({ size: size.name, message: error.message }))
    await page.goto(origin + fixturePath, { waitUntil: "commit", timeout: 120000 })
    await ready(page)
    const openWork = () => page.getByRole("navigation", { name: "FRIDAY navigation", exact: true }).getByRole("button", { name: "Apps", exact: true }).click()
    await openWork()
    await page.locator(".folder-directory").waitFor()
    await assertPreference(page, size.name, "first Work entry", "directory")
    await page.getByRole("button", { name: "Open folder Atelier Atlas · أطلس", exact: true }).click()
    await page.getByRole("heading", { name: "Atelier Atlas · أطلس", exact: true }).waitFor()
    await page.getByRole("tab", { name: "Brand kit", exact: true }).waitFor()
    check(`${size.name}: opening a folder reaches the existing project hub without a saved-preference banner`, await page.locator(".folder-directory").count() === 0 && await page.locator(".project-error").count() === 0)
    await assertPreference(page, size.name, "project hub", "overview")
    await page.locator(".project-view-links").getByRole("button", { name: "Folders", exact: true }).click()
    await page.locator(".folder-directory").waitFor()
    await assertPreference(page, size.name, "return to Folders", "directory")
    await assertSafe(page, size.name, "before reload")
    await page.reload({ waitUntil: "commit", timeout: 120000 })
    await ready(page)
    await assertPreference(page, size.name, "reload restores the saved preference", "directory")
    await openWork()
    await page.locator(".folder-directory").waitFor()
    await assertPreference(page, size.name, "Work after reload", "directory")
    await page.locator(".folder-directory-heading").getByRole("button", { name: "Today", exact: true }).click()
    await page.getByRole("heading", { name: "Make progress.", exact: true }).waitFor()
    check(`${size.name}: explicit Today action still opens the work queue`, await page.locator(".work-command-center").isVisible())
    await assertPreference(page, size.name, "explicit Today action", "today")
    await page.locator(".project-view-links").getByRole("button", { name: "Folders", exact: true }).click()
    await page.locator(".folder-directory").waitFor()
    await assertPreference(page, size.name, "Folders after Today", "directory")
    if (size.width === 1920 || size.width === 390) {
      await folderCapture(page, size, "dark")
      await folderCapture(page, size, "bright")
    }
    await assertSafe(page, size.name, "after reload and Today")
    await context.close()
  }
  assert.deepEqual(errors, [])
  assert.equal(captures.length, 4)
  await writeFile(path.join(output, "report.json"), JSON.stringify({ checks, observations, captures, errors, evidence: "Focused compiled browser check of real command-shell folder/Today navigation and the daily-preference save path with synthetic IPC. No actual provider, speech, installation or native execution." }, null, 2))
  console.log(`${checks.length} directory-preference checks passed; four folder captures saved`)
} catch (failure) {
  const state = activePage && !activePage.isClosed() ? await activePage.evaluate(() => ({ state: window.commandShellFixture?.state(), calls: window.commandShellFixture?.calls, unexpected: window.commandShellFixture?.unexpected, validation: [...document.querySelectorAll(".project-error")].map(element => element.textContent) })).catch(() => null) : null
  await writeFile(path.join(output, "failure.json"), JSON.stringify({ error: String(failure), checks, observations, captures, errors, state }, null, 2))
  throw failure
} finally { await browser.close() }
