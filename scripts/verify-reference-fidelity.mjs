import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

const [modulesRoot, chromiumPath, origin, outputPath, onlySize] = process.argv.slice(2)
if (!modulesRoot || !chromiumPath || !origin || !outputPath) throw new Error("Usage: node scripts/verify-reference-fidelity.mjs <node_modules> <chromium-exe> <origin> <output>")
const { chromium } = createRequire(path.resolve(modulesRoot, "reference-fidelity-loader.js"))("playwright")
const output = path.resolve(outputPath)
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ executablePath: chromiumPath, headless: true })
const checks = [], errors = [], captures = [], metrics = [], requests = []
const check = (name, passed) => { assert.ok(passed, name); checks.push(name); console.log(name) }
const ready = page => page.waitForFunction(() => window.commandShellFixture?.state().launchReady && window.commandShellFixture.state().ready, null, { timeout: 120000 })
const cases = [
  { name: "1920", width: 1920, height: 1080, scale: 1 },
  { name: "1536-125pct", width: 1536, height: 864, scale: 1.25 },
  { name: "1280", width: 1280, height: 720, scale: 1 },
  { name: "390", width: 390, height: 900, scale: 1 },
]
if (onlySize && !cases.some(size => size.name === onlySize)) throw new Error(`Unknown viewport: ${onlySize}`)
let activePage, failure
async function capture(page, label) {
  await page.evaluate(() => document.fonts.ready)
  const snapshot = await page.evaluate(() => {
    const bounds = selector => {
      const element = document.querySelector(selector)
      if (!element) return null
      const r = element.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height }
    }
    return { width: innerWidth, height: innerHeight, dpr: devicePixelRatio, documentWidth: document.documentElement.scrollWidth, header: bounds(".workspace-header"), windows: bounds(".window-actions"), commands: bounds(".workspace-command-trigger"), assistance: bounds(".workspace-header-assistance"), rail: bounds(".instrument-rail"), hero: bounds(".command-home-heading"), grid: bounds(".command-primary-grid"), outcomes: bounds(".command-workflows"), widgets: bounds(".command-home-widgets"), footer: bounds(".command-home-footer"), folder: bounds(".folder-card"), directory: bounds(".folder-directory-layout"), library: bounds(".marketplace-workspace"), index: bounds(".market-sidebar") }
  })
  check(`${label}: document fits the viewport`, snapshot.documentWidth <= snapshot.width + 1)
  if(snapshot.width>=1100){
    check(`${label}: native window controls remain at the right edge`, snapshot.windows.x > snapshot.width*.7 && snapshot.windows.x+snapshot.windows.width<=snapshot.width+1)
    check(`${label}: floating command groups do not overlap`, snapshot.commands.x+snapshot.commands.width+4<=snapshot.assistance.x && snapshot.assistance.x+snapshot.assistance.width<=snapshot.windows.x)
    if (label.endsWith("-home") && snapshot.height >= 800) check(`${label}: Home dock remains fully visible`, snapshot.footer && snapshot.footer.y + snapshot.footer.height <= snapshot.height + 1)
    if (label.endsWith("-home") && snapshot.height < 800) {
      const reachable = await page.locator(".command-home-footer").evaluate(element => {
        const scroller = element.closest(".friday-command-center")
        if (!scroller) return false
        const previous = scroller.scrollTop
        element.scrollIntoView({ block: "end", behavior: "instant" })
        const rect = element.getBoundingClientRect()
        const visible = rect.y >= 0 && rect.bottom <= innerHeight + 1
        scroller.scrollTop = previous
        return visible
      })
      check(`${label}: short-window Home dock remains reachable by scrolling`, reachable)
    }
  }
  metrics.push({ label, ...snapshot })
  const file = `${label}.png`
  await page.screenshot({ path: path.join(output, file) })
  captures.push(file)
}
async function folders(page) {
  await page.evaluate(() => window.commandShellFixture.route("projects"))
  await page.locator(".project-workspace").waitFor()
  if (!(await page.locator(".folder-directory").count())) await page.locator(".project-view-links").getByRole("button", { name: "Folders", exact: true }).click()
  await page.locator('.folder-directory[aria-busy="false"]').waitFor()
}
try {
  for (const size of cases.filter(size => !onlySize || size.name === onlySize)) {
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale, reducedMotion: "reduce" })
    const page = await context.newPage(); activePage = page; page.setDefaultTimeout(30000)
    page.on("pageerror", error => errors.push({ size: size.name, message: error.message }))
    await context.route("**/*", route => {
      if (!route.request().url().startsWith(origin) && !/^(data|blob):/.test(route.request().url())) { requests.push(route.request().url()); return route.abort("blockedbyclient") }
      return route.continue()
    })
    await page.goto(`${origin}/tests/fixtures/command-shell.html?shortcut=ready`, { waitUntil: "commit", timeout: 120000 })
    await ready(page)
    await page.evaluate(() => window.commandShellFixture.seedReferenceWorkspace())
    const baseline = await page.evaluate(() => window.commandShellFixture.state())
    for (const theme of ["dark", "bright"]) {
      await page.evaluate(next => window.commandShellFixture.setTheme(next), theme)
      await page.evaluate(() => window.commandShellFixture.route("home"))
      await page.getByRole("heading", { name: "What should I take care of?", exact: true }).waitFor()
      await capture(page, `${size.name}-${theme}-home`)
      await folders(page)
      await page.getByRole("button", { name: "Open folder Atelier Atlas · أطلس", exact: true }).waitFor()
      check(`${size.name} ${theme}: all eight synthetic test projects render actual folder controls`, await page.locator(".folder-card").count() === 8)
      check(`${size.name} ${theme}: directory has one context column and no competing work dock`, await page.locator(".folder-context-panel").count() === 1 && await page.locator(".wb-dock").count() === 0)
      check(`${size.name} ${theme}: directory preference has no validation banner`, await page.locator(".project-error").count() === 0)
      await capture(page, `${size.name}-${theme}-folders`)
      await page.getByRole("button", { name: "Open folder Atelier Atlas · أطلس", exact: true }).click()
      await page.locator(".project-view-toolbar").waitFor()
      await capture(page, `${size.name}-${theme}-hub`)
      await page.locator(".project-view-links").getByRole("button", { name: "Folders", exact: true }).click()
      await page.locator(".folder-directory").waitFor()
      await page.evaluate(() => window.commandShellFixture.route("skills"))
      await page.getByRole("heading", { name: "Library", exact: true }).waitFor()
      await page.getByRole("group", { name: "Library view", exact: true }).waitFor()
      check(`${size.name} ${theme}: Library has no competing work dock`, await page.locator(".wb-dock").count() === 0)
      await capture(page, `${size.name}-${theme}-library`)
    }
    await folders(page)
    await page.getByRole("button", { name: "Open folder Atelier Atlas · أطلس", exact: true }).click()
    await page.locator(".project-tool-menu > summary").click()
    await page.getByRole("button", { name: "Brand kit", exact: true }).waitFor()
    await page.locator(".project-tool-menu > summary").press("Escape")
    check(`${size.name}: workspace menu closes with Escape`, await page.locator(".project-tool-menu").getAttribute("open") === null)
    check(`${size.name}: folder still opens the real hub`, await page.locator(".folder-directory").count() === 0)
    await page.locator(".project-tool-menu > summary").click()
    await page.getByRole("button", { name: "Tasks (4)", exact: true }).click()
    await page.getByRole("heading", { name: "Tasks", exact: true }).waitFor()
    check(`${size.name}: workspace tool opens its existing view and closes the menu`, await page.locator(".project-tool-menu").getAttribute("open") === null)
    await page.getByRole("button", { name: "Back to overview", exact: true }).click()
    await page.locator(".project-view-links").getByRole("button", { name: "Folders", exact: true }).click()
    await page.locator(".folder-directory").waitFor()
    const menu = page.locator(".workspace-route-menu")
    await menu.locator("summary").click()
    await page.getByRole("navigation", { name: "Apps views", exact: true }).getByRole("button", { name: "Studio", exact: true }).waitFor()
    await menu.locator("summary").press("Escape")
    check(`${size.name}: compact workspace menu preserves destinations and Escape`, await menu.getAttribute("open") === null)
    const retained = await page.evaluate(() => window.commandShellFixture.state())
    check(`${size.name}: overview layouts preserve saved workbench visibility`, retained.layout.dock === baseline.layout.dock && retained.layout.explorer === baseline.layout.explorer)
    await page.getByRole("button", { name: "AI work", exact: true }).click()
    await page.getByRole("navigation", { name: "FRIDAY navigation", exact: true }).getByRole("button", { name: "Talk", exact: true }).waitFor()
    await page.waitForFunction(() => window.commandShellFixture.state().tab === "chat")
    await page.locator(".talk-column").waitFor({ state: "attached" })
    check(`${size.name}: overview AI action opens the existing conversation`, await page.locator(".talk-column").count() === 1)
    const after = await page.evaluate(() => ({ state: window.commandShellFixture.state(), calls: window.commandShellFixture.calls, unexpected: window.commandShellFixture.unexpected }))
    check(`${size.name}: reference layouts preserve all open documents`, JSON.stringify(after.state.documents) === JSON.stringify(baseline.documents))
    check(`${size.name}: no unexpected native IPC`, after.unexpected.length === 0)
    check(`${size.name}: no provider, voice, install or app action`, !after.calls.some(call => /^(submit_utterance|extension_save|app_open|focus_window|mcp_connect|mcp_oauth_start|start_recording|start_speech)$/.test(call.command)))
    await context.close(); activePage = null
  }
  check("No page exceptions", errors.length === 0)
  check("No external browser requests", requests.length === 0)
} catch (error) {
  failure = error.stack || String(error)
  if (activePage) await activePage.screenshot({ path: path.join(output, "failure.png") }).catch(() => {})
} finally {
  await browser.close()
  await writeFile(path.join(output, "report.json"), JSON.stringify({ result: failure ? "failed" : "passed", checks, errors, requests, captures, metrics, failure, evidence: "Actual Console/Home/FolderDirectory/Library components with synthetic IPC and eight explicitly synthetic test projects; no production data was added." }, null, 2))
}
console.log(JSON.stringify({ result: failure ? "failed" : "passed", checks: checks.length, captures: captures.length, failure }))
if (failure) process.exitCode = 1
