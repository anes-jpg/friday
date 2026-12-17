import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"

const [modulesRoot, executablePath, origin, outputPath] = process.argv.slice(2)
if (!modulesRoot || !executablePath || !origin || !outputPath) throw new Error("Expected existing Playwright modules, Chromium, fixture origin and output")
const { chromium } = createRequire(path.resolve(modulesRoot, "header-order-loader.js"))("playwright")
const output = path.resolve(outputPath)
await mkdir(output, { recursive: true })
const legacy = await readFile("src/styles/frosted-shell.css", "utf8")
const browser = await chromium.launch({ executablePath, headless: true })
const checks = [], captures = [], measurements = [], errors = []
const check = (name, value) => { assert.ok(value, name); checks.push(name); console.log(name) }
let page, failure
try {
  for (const size of [{ width: 1920, height: 1080 }, { width: 1536, height: 864 }, { width: 1280, height: 720 }]) {
    const context = await browser.newContext({ viewport: size, deviceScaleFactor: size.width === 1536 ? 1.25 : 1, reducedMotion: "reduce" })
    page = await context.newPage()
    page.setDefaultTimeout(120000)
    page.on("pageerror", error => errors.push(error.message))
    await context.route(url => ![new URL(origin).origin, "null"].includes(url.origin), route => route.abort("blockedbyclient"))
    await page.goto(`${origin}/tests/fixtures/command-shell.html?shortcut=ready`, { waitUntil: "commit" })
    await page.waitForFunction(() => window.commandShellFixture?.state().ready && window.commandShellFixture.state().launchReady)
    await page.evaluate(() => window.commandShellFixture.seedReferenceWorkspace())
    // Production may import shell defaults after the Console chunk. Force
    // that order so the isolated fixture cannot hide another cascade regression.
    await page.addStyleTag({ content: legacy })
    for (const theme of ["dark", "bright"]) {
      await page.evaluate(value => window.commandShellFixture.setTheme(value), theme)
      for (const route of ["home", "projects", "skills"]) {
        await page.evaluate(value => window.commandShellFixture.route(value), route)
        const selector = route === "home" ? ".command-instruction" : route === "projects" ? '.folder-directory[aria-busy="false"]' : ".marketplace-workspace"
        await page.locator(selector).waitFor()
        await page.evaluate(() => document.fonts.ready)
        await page.waitForFunction(() => document.querySelector('.workspace-header-assistance .action-shelf')?.getAttribute('data-overflow') === 'false')
        const value = await page.evaluate(() => {
          const bounds = selector => { const r = document.querySelector(selector).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } }
          const element = document.querySelector(".workspace-header-assistance"), style = getComputedStyle(element)
          const shelf = element.querySelector(".action-shelf")
          const viewport = shelf.querySelector('.action-shelf-viewport')
          return { width: innerWidth, command: bounds(".workspace-command-trigger"), assistance: bounds(".workspace-header-assistance"), windows: bounds(".window-actions"), overflow: shelf.dataset.overflow, scrollWidth: viewport.scrollWidth, clientWidth: viewport.clientWidth, padding: style.padding, border: style.borderTopWidth, frame: bounds(".workspace-body"), rail: bounds(".instrument-rail"), footer: document.querySelector(".command-instruction") ? bounds(".command-instruction") : null }
        })
        const label = `${size.width}-${theme}-${route}`
        const expected = Math.min(400, Math.max(240, size.width * .26))
        check(`${label}: reference search width wins over late legacy CSS`, Math.abs(value.command.width - expected) < 1)
        check(`${label}: all workspace actions fit without overflow`, value.overflow === "false" && value.assistance.width >= 479)
        check(`${label}: only the inner action shelf owns its surface`, value.padding === "0px" && value.border === "0px")
        check(`${label}: floating groups and native actions remain separate`, value.command.x + value.command.width + 4 <= value.assistance.x && value.assistance.x + value.assistance.width <= value.windows.x)
        check(`${label}: rail meets the inset canvas`, value.frame.x === value.rail.width && value.frame.y === 8 && value.frame.width + value.frame.x === size.width - 8)
        if (route === "home") check(`${label}: composer is fully visible`, value.footer.height > 0 && value.footer.y + value.footer.height <= size.height + 1)
        measurements.push({ label, ...value })
        const file = `${label}.png`; await page.screenshot({ path: path.join(output, file) }); captures.push(file)
      }
    }
    await context.close(); page = null
  }
  check("No page exceptions during late-legacy-order checks", errors.length === 0)
} catch (error) {
  failure = error.stack || String(error)
  if (page) await page.screenshot({ path: path.join(output, "failure.png") }).catch(() => {})
} finally {
  await browser.close()
  await writeFile(path.join(output, "report.json"), JSON.stringify({ result: failure ? "failed" : "passed", checks, captures, measurements, errors, failure }, null, 2))
}
console.log(JSON.stringify({ result: failure ? "failed" : "passed", checks: checks.length, captures: captures.length, failure }))
if (failure) process.exitCode = 1
