import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import assert from "node:assert/strict"

const require = createRequire(path.resolve(process.argv[2], "boot-verifier.js"))
const { chromium } = require("playwright")
const origin = process.argv[4], out = path.resolve(process.argv[5] || "scratch/boot-mockups-2026-11-20/boot-verification")
const baseline = process.argv[6]
await mkdir(out, { recursive: true })
const samples = [], errors = [], remote = []
let failure
let openingStatusVerified = false
try {
  const slowBrowser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
  let releaseEntry
  const entryGate = new Promise(resolve => { releaseEntry = resolve })
  try {
    const slowPage = await slowBrowser.newPage({ viewport: { width: 415, height: 820 }, reducedMotion: "reduce" })
    slowPage.on("pageerror", error => errors.push(error.message))
    await slowPage.route("**/*", route => {
      const url = new URL(route.request().url())
      if (["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || ["data:", "blob:"].includes(url.protocol)) return route.continue()
      remote.push(url.href); return route.abort()
    })
    await slowPage.route("**/assets/index-*.js", async route => { await entryGate; await route.continue() })
    await slowPage.goto(origin, { waitUntil: "commit" })
    const status = slowPage.getByRole("status").filter({ hasText: "Opening your workspace" })
    await status.waitFor({ state: "visible" })
    await slowPage.waitForFunction(() => {
      const opening = document.querySelector(".friday-bootstrap")
      return opening && getComputedStyle(opening).backgroundColor !== "rgba(0, 0, 0, 0)"
    })
    assert.ok(await status.evaluate(element => {
      const box = element.getBoundingClientRect(), style = getComputedStyle(element)
      return box.left >= 0 && box.right <= innerWidth && style.animationName === "none" && style.backgroundColor !== "rgba(0, 0, 0, 0)"
    }), "The opening status is visible before the blocked application entry, fits a narrow pane and needs no animation")
    await slowPage.screenshot({ path: path.join(out, "slow-load-opening.png"), fullPage: true })
    releaseEntry()
    await slowPage.locator(".friday-workspace").waitFor({ state: "visible" })
    await status.waitFor({ state: "detached" })
    openingStatusVerified = true
  } finally { releaseEntry(); await slowBrowser.close() }
  for (let attempt = 0; attempt < 4; attempt++) {
    const addresses = baseline ? (attempt % 2 ? [baseline, origin] : [origin, baseline]) : [origin]
    for (const address of addresses) {
      const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
      try {
        const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } }), page = await context.newPage()
        page.on("pageerror", error => errors.push(error.message))
        await page.route("**/*", route => {
          const url = new URL(route.request().url())
          if (["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || ["data:", "blob:"].includes(url.protocol)) return route.continue()
          remote.push(route.request().url()); return route.abort()
        })
        await page.addInitScript(() => {
          window.__fridayBootTasks = []
          new PerformanceObserver(list => window.__fridayBootTasks.push(...list.getEntries().map(entry => entry.duration))).observe({ type: "longtask", buffered: true })
          const mounted = new MutationObserver(() => {
            if (document.querySelector(".friday-workspace")) { window.__fridayShellMountedAt = performance.now(); mounted.disconnect() }
          })
          mounted.observe(document, { childList: true, subtree: true })
        })
        await page.goto(address, { waitUntil: "networkidle" })
        await page.waitForFunction(() => performance.getEntriesByName("first-contentful-paint").length > 0)
        const sample = await page.evaluate(() => {
          const scripts = performance.getEntriesByType("resource").filter(entry => entry.name.endsWith(".js"))
          return { fcp: performance.getEntriesByName("first-contentful-paint")[0]?.startTime, shellMountedAt: window.__fridayShellMountedAt, domContentLoaded: performance.getEntriesByType("navigation")[0].domContentLoadedEventEnd, jsBytes: scripts.reduce((sum, entry) => sum + entry.decodedBodySize, 0), scripts: scripts.map(entry => entry.name.split("/").at(-1)), longTasks: window.__fridayBootTasks }
        })
        assert.ok(sample.fcp > 0 && sample.shellMountedAt > 0, "Real paint and workspace mount were recorded")
        if (address === origin) {
          assert.ok(sample.jsBytes < 1_900_000, "Default Home startup stays below the measured JavaScript regression budget")
          assert.ok(!sample.scripts.some(name => /(?:FridayMapCanvas|FridayOSShell|mockup-template-import)/.test(name)), "Unopened spatial desktop and PSD importer stay off the startup path")
          if (attempt === 0) {
            await page.screenshot({ path: path.join(out, "home-desktop.png"), fullPage: true })
            const skipGuide = page.getByRole("button", { name: "Do this later", exact: true })
            if (await skipGuide.isVisible()) await skipGuide.click()
            await page.getByRole("button", { name: "Talk", exact: true }).click()
            await page.getByRole("textbox", { name: "Message FRIDAY", exact: true }).waitFor({ state: "visible" })
            await page.screenshot({ path: path.join(out, "chat-after-navigation.png"), fullPage: true })
            await page.keyboard.press("Control+Shift+F11")
            await page.locator(".control-room-shell").waitFor({ state: "visible" })
            await page.getByRole("button", { name: "Back to workspace", exact: true }).click()
            await page.getByRole("textbox", { name: "Message FRIDAY", exact: true }).waitFor({ state: "visible" })
          }
        }
        samples.push({ target: address === origin ? "current" : "baseline", ...sample })
      } finally { await browser.close() }
    }
  }
  assert.equal(errors.length, 0, "No browser exceptions")
  assert.equal(remote.length, 0, "No public network requests at boot or chat opening")
} catch (error) { failure = error }
const median = values => { const sorted = values.slice().sort((left, right) => left - right); return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2 }
const summary = Object.fromEntries(["current", "baseline"].map(target => {
  const rows = samples.filter(sample => sample.target === target)
  return [target, rows.length ? { samples: rows.length, medianFcpMs: median(rows.map(sample => sample.fcp)), medianShellMountedMs: median(rows.map(sample => sample.shellMountedAt)), medianDomContentLoadedMs: median(rows.map(sample => sample.domContentLoaded)), medianLongTaskMs: median(rows.map(sample => sample.longTasks.reduce((sum, duration) => sum + duration, 0))), initialJsBytes: rows[0].jsBytes } : null]
}))
await writeFile(path.join(out, "report.json"), JSON.stringify({ openingStatusVerified, fcpMeaning: "First contentful paint can be the opening status. Workspace DOM mount is measured separately; neither establishes native launch-to-interactive time.", summary, samples, errors, remote, failure: failure ? String(failure) : null }, null, 2))
if (failure) throw failure
console.log(JSON.stringify({ openingStatusVerified, summary, errors: errors.length, remoteRequests: remote.length, report: path.join(out, "report.json") }))
