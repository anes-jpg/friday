import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

const { chromium } = createRequire(path.resolve(process.argv[2], "site-verifier.js"))("playwright")
const executablePath = process.argv[3], origin = process.argv[4]
const out = path.resolve(process.argv[5] || "scratch/website-sales-demo-2026-11-25/browser")
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true })
const checks = [], errors = [], failures = [], external = [], screenshots = []
page.on("pageerror", error => errors.push(error.message))
page.on("response", response => { if (response.status() >= 400 && !response.url().includes("/missing-page")) failures.push({ url: response.url(), status: response.status() }) })
page.on("request", request => { if (!request.url().startsWith(origin) && !request.url().startsWith("data:")) external.push(request.url()) })
const check = (name, value) => { assert.ok(value, name); checks.push(name); console.log(name) }
const capture = async name => { const file = path.join(out, name + ".png"); await page.screenshot({ path: file, fullPage: true }); screenshots.push(file) }
const visit = async route => {
  await page.goto(origin + route, { waitUntil: "domcontentloaded", timeout: 120000 })
  await page.locator("#main h1").waitFor()
  await page.evaluate(() => document.fonts.ready)
}
let failure
try {
  await visit("/")
  check("Home explains the actual product", await page.locator("h1").innerText() === "Turn a request\ninto finished work.")
  check("Home has one H1 and meaningful metadata", await page.locator("h1").count() === 1 && (await page.title()).includes("FRIDAY") && (await page.locator('meta[name="description"]').getAttribute("content")).length > 80)
  check("Document language is English", await page.locator("html").getAttribute("lang") === "en")
  for (const image of await page.locator("main img").all()) { await image.scrollIntoViewIfNeeded(); await image.evaluate(image => image.decode()) }
  await page.evaluate(() => scrollTo(0, 0))
  check("Both actual product images decode", await page.locator("main img").evaluateAll(images => images.length === 2 && images.every(image => image.complete && image.naturalWidth > 1000 && image.alt.length > 30)))
  check("Exact local Manrope renders", await page.evaluate(() => document.fonts.check('500 20px Manrope')))
  await page.getByRole("button", { name: "02 Plan", exact: true }).click()
  check("Tour shows the review plan", await page.locator("#demo-content").innerText().then(text => text.includes("Three steps.") && text.includes("Read the selected project notes")))
  await page.getByRole("button", { name: "Next step", exact: true }).click()
  check("Tour displays the active step and example boundary", await page.locator("#demo-content").innerText().then(text => text.includes("Drafting the project brief") && text.includes("runs no commands")))
  await page.getByRole("button", { name: "Next step", exact: true }).click()
  check("Tour reaches an explicitly illustrative result", await page.locator("#demo-content").innerText().then(text => text.includes("Project brief.md") && text.includes("Example output")))
  await page.getByRole("button", { name: "Restart", exact: true }).click()
  check("Tour restarts", await page.getByRole("button", { name: "01 Heard", exact: true }).getAttribute("aria-pressed") === "true")
  await page.locator("summary").filter({ hasText: "Does all AI processing happen on my computer?" }).click()
  check("Privacy answer clearly distinguishes remote model processing", await page.locator("details[open]").innerText().then(text => text.includes("remote provider receives")))
  const downloadEvent = page.waitForEvent("download")
  await page.getByRole("link", { name: "Download product brief", exact: true }).click()
  const download = await downloadEvent
  await download.saveAs(path.join(out, download.suggestedFilename()))
  check("Product brief is an actual downloadable text file", download.suggestedFilename() === "friday-product-brief.txt" && !await download.failure())
  await capture("home-desktop")
  for (const route of ["/workflow", "/privacy"]) {
    await visit(route)
    check(route + " has a unique title and one main heading", await page.locator("h1").count() === 1 && (await page.title()).includes(route === "/workflow" ? "How it works" : "Privacy & control"))
    await capture(route.slice(1) + "-desktop")
  }
  for (const width of [1024, 768, 390]) {
    await page.setViewportSize({ width, height: 900 })
    for (const route of ["/", "/workflow", "/privacy"]) {
      await visit(route)
      check(`${route} fits ${width}px without horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      if (width === 390) await capture((route.slice(1) || "home") + "-mobile")
    }
  }
  await visit("/")
  await page.getByRole("button", { name: "Open navigation", exact: true }).click()
  check("Mobile menu exposes navigation", await page.getByRole("navigation", { name: "Main navigation" }).isVisible())
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "How it works", exact: true }).click()
  await page.waitForURL(origin + "/workflow")
  check("Mobile navigation reaches the real workflow route and closes", await page.getByRole("button", { name: "Open navigation", exact: true }).isVisible())
  await page.setViewportSize({ width: 1440, height: 1000 })
  await visit("/")
  await page.keyboard.press("Tab")
  check("Keyboard navigation reaches the skip link", await page.locator(":focus").innerText() === "Skip to content")
  await page.keyboard.press("Enter")
  check("Skip link targets the main content", page.url().endsWith("#main"))
  await page.emulateMedia({ reducedMotion: "reduce" })
  await visit("/")
  check("Reduced motion suppresses the hero entrance", await page.locator(".hero-copy").evaluate(element => getComputedStyle(element).animationName === "none"))
  const missing = await page.goto(origin + "/missing-page", { waitUntil: "domcontentloaded" })
  check("Unknown pages return a useful real 404", missing.status() === 404 && await page.getByRole("link", { name: "Back to FRIDAY", exact: true }).isVisible())
  check("Site makes no third-party browser requests", external.length === 0)
  check("No browser exceptions or failed assets", errors.length === 0 && failures.length === 0)
} catch (error) { failure = error.stack || String(error); await page.screenshot({ path: path.join(out, "failure.png"), fullPage: true }).catch(() => {}) }
finally {
  await writeFile(path.join(out, "report.json"), JSON.stringify({ result: failure ? "failed" : "passed", failure, checks, errors, failures, external, screenshots, origin }, null, 2))
  await browser.close()
}
if (failure) throw new Error(failure)
